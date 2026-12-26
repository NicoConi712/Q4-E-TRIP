const $=id=>document.getElementById(id);
const BATTERY_KWH=77;
const pct=(km,cons)=>km*cons/BATTERY_KWH;
const displaySOC=n=>(Math.floor((n+1e-8)*10)/10).toFixed(1);
const fmtKm=n=>Math.round(n)+" km";
const fmtTime=n=>{const m=Math.round(n);return Math.floor(m/60)+" h "+String(m%60).padStart(2,"0")+" min"};
const rad=x=>x*Math.PI/180;
function haversine(a,b){const x=Math.sin(rad(b[0]-a[0])/2)**2+Math.cos(rad(a[0]))*Math.cos(rad(b[0]))*Math.sin(rad(b[1]-a[1])/2)**2;return 12742*Math.asin(Math.sqrt(Math.min(1,x)))}
function pathMetrics(coords,km){const pts=coords.map(c=>[c[1],c[0]]),cumulative=[0];for(let i=1;i<pts.length;i++)cumulative.push(cumulative[i-1]+haversine(pts[i-1],pts[i]));return {pts,cumulative,scale:km/(cumulative.at(-1)||1)}}
function nearest(point,m){let best=Infinity,along=0;const k=111.195*Math.cos(rad(point[0]));for(let i=1;i<m.pts.length;i++){const a=m.pts[i-1],b=m.pts[i],ax=(a[1]-point[1])*k,ay=(a[0]-point[0])*111.195,bx=(b[1]-point[1])*k,by=(b[0]-point[0])*111.195,dx=bx-ax,dy=by-ay,t=Math.max(0,Math.min(1,-(ax*dx+ay*dy)/(dx*dx+dy*dy||1))),d=Math.hypot(ax+t*dx,ay+t*dy);if(d<best){best=d;along=(m.cumulative[i-1]+t*(m.cumulative[i]-m.cumulative[i-1]))*m.scale}}return {distance:best,km:along}}
function ccs(tags){return ["socket:type2_combo","socket:ccs","socket:ccs2"].some(k=>tags[k]&& !["no","0","false"].includes(String(tags[k]).toLowerCase()))}
function power(tags){const values=["socket:type2_combo:output","socket:ccs:output","socket:ccs2:output"].flatMap(k=>[...String(tags[k]||"").matchAll(/(\d+(?:[.,]\d+)?)\s*(kw|w)\b/gi)].map(m=>Number(m[1].replace(",","."))/(m[2].toLowerCase()==="w"?1000:1)));return values.length?Math.max(...values):null}
function name(c){const t=c.tags||{},main=t.name||t.operator||t.brand||"Borne CCS",place=[t["addr:street"],t["addr:city"]].filter(Boolean).join(" · ");return place&&!main.includes(place)?main+" · "+place:main}
const NETWORKS=["Electra","Ionity","Fastned","Tesla","TotalEnergies","Allego","Engie","Powerdot","Autres"];
function network(c){const label=[c.tags.network,c.tags.operator,c.tags.brand,c.tags.name].filter(Boolean).join(" ").toLowerCase();return /power[ -]?dot/.test(label)?"Powerdot":NETWORKS.slice(0,-1).find(n=>label.includes(n.toLowerCase()))||(/total.?energies|total.?energie/.test(label)?"TotalEnergies":"Autres")}
function simpleRate(raw){const m=String(raw??"").trim().match(/^(\d+(?:[.,]\d+)?)\s*(?:EUR|€)\s*\/\s*kWh$/i);if(!m)return null;const v=Number(m[1].replace(",","."));return Number.isFinite(v)&&v>=0&&v<=3?v:null}
function stationRate(c){if(c.tags["charge:conditional"]||c.tags["fee:conditional"])return null;return simpleRate(c.tags.charge)}
function tariffInfo(c,prices={},fallback=.60){const n=network(c),v=prices[n];if(Number.isFinite(v)&&v>=0)return {rate:v,source:"tarif réseau saisi"};const rate=c.allowPublicRate?stationRate(c):null;return rate!==null?{rate,source:"OpenStreetMap, à confirmer"}:{rate:fallback,source:"tarif estimé par défaut"}}
function tariff(c,prices={},fallback=.60){return tariffInfo(c,prices,fallback).rate}
const OPERATOR_LINKS={Electra:"https://intercom.help/go-electra/fr/articles/7987274-les-differents-tarifs-de-charge",Ionity:"https://www.ionity.eu/fr/reseau/acces-et-paiements",Fastned:"https://www.fastnedcharging.com/fr/recharge/tarifs",Tesla:"https://www.tesla.com/fr_fr/supercharger",Powerdot:"https://www.powerdot.fr/"};
const LIVE_RESOURCE="https://tabular-api.data.gouv.fr/api/resources/411443b1-6667-473f-8217-1c57c167408f/data/";
function evseIds(c){return [...new Set(String(c.tags["ref:EU:EVSE"]||"").split(/[;,]/).map(s=>s.trim().toUpperCase().replace(/[* -]/g,"")).filter(s=>/^FR[A-Z0-9]{3}E[A-Z0-9]{1,28}$/.test(s)))].slice(0,3)}
function liveStatus(row,now=Date.now()){const date=Date.parse(row.horodatage);if(!Number.isFinite(date)||date>now+60000||now-date>10*60000)return "Donnée ancienne ou horodatage inconnu";if(row.etat_pdc==="hors_service"||row.etat_prise_type_combo_ccs==="hors_service")return "Hors service";if(row.etat_pdc!=="en_service"||row.etat_prise_type_combo_ccs!=="fonctionnel")return "CCS ou état non confirmé";return {libre:"Libre au moment du relevé",occupe:"Occupé",reserve:"Réservé"}[row.occupation_pdc]||"Occupation inconnue"}
function sameSite(a,b){const d=haversine([a.lat,a.lon],[b.lat,b.lon]);const n=network(a),m=network(b),an=String(a.tags.name||"").toLowerCase(),bn=String(b.tags.name||"").toLowerCase();if(n!==m&&n!=="Autres"&&m!=="Autres")return false;if(an&&bn&&an!==bn)return false;if(d<=.035)return true;return d<=.12&&n!=="Autres"&&n===m&&Math.abs(a.km-b.km)<=.35}
function dedupeStations(stations){const out=[];for(const c of stations){const index=out.findIndex(x=>sameSite(x,c));if(index<0){out.push(c);continue}const other=out[index];const score=x=>(ccs(x.tags)?10000:0)+(power(x.tags)||0)+(x.tags["addr:street"]?1:0);const chosen=score(c)>score(other)?c:other;const ids=[...new Set([...evseIds(other),...evseIds(c)])];out[index]=ids.length?{...chosen,tags:{...chosen.tags,"ref:EU:EVSE":ids.join(";")}}:chosen}return out.sort((a,b)=>a.km-b.km)}
function address(c){const t=c.tags;return [ [t["addr:housenumber"],t["addr:street"]].filter(Boolean).join(" "),[t["addr:postcode"],t["addr:city"]].filter(Boolean).join(" ")].filter(Boolean).join(" · ")||"Adresse non renseignée"}
function stationInfo(parent,c){const detail=el("details","","replace-details");detail.append(el("summary","Tarif et disponibilité"));parent.append(detail);parent=detail;parent.append(el("small",address(c)+" · "+(power(c.tags)?power(c.tags)+" kW CCS annoncés":"Puissance CCS inconnue")));const link=OPERATOR_LINKS[network(c)];if(link)parent.append(navLink("Infos et tarifs du réseau",link,true));const b=el("button","Vérifier la disponibilité publiée","subtle-btn"),status=el("p","","fine");b.type="button";b.addEventListener("click",async()=>{b.disabled=true;status.textContent="Recherche de la station et des états publiés…";try{status.textContent=await stationAvailability(c)}catch(e){status.textContent="Service public indisponible. Disponibilité inconnue ; consultez le réseau."}finally{b.disabled=false}});parent.append(b,status)}

const STATIC_RESOURCE="https://tabular-api.data.gouv.fr/api/resources/4ca78c71-4ea4-475d-bd3a-d4aef88f7bf8/data/";
const normalized=s=>String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
function staticCoordinates(row){let v=row.coordonneesXY;if(typeof v==="string"){try{v=JSON.parse(v)}catch(e){return null}}if(Array.isArray(v)&&v.length===2&&v.every(x=>x!==null&&x!==""&&Number.isFinite(Number(x))))return [Number(v[1]),Number(v[0])];if(row.consolidated_latitude!=null&&row.consolidated_longitude!=null)return [Number(row.consolidated_latitude),Number(row.consolidated_longitude)];return null}
function matchingStaticIds(c,rows){const groups=new Map(),n=network(c),label=normalized(c.tags.name);
 for(const row of rows){const pos=staticCoordinates(row),id=String(row.id_pdc_itinerance||"").toUpperCase().replace(/[* -]/g,""),group=String(row.id_station_itinerance||"");if(!pos||!pos.every(Number.isFinite)||!group||!/^FR[A-Z0-9]{3}E[A-Z0-9]{1,28}$/.test(id)||![true,"true","vrai","1",1].includes(typeof row.prise_type_combo_ccs==="string"?row.prise_type_combo_ccs.toLowerCase():row.prise_type_combo_ccs)||haversine([c.lat,c.lon],pos)>.08)continue;
 const rnet=network({tags:{name:row.nom_station,operator:row.nom_operateur,brand:row.nom_enseigne}});if(n!=="Autres"?rnet!==n:!label||label!==normalized(row.nom_station))continue;const rowLabel=normalized(row.nom_station);const directions=["nord","sud","est","ouest"];if(directions.some(d=>label.split(" ").includes(d)&&directions.some(e=>e!==d&&rowLabel.split(" ").includes(e))))continue;if(label&&rowLabel!==label&&haversine([c.lat,c.lon],pos)>.035)continue;
 if(!groups.has(group))groups.set(group,new Set());groups.get(group).add(id);
 }return groups.size===1?Array.from(groups.values().next().value).slice(0,5):[]}
async function resolveStationIds(c){const direct=evseIds(c);if(direct.length)return {ids:direct,source:"Identifiants OpenStreetMap"};if(!Number.isFinite(c.lat)||!Number.isFinite(c.lon))return {ids:[],source:""};
 let rows=[];const lat=.0008,lon=.0008/Math.max(.3,Math.cos(rad(c.lat)));
 try{const data=await json(STATIC_RESOURCE+"?"+new URLSearchParams({consolidated_latitude__greater:String(c.lat-lat),consolidated_latitude__less:String(c.lat+lat),consolidated_longitude__greater:String(c.lon-lon),consolidated_longitude__less:String(c.lon+lon),page_size:"100"}),{timeoutMs:8000});if(Array.isArray(data.data)&&data.data.length<100)rows=data.data}catch(e){}
 if(!rows.length&&c.tags.name){const data=await json(STATIC_RESOURCE+"?"+new URLSearchParams({nom_station__exact:c.tags.name,page_size:"100"}),{timeoutMs:8000});if(Array.isArray(data.data)&&data.data.length<100)rows=data.data}
 return {ids:matchingStaticIds(c,rows),source:"Rapprochement IRVE (station proche et réseau concordant)"}}
function availabilitySummary(rows,total,source,now=Date.now()){const counts=new Map(),times=[];for(const row of rows){const status=liveStatus(row,now);counts.set(status,(counts.get(status)||0)+1);const t=Date.parse(row.horodatage);if(Number.isFinite(t)&&t<=now+60000)times.push(t)}
 const labels=[];for(const [state,count] of counts){labels.push(count+" "+({"Libre au moment du relevé":"Libre au moment du relevé","Occupé":"occupé(s)","Réservé":"réservé(s)","Hors service":"hors service","Donnée ancienne ou horodatage inconnu":"donnée(s) ancienne(s) ou horodatage inconnu","CCS ou état non confirmé":"CCS ou état non confirmé","Occupation inconnue":"occupation inconnue"}[state]||state))}
 if(total>rows.length)labels.push((total-rows.length)+" sans relevé");return (counts.get("Libre au moment du relevé")?"🟢 ":counts.get("Donnée ancienne ou horodatage inconnu")?"🟠 ":counts.get("Hors service")===total?"🔴 ":"⚪ ")+labels.join(" · ")+" · "+rows.length+"/"+total+" points avec relevé"+(times.length?" · Dernier relevé "+clock(Math.max(...times)):"")+" · "+source+". Échantillon, disponibilité à l’arrivée non garantie."}
async function stationAvailability(c){const {ids,source}=await resolveStationIds(c);if(!ids.length)return "⚪ Disponibilité inconnue : station non rapprochée de façon unique. Consultez le réseau.";
 const results=[];for(const id of ids){try{const data=await json(LIVE_RESOURCE+"?"+new URLSearchParams({id_pdc_itinerance__exact:id,page_size:"10"}),{timeoutMs:8000});const row=(data.data||[]).filter(x=>String(x.id_pdc_itinerance).toUpperCase().replace(/[* -]/g,"")===id).sort((a,b)=>Date.parse(b.horodatage)-Date.parse(a.horodatage))[0];if(row)results.push(row)}catch(e){}}
 return results.length?availabilitySummary(results,ids.length,source):"⚪ Disponibilité inconnue : aucun relevé exploitable."}
async function checkAllStops(){const ctx=activePlan,out=$("live-all-results"),btn=$("live-all");if(!ctx?.calculated||btn.disabled)return;btn.disabled=true;out.replaceChildren();try{for(const [i,c] of ctx.stops.slice(0,4).entries()){if(activePlan!==ctx)return;const item=el("p","Arrêt "+(i+1)+" · "+name(c)+" : recherche…","fine");out.append(item);try{const result=await stationAvailability(c);item.textContent="Arrêt "+(i+1)+" · "+name(c)+" : "+result}catch(e){item.textContent="Arrêt "+(i+1)+" · "+name(c)+" : disponibilité inconnue (service indisponible)."}}if(ctx.stops.length>4)out.append(el("p","Au-delà de 4 arrêts, utilisez le bouton de chaque station.","fine"))}finally{if(activePlan===ctx)btn.disabled=false}}


function priceTotal(steps,prices,fallback){return steps.reduce((sum,s)=>sum+s.kwh*tariff(s.station,prices,fallback),0)}
// Approximate Q4 40 MY21–23 curve, not a measured curve for this car.
// Peak can be adjusted to reflect the vehicle/software; temperature factor is manual.
function curveFraction(soc){return soc<10?.8:soc<30?1:soc<50?.94:soc<65?.82:soc<75?.68:.55}
function chargeMinutes(c,from,to,profile={}){
 const peak=profile.peak??135,condition=profile.condition??1,rated=power(c.tags)||50;
 let minutes=0;for(let soc=from;soc<to-1e-8;){const boundary=Math.min(to,Math.floor(soc+1e-8)+1),step=boundary-soc,kw=Math.max(1,Math.min(rated*.95,peak*curveFraction(soc)*condition));minutes+=step*BATTERY_KWH/100/kw*60;soc=boundary}
 return minutes>0?minutes+5:0;
}
function weatherFactor(t){return Math.min(.30,Math.max(0,(15-t)*.012,(t-30)*.008))}
function weatherConsumption(base,temps){return base*(1+temps.reduce((sum,t)=>sum+weatherFactor(t),0)/temps.length)}
async function routeWeather(route,departure=Date.now()){
 const m=pathMetrics(route.geometry.coordinates,route.distance/1000),length=m.cumulative.at(-1),fractions=[0,.5,1];
 const pts=fractions.map(f=>m.pts[m.cumulative.findIndex(d=>d>=length*f)]||m.pts.at(-1));
 const q=new URLSearchParams({latitude:pts.map(p=>p[0].toFixed(1)).join(","),longitude:pts.map(p=>p[1].toFixed(1)).join(","),hourly:"temperature_2m",timeformat:"unixtime",timezone:"GMT",forecast_days:"8"});
 const raw=await json("https://api.open-meteo.com/v1/forecast?"+q);const data=Array.isArray(raw)?raw:[raw];
 if(data.length!==3)throw Error("Météo incomplète");
 const now=departure/1000,temps=data.map((x,i)=>{const t=x.hourly?.time,v=x.hourly?.temperature_2m,target=now+(route.duration+1800)*fractions[i];if(!Array.isArray(t)||!Array.isArray(v)||!t.length)throw Error("Météo indisponible");let idx=t.reduce((best,n,j)=>Math.abs(n-target)<Math.abs(t[best]-target)?j:best,0);if(!Number.isFinite(v[idx])||target>t.at(-1)+3600||target<t[0]-3600)throw Error("Météo incomplète");return v[idx]});
 return temps;
}
function samplePath(route,count){const m=pathMetrics(route.geometry.coordinates,route.distance/1000),total=m.cumulative.at(-1),out=[];let j=1;for(let i=0;i<count;i++){const target=total*i/(count-1);while(j<m.pts.length-1&&m.cumulative[j]<target)j++;const a=m.pts[j-1],b=m.pts[j],t=(target-m.cumulative[j-1])/(m.cumulative[j]-m.cumulative[j-1]||1);out.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t])}return out}
function bearing(a,b){const l=rad(b[1]-a[1]),a1=rad(a[0]),b1=rad(b[0]);return (Math.atan2(Math.sin(l)*Math.cos(b1),Math.cos(a1)*Math.sin(b1)-Math.sin(a1)*Math.cos(b1)*Math.cos(l))*180/Math.PI+360)%360}
function windExtra(base,speed,segments){const head=segments.map(s=>Math.max(0,s.speed*Math.cos(rad(s.dir-s.bearing))));const extra=head.reduce((sum,h)=>sum+.45*base*((1+h/speed)**2-1),0)/head.length;return {extra:Math.min(base*.25,extra),head:head.reduce((a,b)=>a+b,0)/head.length,parts:head.map(h=>Math.min(base*.25,.45*base*((1+h/speed)**2-1)))}}
function reliefExtra(base,km,heights){let up=0,down=0;for(let i=1;i<heights.length;i++){const d=heights[i]-heights[i-1];if(d>0)up+=d;else down-=d}const kwh=2100*9.81/3600000*(up/.9-down*.6);return {up,down,extra:Math.min(base*.25,Math.max(0,kwh/Math.max(1,km)*100))}}
async function routeWind(route,departure,base){const points=samplePath(route,6),centers=points.slice(1).map((b,i)=>[(b[0]+points[i][0])/2,(b[1]+points[i][1])/2]);const q=new URLSearchParams({latitude:centers.map(p=>p[0].toFixed(2)).join(","),longitude:centers.map(p=>p[1].toFixed(2)).join(","),hourly:"wind_speed_10m,wind_direction_10m",wind_speed_unit:"kmh",timeformat:"unixtime",timezone:"GMT",forecast_days:"8"});const data=await json("https://api.open-meteo.com/v1/forecast?"+q);if(!Array.isArray(data)||data.length!==5)throw Error("Vent incomplet");const segments=data.map((v,i)=>{const h=v.hourly,t=h?.time,target=departure/1000+(route.duration+1800)*(i+.5)/5;if(!Array.isArray(t)||!t.length||target<t[0]-3600||target>t.at(-1)+3600)throw Error("Prévision indisponible");const j=t.reduce((best,n,j)=>Math.abs(n-target)<Math.abs(t[best]-target)?j:best,0),speed=h.wind_speed_10m?.[j],dir=h.wind_direction_10m?.[j];if(!Number.isFinite(speed)||speed<0||!Number.isFinite(dir))throw Error("Vent incomplet");return {speed,dir,bearing:bearing(points[i],points[i+1])}});const speed=Math.max(50,Math.min(115,route.distance/1000/(route.duration/3600||1)));return windExtra(base,speed,segments)}
async function routeRelief(route,base){
 const km=route.distance/1000,count=Math.min(96,Math.max(6,Math.ceil(km/4)+1)),pts=samplePath(route,count);
 const valid=(data,n)=>Array.isArray(data)&&data.length===n&&data.every(v=>Number.isFinite(v)&&v>=-500&&v<=9000);
 const provider=async(which)=>{const heights=[];for(let i=0;i<pts.length;i+=24){const points=pts.slice(i,i+24);let values;
 if(which==="IGN"){const q=new URLSearchParams({lat:points.map(p=>p[0].toFixed(5)).join("|"),lon:points.map(p=>p[1].toFixed(5)).join("|"),resource:"ign_rge_alti_wld",delimiter:"|",zonly:"true",measures:"false"});const data=await json("https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json?"+q,{timeoutMs:10000});values=data.elevations;}
 else {const q=new URLSearchParams({latitude:points.map(p=>p[0].toFixed(5)).join(","),longitude:points.map(p=>p[1].toFixed(5)).join(",")});const data=await json("https://elevation-api.open-meteo.com/v1/elevation?"+q,{timeoutMs:8000});values=data.elevation;}
 if(!valid(values,points.length))throw Error("Altitude incomplète");heights.push(...values)}return heights};
 const france=pts.every(([lat,lon])=>lat>=41&&lat<=52&&lon>=-6&&lon<=10);
 let heights,source;const providers=france?["IGN","Open-Meteo"]:["Open-Meteo","IGN"];
 for(const which of providers){try{heights=await provider(which);source=which==="IGN"?"IGN / RGE ALTI®":"Open-Meteo / Copernicus DEM";break}catch(e){}}
 if(!heights)throw Error("Altitude indisponible sur les deux services");
 const info=reliefExtra(base,km,heights);const parts=Array.from({length:5},(_,i)=>{const a=Math.round(i*(count-1)/5),b=Math.round((i+1)*(count-1)/5);return reliefExtra(base,km*(b-a)/(count-1),heights.slice(a,b+1)).extra});
 return {...info,heights,parts,source};
}
function motorwayBins(route){
 const km=route.distance/1000,bins=Array.from({length:5},()=>[]);let total=0,eligible=0;
 if(!km||!route.legs?.length)return null;
 for(const leg of route.legs){if(!Array.isArray(leg.steps)||!leg.steps.length)return null;
 for(const step of leg.steps){const length=step.distance/1000,v=step.duration>0?length/step.duration*3600:0;
 if(!Number.isFinite(length)||length<0)return null;
 const a=total,b=total+length;total=b;
 const cls=step.intersections?.[0]?.classes||[];
 const motorwayRef=/(?:^|[;, /])A\s?\d{1,3}(?:$|[;, /])/.test(String(step.ref||"").toUpperCase());
 // A long motorway step with a plausible cruising speed; avoid ramps, tolls and slow urban sections.
 if(length<1||v<75||(!cls.includes("motorway")&&!motorwayRef))continue;
 for(let j=0;j<5;j++){const overlap=Math.max(0,Math.min(b,km*(j+1)/5)-Math.max(a,km*j/5));if(overlap>0){bins[j].push({km:overlap,v:130});eligible+=overlap;}}
 }}
 if(total<km*.95||total>km*1.05||eligible<5)return null;
 return {bins:bins.map(b=>b.length?[{km:b.reduce((n,r)=>n+r.km,0),v:130}]:[]),eligible};
}
function speedProfile(route){
 const motorway=motorwayBins(route);if(motorway)return {...motorway,source:"autoroutes identifiées (hypothèse de croisière à 130 km/h)"};
 const bins=speedBins(route);if(!bins)return {bins:null,eligible:0,source:"données routières insuffisantes"};
 const eligible=bins.flat().filter(r=>r.v>110).reduce((sum,r)=>sum+r.km,0);
 return {bins:eligible>=5?bins:null,eligible,source:"vitesses estimées par le moteur routier"};
}
function speedBins(route){
 const km=route.distance/1000,parts=Array.from({length:5},()=>[]);let total=0;
 for(const leg of route.legs||[]){const d=leg.annotation?.distance,t=leg.annotation?.duration;if(!Array.isArray(d)||!Array.isArray(t)||d.length!==t.length)return null;
 for(let i=0;i<d.length;i++){if(!Number.isFinite(d[i])||d[i]<0||!Number.isFinite(t[i])||t[i]<0)return null;const length=d[i]/1000,v=t[i]>0?d[i]/t[i]*3.6:0;let a=total,b=total+length;for(let j=0;j<5;j++){const overlap=Math.max(0,Math.min(b,km*(j+1)/5)-Math.max(a,km*j/5));if(overlap>0&&v>=100&&v<=160)parts[j].push({km:overlap,v:Math.min(130,v)})}total=b;}}
 if(total<km*.95||total>km*1.05||!km)return null;return parts.map(list=>{const buckets=new Map();for(const r of list){const v=Math.round(r.v);buckets.set(v,(buckets.get(v)||0)+r.km)}return [...buckets].map(([v,km])=>({v,km}))});
}
function buildModel(env,km,base,speed=130){
 const parts=Array.from({length:5},(_,i)=>{const f=(i+.5)/5,temps=env.temps,temperature=temps?(f<.5?temps[0]+(temps[1]-temps[0])*f*2:temps[1]+(temps[2]-temps[1])*(f-.5)*2):null;
 const temp=temperature===null?0:base*weatherFactor(temperature),wind=env.wind?.parts?.[i]||0,relief=env.relief?.parts?.[i]||0;let saving=0,delay=0;
 for(const r of env.speedBins?.[i]||[]){if(r.v<=speed)continue;saving+=r.km*.45*base*(1-(speed/r.v)**2);delay+=r.km*(1/speed-1/r.v)*60}
 return {cons:Math.max(1,base+temp+wind+relief-saving/Math.max(.001,km/5)),delay:delay/Math.max(.001,km/5)}});
 return {km,parts,avg:parts.reduce((a,p)=>a+p.cons,0)/5,speed};
}
function legEstimate(model,from,to,km,cons){
 if(!model||!model.km||to<=from)return {kwh:km*cons/100,delay:0};
 let energy=0,delay=0,span=0;for(let i=0;i<5;i++){const overlap=Math.max(0,Math.min(to,model.km*(i+1)/5)-Math.max(from,model.km*i/5));energy+=overlap*model.parts[i].cons;delay+=overlap*model.parts[i].delay;span+=overlap}
 if(!span)return {kwh:km*Math.max(cons,...model.parts.map(p=>p.cons))/100,delay:0};
 // Detours use at least the estimated section consumption; no optimistic credit.
 return {kwh:(energy*Math.min(km,span)/span+Math.max(0,km-span)*Math.max(cons,...model.parts.map(p=>p.cons)))/100,delay:delay*Math.min(km,span)/span};
}
function edgeEstimate(a,b,km,cons,profile){return legEstimate(profile.model,a.km,b.km,km,cons)}
function requiredReserve(reserve,isStop,profile){return reserve+(isStop?(profile.stopMargin||0):0)}
function googleURL(lat,lon){return "https://www.google.com/maps/dir/?"+new URLSearchParams({api:"1",destination:lat+","+lon,travelmode:"driving",dir_action:"navigate"}).toString()}
const MODES={fast:"Rapide",eco:"Économique",comfort:"Confort"};
function effectiveReserve(reserve,mode){return reserve+(mode==="comfort"?10:0)}
function networkAllowed(c,opts={}){const n=network(c);return !(opts.excluded||[]).includes(n)&&(opts.networkPolicy!=="strict"||(opts.favorites||[]).includes(n))}
function networkOptions(settings={},favorites=[]){return {favorites,networkPolicy:["soft","preferred","strict"].includes(settings["network-policy"])?settings["network-policy"]:"soft",excluded:NETWORKS.filter(n=>settings["exclude-"+n]===true)}}
function favoritePenalty(c,opts){return opts.favorites?.length&&!opts.favorites.includes(network(c))?(opts.networkPolicy==="preferred"?18:4):0}
function planScore(sim,stops,detour,opts={}){const other=stops.reduce((n,c)=>n+favoritePenalty(c,opts),0);const time=sim.elapsed+1.1*detour+powerPenalty(stops,opts.preferredPower??150)+other;return opts.mode==="eco"?priceTotal(sim.steps,opts.prices,opts.price??.6)+other*.1+time*.005:time}
function googleTripURL(ctx){if(ctx.stops.length>3)return null;const p=new URLSearchParams({api:"1",origin:ctx.start.join(","),destination:ctx.dest.join(","),travelmode:"driving"});if(ctx.stops.length)p.set("waypoints",ctx.stops.map(c=>c.lat+","+c.lon).join("|"));return "https://www.google.com/maps/dir/?"+p}
function clock(ms,minutes=0){return new Date(ms+minutes*60000).toLocaleString("fr-FR",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"})}
function appleURL(lat,lon){return "https://maps.apple.com/?"+new URLSearchParams({daddr:lat+","+lon,dirflg:"d"}).toString()}
// Directional road graph. A station on the opposite carriageway is penalized
// by the actual inbound/outbound road distance, not just its straight-line proximity.
const START={key:"start",km:0,distance:0};
const END_KEY="end";
function stationKey(c){return c.key||c.lat+","+c.lon+","+c.km}
function edgeKey(a,b){return stationKey(a)+"|"+stationKey(b)}
function eligible(c,km){return ccs(c.tags)&&!(["private","no","customers","permit"].includes(c.tags.access))&&c.km>0.5&&c.km<km-0.5}
function averagePower(c,profile={}){return Math.max(1,Math.min((profile.peak??135)*.77*(profile.condition??1),(power(c.tags)||50)*.90))}
function shortlist(chargers,km,preferredPower=150,max=60,opts={}){
 const bucketSize=Math.max(15,km/Math.floor(max/3)),buckets=new Map();
 for(const c of chargers.filter(c=>eligible(c,km)&&networkAllowed(c,opts))){
  const k=Math.floor(c.km/bucketSize);
  if(!buckets.has(k))buckets.set(k,[]);
  buckets.get(k).push(c);
 }
 const score=c=>c.distance*3+(power(c.tags)>=preferredPower?0:power(c.tags)?8:14)+favoritePenalty(c,opts)+(opts.mode==="eco"?tariff(c,opts.prices,opts.price??.6)*35:0);
 const picked=[];
 for(const bucket of buckets.values()){
  bucket.sort((a,b)=>score(a)-score(b));
  const distinct=[];
  for(const c of bucket){
   if(distinct.some(d=>haversine([c.lat,c.lon],[d.lat,d.lon])<0.035))continue;
   distinct.push(c);
   if(distinct.length===3)break;
  }
  picked.push(...distinct);
 }
 return picked.sort((a,b)=>a.km-b.km).slice(0,max);
}
function getEdge(a,b,known,roadMatrix,baseSpeed){
 const key=edgeKey(a,b);
 if(known.has(key))return known.get(key);
 if(roadMatrix)return roadMatrix.get(key)||null;
 const km=b.km-a.km+2*(a.distance+b.distance);
 return {km,minutes:km/baseSpeed*60};
}
// Keep several paths per station so a feasible, low-detour alternative is not
// discarded solely because another path was estimated a little faster.
function candidatePaths(chargers,km,battery,reserve,cons,opts={}){
 const {known=new Map(),roadMatrix=null,preferredPower=150,maxDetour=15,baseSpeed=95,margin=0,profile={}}=opts;
 const nodes=[START,...chargers.filter(c=>eligible(c,km)&&networkAllowed(c,opts)).sort((a,b)=>a.km-b.km),{key:END_KEY,km,distance:0}];
 const labels=nodes.map(()=>[]);labels[0]=[{stops:[],legs:[],distance:0,score:0}];
 for(let j=1;j<nodes.length;j++){
  const final=j===nodes.length-1,choices=[];
  for(let i=0;i<j;i++){
   if(!labels[i].length)continue;
   const a=nodes[i],b=nodes[j],edge=getEdge(a,b,known,roadMatrix,baseSpeed);
   if(!edge||!Number.isFinite(edge.km)||edge.km<0||!Number.isFinite(edge.minutes)||edge.minutes<0)continue;
   const available=(i===0?battery:80)-requiredReserve(reserve,!final,profile);
   const estimate=edgeEstimate(a,b,edge.km,cons,profile);
   const actual=roadMatrix||known.has(edgeKey(a,b));
   const safety=actual?0:Math.min(margin,Math.max(0,available/4));
   if(estimate.kwh*100/BATTERY_KWH>available-safety+1e-8)continue;
   const charging=i===0?0:5+estimate.kwh/averagePower(a,profile)*60;
   const penalty=i===0?0:(power(a.tags)>=preferredPower?0:power(a.tags)?5:9)+favoritePenalty(a,opts);
   // Penalize real extra driving and favor higher power without excluding
   // slower/unknown CCS stations when they are required to keep the reserve.
   const detour=Math.max(0,edge.km-(b.km-a.km));
   for(const prev of labels[i]){
    const distance=prev.distance+edge.km;
    // Keep intermediate possibilities; validate the real whole route later.
    if(final&&distance>km+maxDetour+(roadMatrix?0.25:12))continue;
    choices.push({stops:final?prev.stops:[...prev.stops,b],
      legs:[...prev.legs,{distance:edge.km*1000,duration:edge.minutes*60}],
      distance,score:prev.score+(opts.mode==="eco"?(i===0?0:estimate.kwh*tariff(a,opts.prices,opts.price??.6))+(.005*(edge.minutes+charging+penalty+detour*1.1))+(i===0?0:favoritePenalty(a,opts)*.1):edge.minutes+charging+penalty+detour*1.1)});
   }
  }
  const byScore=choices.slice().sort((a,b)=>a.score-b.score).slice(0,10);
  const byDist=choices.slice().sort((a,b)=>a.distance-b.distance||a.score-b.score).slice(0,5);
  labels[j]=[...new Set([...byScore,...byDist])];
 }
 return labels.at(-1).map(p=>({...p,simulation:simulate(p.legs,p.stops,battery,reserve,cons,profile)}))
  .filter(p=>p.simulation&&p.simulation.steps.every(s=>s.kwh>0.01))
  .sort((a,b)=>planScore(a.simulation,a.stops,Math.max(0,a.distance-km),opts)-planScore(b.simulation,b.stops,Math.max(0,b.distance-km),opts));
}
function powerPenalty(stops,preferredPower){return stops.reduce((sum,c)=>sum+(power(c.tags)>=preferredPower?0:power(c.tags)?5:9),0)}
function selectStops(chargers,km,battery,reserve,cons,opts={}){
 return candidatePaths(chargers,km,battery,reserve,cons,opts)[0]?.stops??null;
}
async function planWithRetries(chargers,km,battery,reserve,cons,routeFor,progress=()=>{},pause=()=>new Promise(r=>setTimeout(r,1100)),opts={}){
 const {roadMatrix=null,maxDetour=15,preferredPower=150,baseSpeed=95,profile={}}=opts;
 const known=new Map(),seen=new Set();let margin=roadMatrix?0:5,attempts=0,best=null,validCount=0;const verifiedOptions=[];
 const candidates=shortlist(chargers,km,preferredPower,60,opts);
 while(attempts<8){
  const paths=candidatePaths(candidates,km,battery,reserve,cons,{...opts,known,roadMatrix,preferredPower,maxDetour,baseSpeed,margin,profile});
  const next=paths.find(p=>!seen.has(JSON.stringify(p.stops.map(stationKey))));
  if(!next){if(margin){margin=0;continue}break}
  const stops=next.stops,signature=JSON.stringify(stops.map(stationKey));
  seen.add(signature);attempts++;
  progress("Comparaison des arrêts et détours routiers · "+attempts+"/8");
  await pause();
  let route;
  try{route=await routeFor(stops)}catch(e){if(best)break;throw e}
  if(!route?.legs||route.legs.length!==stops.length+1||route.legs.some(l=>!Number.isFinite(l.distance)||l.distance<0||!Number.isFinite(l.duration)||l.duration<0))throw Error("Distances d'étapes indisponibles");
  const nodes=[START,...stops,{key:END_KEY}];
  route.legs.forEach((leg,i)=>known.set(edgeKey(nodes[i],nodes[i+1]),{km:leg.distance/1000,minutes:leg.duration/60}));
  const calculated=simulate(route.legs,stops,battery,reserve,cons,profile);
  const detour=Math.max(0,route.distance/1000-km);
  if(calculated&&calculated.steps.every(s=>s.kwh>0.01)&&detour<=maxDetour+0.001){
   const score=planScore(calculated,stops,detour,opts);
   const entry={route,stops,calculated,detour,score,attempts,usedMatrix:!!roadMatrix};verifiedOptions.push(entry);if(!best||score<best.score)best=entry;
   validCount++;
   if(validCount>=3)break;
  }
 }
 return best?{...best,verifiedOptions}:null;
}
function simulate(legs,stops,battery,reserve,cons,profile={}){let soc=battery,elapsed=0,km=0,charge=0,energy=0,drive=0;const steps=[],segments=[];if(legs.length!==stops.length+1)return null;
 const nodes=[START,...stops,{km:profile.model?.km??legs.reduce((a,l)=>a+l.distance/1000,0)}];
 const estimates=legs.map((l,i)=>edgeEstimate(nodes[i],nodes[i+1],l.distance/1000,cons,profile));
 for(let i=0;i<legs.length;i++){const leg=legs[i],e=estimates[i],duration=leg.duration/60+e.delay;km+=leg.distance/1000;elapsed+=duration;drive+=duration;energy+=e.kwh;soc-=e.kwh*100/BATTERY_KWH;
 if(soc<requiredReserve(reserve,i<stops.length,profile)-1e-6)return null;
 segments.push({km,cons:leg.distance>0?e.kwh/(leg.distance/1000)*100:cons});
 if(i<stops.length){const target=requiredReserve(reserve,i+1<stops.length,profile)+estimates[i+1].kwh*100/BATTERY_KWH;if(target>80+1e-6)return null;const departure=Math.max(soc,Math.min(80,Math.ceil(target+3)));const kwh=(departure-soc)*BATTERY_KWH/100;const minutes=chargeMinutes(stops[i],soc,departure,profile);steps.push({station:stops[i],km,elapsed,arrival:soc,departure,kwh,minutes});soc=departure;elapsed+=minutes;charge+=minutes}}
 return {steps,arrival:soc,charge,elapsed,km,energy,drive,segments}}
async function json(url,{timeoutMs=35000,...options}={}){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);try{const r=await fetch(url,{...options,signal:controller.signal});if(!r.ok)throw Error("Service indisponible ("+r.status+")");return await r.json()}finally{clearTimeout(timer)}}
async function geocode(q){const coords=q.trim().match(/^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/);if(coords&&Math.abs(Number(coords[1]))<=90&&Math.abs(Number(coords[2]))<=180)return [Number(coords[1]),Number(coords[2])];const d=await json("https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q="+encodeURIComponent(q),{headers:{"Accept-Language":"fr"}});if(!d.length)throw Error("Lieu introuvable : "+q);return [Number(d[0].lat),Number(d[0].lon)]}
async function getRoute(points,annotations=false){const d=await json("https://router.project-osrm.org/route/v1/driving/"+points.map(p=>p[1]+","+p[0]).join(";")+"?overview=full&geometries=geojson&steps="+(annotations?"true":"false")+(annotations?"&annotations=distance,duration":""));if(d.code!=="Ok"||!d.routes?.length)throw Error("Aucun itinéraire trouvé");return d.routes[0]}
async function getRoadMatrix(chargers,km,start,dest,preferredPower,opts={}){
 const stations=shortlist(chargers,km,preferredPower,60,opts),nodes=[START,...stations,{key:END_KEY,km,distance:0}];
 const points=[start,...stations.map(c=>[c.lat,c.lon]),dest];
 if(stations.length===0)return null;
 const coords=points.map(p=>p[1].toFixed(6)+","+p[0].toFixed(6)).join(";");
 const data=await json("https://router.project-osrm.org/table/v1/driving/"+coords+"?annotations=distance,duration");
 if(data.code!=="Ok"||!Array.isArray(data.distances)||!Array.isArray(data.durations)||data.distances.length!==nodes.length||data.durations.length!==nodes.length)throw Error("Matrice de distances indisponible");
 const graph=new Map();
 for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++){
  const d=data.distances[i]?.[j],t=data.durations[i]?.[j];
  if(Number.isFinite(d)&&d>=0&&Number.isFinite(t)&&t>=0)graph.set(edgeKey(nodes[i],nodes[j]),{km:d/1000,minutes:t/60});
 }
 return graph;
}
async function findChargers(route){const m=pathMetrics(route.geometry.coordinates,route.distance/1000);let last=-Infinity;const sample=m.pts.filter((p,i)=>{if(i===0||i===m.pts.length-1||m.cumulative[i]-last>=2){last=m.cumulative[i];return true}return false});const data=await json("https://overpass-api.de/api/interpreter",{method:"POST",body:new URLSearchParams({data:"[out:json][timeout:25];nwr[\"amenity\"=\"charging_station\"](around:3500,"+sample.map(p=>p.map(x=>x.toFixed(5)).join(",")).join(",")+");out center tags;"})});return dedupeStations((data.elements||[]).map(e=>{const lat=e.lat??e.center?.lat,lon=e.lon??e.center?.lon;if(!Number.isFinite(lat)||!Number.isFinite(lon))return null;return {lat,lon,tags:e.tags||{},...nearest([lat,lon],m)}}).filter(c=>c&&c.distance<=3.5))}
let map,routeLayer,markers;
const SERVICE_LABELS={food:"Restauration",coffee:"Café",toilets:"Toilettes",shop:"Commerce",fuel:"Station-service",area:"Aire de services",rest:"Aire de repos"};
function explicitServices(tags={}){const list=[];if(tags.restaurant==="yes"||tags.fast_food==="yes"||tags.food==="yes")list.push("food");if(tags.cafe==="yes")list.push("coffee");if(tags.toilets==="yes")list.push("toilets");if(tags.shop==="yes"||tags.convenience==="yes")list.push("shop");if(tags.fuel==="yes")list.push("fuel");return list}
function poiKinds(t={}){let kinds=explicitServices(t);if(["restaurant","fast_food","food_court"].includes(t.amenity))kinds.push("food");if(t.amenity==="cafe")kinds.push("coffee");if(t.amenity==="toilets")kinds.push("toilets");if(t.amenity==="fuel")kinds.push("fuel");if(["convenience","supermarket","bakery","mall","kiosk"].includes(t.shop))kinds.push("shop");return [...new Set(kinds)]}
function pointInArea(point,geometry){if(!Array.isArray(geometry)||geometry.length<4||geometry[0].lat!==geometry.at(-1).lat||geometry[0].lon!==geometry.at(-1).lon||geometry.some(p=>!Number.isFinite(p.lat)||!Number.isFinite(p.lon)))return false;let inside=false;const [y,x]=point;for(let i=0,j=geometry.length-1;i<geometry.length;j=i++){const a=geometry[i],b=geometry[j];if((a.lat>y)!==(b.lat>y)&&x<(b.lon-a.lon)*(y-a.lat)/(b.lat-a.lat)+a.lon)inside=!inside}return inside}
function serviceInfo(c,elements=[]){const pos=[c.lat,c.lon],confirmed=new Set(explicitServices(c.tags)),nearby=new Set(),details=new Map();
 const areas=elements.filter(e=>e.type==="way"&&e.tags?.area!=="no"&&["services","rest_area"].includes(e.tags?.highway)&&!["private","no","customers","permit"].includes(e.tags?.access)&&pointInArea(pos,e.geometry));
 for(const area of areas){confirmed.add(area.tags.highway==="services"?"area":"rest");for(const kind of explicitServices(area.tags))confirmed.add(kind)}
 for(const e of elements){const t=e.tags||{};if(["private","no","customers","permit"].includes(t.access))continue;const lat=e.lat??e.center?.lat,lon=e.lon??e.center?.lon;if(!Number.isFinite(lat)||!Number.isFinite(lon))continue;const d=haversine(pos,[lat,lon]);const kinds=poiKinds(t),onSite=d<=.25&&areas.some(a=>pointInArea([lat,lon],a.geometry));if(!onSite&&d>.12)continue;for(const k of kinds)(onSite?confirmed:nearby).add(k);
 // Associate the name and hours only with the mapped business itself, never with a secondary amenity.
 const primary=["restaurant","fast_food","food_court"].includes(t.amenity)?"food":t.amenity==="cafe"?"coffee":t.amenity==="fuel"?"fuel":t.amenity==="toilets"?"toilets":["convenience","supermarket","bakery","mall","kiosk"].includes(t.shop)?"shop":null;
 const label=String(t["name:fr"]||t.name||t.brand||"").trim().slice(0,120),hours=String(t.opening_hours||"").trim().slice(0,180);
 if(primary&&(label||hours)){const key=primary+"|"+(label?normalized(label):e.type+":"+e.id+":"+lat+":"+lon),entry={kind:primary,name:label,hours,onSite,distance:d},old=details.get(key);if(!old||(!old.onSite&&onSite)||(old.onSite===onSite&&!old.hours&&hours))details.set(key,entry)}
 }
 const info={confirmed:[...confirmed],nearby:[...nearby].filter(k=>!confirmed.has(k))};if(details.size)info.details=[...details.values()].sort((a,b)=>Number(b.onSite)-Number(a.onSite)||a.distance-b.distance).slice(0,10);return info}
function serviceScore(stops,infos){return stops.reduce((sum,c)=>{const a=infos.get(stationKey(c))?.confirmed||[];return sum+(a.includes("food")?4:0)+(a.includes("coffee")?3:0)+(a.includes("toilets")?2:0)+(a.includes("shop")?2:0)+(a.includes("fuel")?1:0)+(a.includes("area")?2:0)+(a.includes("rest")?1:0)},0)}
function noExtraForServices(next,base,opts={}){if(!next?.calculated||!base?.calculated||!Number.isFinite(next.route.distance)||!Number.isFinite(next.calculated.elapsed)||!Number.isFinite(next.calculated.drive))return false;
 if(next.route.distance>base.route.distance+0.001||next.stops.length>base.stops.length||next.calculated.elapsed>base.calculated.elapsed+1e-6||next.calculated.drive>base.calculated.drive+1e-6)return false;
 if(next.stops.some(c=>!networkAllowed(c,opts)))return false;
 if(next.stops.reduce((n,c)=>n+favoritePenalty(c,opts),0)>base.stops.reduce((n,c)=>n+favoritePenalty(c,opts),0))return false;
 return opts.mode!=="eco"||priceTotal(next.calculated.steps,opts.prices,opts.price??.6)<=priceTotal(base.calculated.steps,opts.prices,opts.price??.6)+.001}
async function queryServices(stations){const unique=[...new Map(stations.map(c=>[stationKey(c),c])).values()].slice(0,30),parts=[],areas=[];for(const c of unique){const around="(around:250,"+c.lat.toFixed(5)+","+c.lon.toFixed(5)+")";parts.push('nwr["amenity"~"^(restaurant|fast_food|food_court|cafe|toilets|fuel)$"]'+around+';', 'nwr["shop"~"^(convenience|supermarket|bakery|mall|kiosk)$"]'+around+';');areas.push('way["highway"~"^(services|rest_area)$"]'+around+';')}
 if(!unique.length)return [];
 const query="[out:json][timeout:18];("+parts.join("")+");out center;("+areas.join("")+");out geom;";
 const data=await json("https://overpass-api.de/api/interpreter",{method:"POST",body:new URLSearchParams({data:query}),timeoutMs:22000});if(!Array.isArray(data.elements)||data.remark)throw Error("Services incomplets");return data.elements}
async function preferServices(base,chargers,ctx,opts,routeFor,status=()=>{},pause=()=>new Promise(r=>setTimeout(r,1100)),lookup=queryServices){
 const candidates=[base,...(base.verifiedOptions||[]).filter(p=>noExtraForServices(p,base,opts))],extras=[];
 // Nearest route-position alternatives; never widen the charging corridor to find amenities.
 for(const [index,c] of base.stops.slice(0,5).entries()){const left=index?base.stops[index-1].km:0,right=index+1<base.stops.length?base.stops[index+1].km:ctx.km;const alternatives=chargers.filter(x=>eligible(x,ctx.km)&&networkAllowed(x,opts)&&x.km>left&&x.km<right&&Math.abs(x.km-c.km)<=35&&!base.stops.some(y=>sameSite(x,y))).sort((a,b)=>a.distance-b.distance||Math.abs(a.km-c.km)-Math.abs(b.km-c.km)).slice(0,3);for(const x of alternatives)extras.push({index,c:x})}
 const all=[...new Map([...candidates.flatMap(p=>p.stops),...extras.map(e=>e.c)].map(c=>[stationKey(c),c])).values()].slice(0,30);let elements=[],lookupOK=true;status("Recherche des services aux arrêts et alternatives…");try{await pause();elements=await lookup(all)}catch(e){lookupOK=false}
 const infos=new Map(all.map(c=>[stationKey(c),{...serviceInfo(c,elements),checked:lookupOK}]));
 let best=base,score=serviceScore(base.stops,infos);
 for(const p of candidates){const n=serviceScore(p.stops,infos);if(n>score&&noExtraForServices(p,base,opts)){best=p;score=n}}
 // A few additional one-stop replacements, validated using the entire road route and battery model.
 const proposals=extras.map(({index,c})=>({stops:base.stops.map((s,i)=>i===index?c:s)})).map(p=>({...p,score:serviceScore(p.stops,infos)})).filter(p=>p.score>score).sort((a,b)=>b.score-a.score).slice(0,4);
 for(const p of proposals){if(p.score<=score)continue;try{status("Vérification des services sans détour supplémentaire…");await pause();const route=await routeFor(p.stops),calculated=simulate(route.legs,p.stops,ctx.battery,ctx.reserve,ctx.cons,ctx.profile);if(!calculated||calculated.steps.some(s=>s.kwh<=.01))continue;const next={route,stops:p.stops,calculated,detour:Math.max(0,route.distance/1000-ctx.km),usedMatrix:base.usedMatrix};if(noExtraForServices(next,base,opts)){best=next;score=p.score}}catch(e){}}
 const enhanced=best.stops.map(c=>({...c,services:infos.get(stationKey(c))||{...serviceInfo(c),checked:false}}));
 const decorated={...best,stops:enhanced,calculated:{...best.calculated,steps:best.calculated.steps.map((s,i)=>({...s,station:enhanced[i]}))}};
 return {plan:decorated,infos,notice:!lookupOK?"Données de services partielles (tags de borne uniquement) ; aucune distance ni durée estimée ajoutée.":best!==base?"Arrêts avec services privilégiés, sans distance ni durée estimée ajoutée par rapport au plan initial.":score>0?"Services repérés sur le plan initial, aucun détour ajouté pour les services.":"Aucun arrêt avec services mieux adapté sans détour ni durée supplémentaire ; plan initial conservé."}
}
const SERVICE_ICONS={food:"🍴",coffee:"☕",toilets:"🚻",shop:"🛒",fuel:"⛽",area:"🅿️",rest:"🌳"};
function renderServiceChips(parent,kinds,near=false){if(!kinds.length)return;const box=el("div","","service-chips");for(const k of kinds.filter(k=>Object.hasOwn(SERVICE_LABELS,k)))box.append(el("span",SERVICE_ICONS[k]+" "+SERVICE_LABELS[k],"service-chip"+(near?" uncertain":"")));parent.append(box)}
function displayServices(parent,c,{compact=false}={}){const info=c.services;if(!info)return;const main=el("div","","service-block"),confirmed=info.confirmed||[],nearby=info.nearby||[],entries=info.details||[];
 if(confirmed.length){main.append(el("p","Services cartographiés sur site","service-title"));renderServiceChips(main,confirmed)}
 if(nearby.length){main.append(el("p","À proximité · accès à pied non vérifié","service-title uncertain-label"));renderServiceChips(main,nearby,true)}
 if(!confirmed.length&&!nearby.length&&!entries.length){if(!compact)main.append(el("small",info.checked?"Services non renseignés dans la zone.":"Recherche des services indisponible.","service-note"))}
 if(entries.length){const detail=el("details","","service-details");detail.append(el("summary","Établissements et horaires"));if(!compact)detail.open=true;for(const r of entries){if(!Object.hasOwn(SERVICE_LABELS,r.kind))continue;const item=el("div","","service-place");item.append(el("strong",SERVICE_ICONS[r.kind]+" "+(r.name||SERVICE_LABELS[r.kind])),el("small",(r.onSite?"Même aire cartographiée":"À proximité · accès non vérifié")+" · "+Math.round(r.distance*1000)+" m à vol d’oiseau"),el("small",r.hours?"Horaires OSM : "+(r.hours==="24/7"?"24 h/24, 7 j/7":r.hours):"Horaires non renseignés"));detail.append(item)}main.append(detail)}
 if(confirmed.length||nearby.length||entries.length)main.append(el("small","Horaires et accès à vérifier. Ne traversez pas les voies rapides.","service-note"));parent.append(main)}
function mappedCount(value){const raw=String(value??"").trim();return /^[1-9][0-9]{0,3}$/.test(raw)?Number(raw):null}
function stationCapacity(tags={}){const capacity=mappedCount(tags.capacity),counts=["socket:type2_combo","socket:ccs2","socket:ccs"].map(k=>mappedCount(tags[k])).filter(n=>n!==null);return {capacity,ccs:counts.length?Math.max(...counts):null}}
function displayCapacity(parent,c){const {capacity,ccs:ccsCount}=stationCapacity(c.tags);const labels=[];if(capacity!==null)labels.push(capacity+" véhicule(s) en charge simultanée");if(ccsCount!==null)labels.push(ccsCount+" prise(s) CCS renseignée(s)");if(labels.length)parent.append(el("small","⚡ "+labels.join(" · ")+" (OSM, pas un état en direct)","station-count"));else parent.append(el("small","Nombre de points de charge non renseigné.","station-count"))}
function drawMap(route,chargers,stops,start,end){if(typeof L==="undefined"){$("map").textContent="Carte indisponible";return}if(!map){map=L.map("map").setView([46.8,2.5],6);L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:"© OpenStreetMap"}).addTo(map);markers=L.layerGroup().addTo(map)}if(routeLayer)map.removeLayer(routeLayer);markers.clearLayers();routeLayer=L.geoJSON(route.geometry,{style:{color:"#16a477",weight:5}}).addTo(map);L.marker(start).addTo(markers).bindPopup("Départ");L.marker(end).addTo(markers).bindPopup("Destination");const keys=new Set(stops.map(stationKey));const others=chargers.filter(c=>ccs(c.tags)&&!keys.has(stationKey(c)));const stride=Math.max(1,Math.ceil(others.length/35));const visible=[...others.filter((_,i)=>i%stride===0),...stops];for(const c of visible){const selected=keys.has(stationKey(c)),el=document.createElement("span");el.textContent=name(c)+(selected?" — arrêt prévu":"");L.circleMarker([c.lat,c.lon],{radius:selected?12:4,fillColor:selected?"#55d6a2":"#efa638",color:selected?"#fff":"#b77b33",weight:selected?3:1,fillOpacity:selected?1:.65}).addTo(markers).bindPopup(el)}map.invalidateSize();map.fitBounds(routeLayer.getBounds(),{padding:[20,20]})}
function el(tag,text,cls){const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e}
function navLink(label,url,secondary=false){const a=el("a",label,"navlink"+(secondary?" secondary":""));a.href=url;a.target="_blank";a.rel="noopener noreferrer";return a}
function navButtons(parent,lat,lon,label){parent.append(navLink("Google Maps · "+label,googleURL(lat,lon)),navLink("Apple Plans",appleURL(lat,lon),true))}
function renderChargers(chargers){const list=$("charger-list");list.replaceChildren();if(!chargers.length){list.append(el("p","Aucune borne recensée dans ce corridor.","fine"));return}const compatible=chargers.filter(c=>ccs(c.tags));const sorted=(compatible.length?compatible:chargers).slice().sort((a,b)=>a.km-b.km);const stride=Math.max(1,Math.ceil(sorted.length/30));for(const c of sorted.filter((_,i)=>i%stride===0||i===sorted.length-1)){const card=el("div","","charger");card.append(el("strong",name(c)),el("small",fmtKm(c.km)+" après le départ · "+(ccs(c.tags)?"CCS indiqué":"CCS non confirmé")+" · "+(power(c.tags)?power(c.tags)+" kW":"Puissance CCS non renseignée")+(activePlan&&!networkAllowed(c,networkOptions(activePlan.settings,activePlan.favorites))?" · Hors préférences réseau":"")));displayCapacity(card,c);displayServices(card,c);navButtons(card,c.lat,c.lon,"Vers cette borne");card.append(stationFavoriteButton(c));list.append(card)}}
const PREFERENCE_IDS=["start","destination","battery","reserve","consumption","price","max-detour","preferred-power","peak","charge-condition","weather-auto","wind-auto","relief-auto","public-rates","highway-speed","stop-margin","trip-mode","departure-at","network-policy","learning-auto","services-prefer",...NETWORKS.map(n=>"exclude-"+n),...NETWORKS.map(n=>"favorite-"+n),...NETWORKS.map(n=>"price-"+n)];
const SETTINGS_KEY="q4-e-trip-settings-3",HISTORY_KEY="q4-e-trip-history-3";
function readLocal(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback}catch(e){return fallback}}
function writeLocal(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true}catch(e){return false}}
const STATION_FAV_KEY="q4-e-trip-station-favorites-30";
function stationFavKey(c){return Number(c.lat).toFixed(5)+","+Number(c.lon).toFixed(5)}
function favoriteStations(){const data=readLocal(STATION_FAV_KEY,[]);return Array.isArray(data)?data.filter(c=>c&&Number.isFinite(c.lat)&&Number.isFinite(c.lon)&&Math.abs(c.lat)<=90&&Math.abs(c.lon)<=180&&c.tags&&typeof c.tags==="object").slice(0,100):[]}
function favoriteSnapshot(c){const tags={};for(const k of ["name","operator","brand","addr:street","addr:housenumber","addr:city","addr:postcode","capacity","socket:type2_combo","socket:type2_combo:output","socket:ccs","socket:ccs:output","socket:ccs2","socket:ccs2:output","socket:type2","socket:type2_cable"])if(c.tags?.[k]!=null)tags[k]=String(c.tags[k]).slice(0,200);return {lat:c.lat,lon:c.lon,tags,savedAt:Date.now()}}
function syncStationFavorite(b,rows=favoriteStations()){const selected=rows.some(c=>stationFavKey(c)===b._favoriteKey);b.textContent=selected?"★ Station favorite · retirer":"☆ Mémoriser cette station";b.setAttribute("aria-pressed",String(selected))}
function toggleStationFavorite(c){const rows=favoriteStations(),key=stationFavKey(c),index=rows.findIndex(x=>stationFavKey(x)===key);if(index>=0)rows.splice(index,1);else{if(rows.length>=100){$("station-fav-status").textContent="100 stations mémorisées : retirez-en une pour en ajouter.";return false}rows.unshift(favoriteSnapshot(c))}if(!writeLocal(STATION_FAV_KEY,rows)){$("station-fav-status").textContent="Impossible de mémoriser la station sur cet appareil.";return false}$("station-fav-status").textContent="";return true}
function stationFavoriteButton(c){const b=el("button","","subtle-btn station-favorite");b.type="button";b._favoriteKey=stationFavKey(c);syncStationFavorite(b);b.addEventListener("click",()=>{if(toggleStationFavorite(c)){syncStationFavorite(b);for(const other of document.querySelectorAll(".station-favorite"))syncStationFavorite(other);renderStationFavorites()}else{b.textContent="Impossible de modifier le favori";}});return b}
function renderStationFavorites(){const list=$("station-fav-list");list.replaceChildren();const rows=favoriteStations();if(!rows.length){list.append(el("p","Aucune station favorite pour le moment.","fine"));return}for(const c of rows){const card=el("div","","charger");card.append(el("strong",name(c)),el("small",address(c)));displayCapacity(card,c);navButtons(card,c.lat,c.lon,"Vers cette borne");card.append(stationFavoriteButton(c));list.append(card)}}
const LEARN_KEY="q4-e-trip-learning-28";
function learningRecords(){const rows=readLocal(LEARN_KEY,[]);return Array.isArray(rows)?rows.filter(r=>Number.isFinite(r.ratio)&&r.ratio>=.65&&r.ratio<=1.5&&Number.isFinite(r.km)&&r.km>=50).slice(-12):[]}
function learningFactor(rows){let sum=200,weight=200;for(const r of rows){const w=Math.min(r.km,400);sum+=w*r.ratio;weight+=w}return Math.max(.90,Math.min(1.15,sum/weight))}
function signedPercent(f){return (f>=1?"+":"")+(100*(f-1)).toFixed(1)+" %"}
function showLearning(){const rows=learningRecords(),factor=learningFactor(rows);$("learning-summary").textContent=rows.length?rows.length+" trajet(s) enregistré(s) · correction proposée "+signedPercent(factor)+" · référence inchangée.":"Aucun trajet réel enregistré. Correction 0 %.";const last=rows.at(-1);$("learning-last").textContent=last?"Dernier relevé : "+last.actual.toFixed(1)+" kWh/100 km réels pour "+last.predicted.toFixed(1)+" estimés avant correction. "+actualComparison(last):"";$("learning-save").disabled=!activePlan?.calculated;}
function recordConsumption(){const ctx=activePlan,calc=ctx?.calculated,feedback=$("learning-feedback");if(!calc)return;const km=Number($("real-km").value),actual=Number($("real-cons").value),predicted=calc.energy/calc.km*100/(Number(ctx.settings?.["learned-factor"])||1);if(!$("real-confirm").checked||!Number.isFinite(km)||km<50||Math.abs(km-calc.km)>calc.km*.10||!Number.isFinite(actual)||actual<10||actual>60||!Number.isFinite(predicted)||actual/predicted<.65||actual/predicted>1.5){feedback.textContent="Confirmez un trajet terminé et comparable (50 km minimum, écart de distance maximum 10 %, consommation plausible).";return}const realArrival=actualOptional("real-arrival",0,100),realDuration=actualOptional("real-duration",1,10080),realCost=actualOptional("real-cost",0,2000);if([realArrival,realDuration,realCost].some(Number.isNaN)){feedback.textContent="Vérifiez les valeurs facultatives saisies.";return}const rows=learningRecords();if(rows.some(r=>r.key===ctx.departure)){feedback.textContent="Ce départ a déjà été enregistré.";return}const entry={key:ctx.departure,km,actual,predicted,ratio:actual/predicted,planConsumption:calc.energy/calc.km*100,planArrival:calc.arrival,planDuration:calc.elapsed,planCost:priceTotal(calc.steps,ctx.prices,ctx.price),realArrival,realDuration,realCost};rows.push(entry);if(!writeLocal(LEARN_KEY,rows.slice(-12))){feedback.textContent="Stockage indisponible.";return}feedback.textContent="Relevé mémorisé. La correction s’appliquera au prochain calcul si vous l’activez. "+actualComparison(entry);$("real-confirm").checked=false;showLearning()}
const LOG_KEY="q4-e-trip-charges-29";
function chargeLog(){const rows=readLocal(LOG_KEY,[]);return Array.isArray(rows)?rows.filter(r=>r&&Number.isFinite(r.kwh)&&r.kwh>0&&Number.isFinite(r.cost)&&r.cost>=0&&Number.isFinite(r.minutes)&&r.minutes>0).slice(-200):[]}
function renderLog(){const rows=chargeLog(),list=$("log-list");list.replaceChildren();const totals=rows.reduce((a,r)=>({kwh:a.kwh+r.kwh,cost:a.cost+r.cost,minutes:a.minutes+r.minutes}),{kwh:0,cost:0,minutes:0});$("log-total").textContent=rows.length?rows.length+" recharge(s) · "+totals.kwh.toFixed(1)+" kWh · "+totals.cost.toFixed(2)+" € · "+fmtTime(totals.minutes)+" · "+(totals.cost/totals.kwh).toFixed(2)+" €/kWh en moyenne.":"Aucune recharge enregistrée.";
 for(let i=rows.length-1;i>=0;i--){const r=rows[i],item=el("div","","charger"),remove=el("button","Supprimer","subtle-btn log-remove");remove.type="button";remove.addEventListener("click",()=>{const current=chargeLog();if(current[i]?.id!==r.id)return;current.splice(i,1);if(writeLocal(LOG_KEY,current))renderLog();else $("log-status").textContent="Stockage indisponible."});item.append(el("strong",r.network||"Recharge"),el("small",clock(r.date)+" · "+r.kwh.toFixed(1)+" kWh · "+r.cost.toFixed(2)+" € · "+r.minutes+" min"),remove);list.append(item)}}
function addChargeLog(){const read=id=>$(id).value.trim(),networkName=read("log-network"),kwh=Number(read("log-kwh")),cost=Number(read("log-cost")),minutes=Number(read("log-minutes"));if(!read("log-kwh")||!read("log-cost")||!read("log-minutes")||!Number.isFinite(kwh)||kwh<.1||kwh>150||!Number.isFinite(cost)||cost<0||cost>500||!Number.isInteger(minutes)||minutes<1||minutes>1440){$("log-status").textContent="Renseignez les kWh (0,1–150), le prix payé (0–500 €) et la durée entière (1–1440 min).";return}const rows=chargeLog();rows.push({id:Date.now()+"-"+Math.random(),date:Date.now(),network:networkName.slice(0,80),kwh,cost,minutes});if(!writeLocal(LOG_KEY,rows.slice(-200))){$("log-status").textContent="Stockage indisponible.";return}for(const id of ["log-kwh","log-cost","log-minutes"])$(id).value="";$("log-status").textContent="Recharge enregistrée.";renderLog()}
function type2(tags){return /^(yes|[1-9][0-9]*)$/i.test(String(tags["socket:type2"]||tags["socket:type2_cable"]||""))}
async function destinationSearch(){const ctx=activePlan,out=$("destination-results"),btn=$("destination-search");if(!ctx||busy||btn.disabled)return;btn.disabled=true;out.replaceChildren(el("p","Recherche près de la destination…","fine"));try{const query='[out:json][timeout:18];nwr["amenity"="charging_station"](around:3000,'+ctx.dest.join(',')+');out center;';const data=await json("https://overpass-api.de/api/interpreter",{method:"POST",body:new URLSearchParams({data:query}),timeoutMs:22000});if(!Array.isArray(data.elements)||data.remark)throw Error("Données incomplètes");if(activePlan!==ctx)return;const candidates=data.elements.map(e=>{const lat=e.lat??e.center?.lat,lon=e.lon??e.center?.lon,tags=e.tags||{};if(!Number.isFinite(lat)||!Number.isFinite(lon)||(!ccs(tags)&&!type2(tags))||["private","no","customers","permit"].includes(tags.access))return null;const distance=haversine(ctx.dest,[lat,lon]);return {lat,lon,tags,distance,km:distance}}).filter(c=>c&&c.distance<=3).sort((a,b)=>a.distance-b.distance);const unique=dedupeStations(candidates).slice(0,8);out.replaceChildren();if(!unique.length)out.append(el("p","Aucune borne CCS ou Type 2 recensée dans ce rayon.","fine"));for(const c of unique){const card=el("div","","charger");card.append(el("strong",name(c)),el("small",c.distance.toFixed(2)+" km à vol d’oiseau · "+[ccs(c.tags)?"CCS"+(power(c.tags)?" "+power(c.tags)+" kW":""):"",type2(c.tags)?"Type 2":""].filter(Boolean).join(" / ")+" · disponibilité inconnue"));displayCapacity(card,c);navButtons(card,c.lat,c.lon,"Vers cette borne");card.append(stationFavoriteButton(c));out.append(card)}}catch(e){if(activePlan===ctx)out.replaceChildren(el("p","Recherche indisponible. Réessayez plus tard.","fine"))}finally{btn.disabled=false}}
function actualOptional(id,min,max){const raw=$(id).value.trim();if(!raw)return null;const value=Number(raw);return Number.isFinite(value)&&value>=min&&value<=max?value:NaN}
function actualComparison(r){const fmt=(n,d=1)=>(n>=0?"+":"")+n.toFixed(d);if(!Number.isFinite(r.planConsumption))return "";const bits=["Consommation : "+fmt(r.actual-r.planConsumption)+" kWh/100 km"];if(r.realArrival!=null)bits.push("Batterie : "+fmt(r.realArrival-r.planArrival)+" points");if(r.realDuration!=null)bits.push("Durée : "+fmt(r.realDuration-r.planDuration,0)+" min");if(r.realCost!=null)bits.push("Recharges : "+fmt(r.realCost-r.planCost,2)+" €");return "Écarts réel − prévu : "+bits.join(" · ")+"."}
function tollTotal(){const raw=$("toll-price").value.trim(),v=Number(raw),ctx=activePlan;$("trip-total").textContent=ctx?.calculated&&raw&&Number.isFinite(v)&&v>=0&&v<=1000?(priceTotal(ctx.calculated.steps,ctx.prices,ctx.price)+v).toFixed(2)+" €":"—";$("toll-status").textContent=raw&&(!Number.isFinite(v)||v<0||v>1000)?"Saisissez un montant de 0 à 1 000 €.":""}
function gatherSettings(){const out={};for(const id of PREFERENCE_IDS){const input=$(id);if(input)out[id]=input.type==="checkbox"?input.checked:input.value}return out}
function applySettings(values){for(const id of PREFERENCE_IDS){const input=$(id);if(!input||!Object.hasOwn(values,id))continue;if(input.type==="checkbox")input.checked=!!values[id];else input.value=values[id]}}
function savePreferences(){writeLocal(SETTINGS_KEY,gatherSettings())}
function renderHistory(){const list=$("history-list");list.replaceChildren();const entries=readLocal(HISTORY_KEY,[]);if(!Array.isArray(entries)||!entries.length){list.append(el("p","Aucun trajet enregistré.","fine"));return}
 for(const entry of entries){const button=el("button",(entry.settings.start||"Ma position")+" → "+entry.settings.destination,"history-item");button.type="button";button.addEventListener("click",()=>{applySettings(entry.settings);savePreferences();$("status").textContent="Trajet chargé. Vérifiez la batterie actuelle avant le calcul."});list.append(button)}
}
function rememberTrip(settings=gatherSettings()){let history=readLocal(HISTORY_KEY,[]);if(!Array.isArray(history))history=[];history=history.filter(e=>e.settings?.start!==settings.start||e.settings?.destination!==settings.destination);history.unshift({settings,date:Date.now()});writeLocal(HISTORY_KEY,history.slice(0,5));renderHistory()}
function getPrices(){const out={};for(const n of NETWORKS){const raw=$("price-"+n).value.trim();if(raw){const v=Number(raw);if(!Number.isFinite(v)||v<0||v>3)throw Error("Tarif invalide : "+n);out[n]=v}}return out}
const SAVED_KEY="q4-e-trip-saved-24";
let activePlan=null, busy=false;
function refreshSaved(){const data=readLocal(SAVED_KEY,null);$("saved-info").textContent=data?.ctx?"Trajet mémorisé : "+data.ctx.destination+" · "+clock(data.savedAt):"Aucun trajet sauvegardé."; $("restore-plan").disabled=busy||!data?.ctx;$("delete-plan").disabled=busy||!data?.ctx;}
function savePlan(){if(busy||!activePlan?.calculated)return;const ctx=activePlan;const ok=writeLocal(SAVED_KEY,{savedAt:Date.now(),ctx:{...ctx,chargers:ctx.chargers.slice(0,400)}});refreshSaved();$("save-feedback").textContent=ok?"Trajet sauvegardé sur cet appareil.":"Sauvegarde impossible (stockage indisponible).";}
function restorePlan(){if(busy)return;const data=readLocal(SAVED_KEY,null),ctx=data?.ctx;if(!ctx?.calculated||!Array.isArray(ctx.stops)||!ctx.route?.geometry)return;applySettings(ctx.settings||{});savePreferences();renderPlan({...ctx,restored:true});$("status").textContent="Trajet sauvegardé chargé. Recalculez avant le départ."; $("actual-battery").value="";}

function setBusy(value){busy=value;$("voyage-toggle").disabled=value||!activePlan?.calculated;$("compare-modes").disabled=value||!activePlan?.calculated;$("compare-speeds").disabled=value||!activePlan?.calculated;$("nearby-search").disabled=value||!activePlan;for(const b of document.querySelectorAll(".extra-action"))b.disabled=value;$("plan").disabled=value;$("replan").disabled=value;for(const b of document.querySelectorAll(".replace-station"))b.disabled=value; $("save-plan").disabled=value||!activePlan?.calculated;refreshSaved()}
function renderPlan(ctx,scroll=true,{keepComparison=false}={}){
 const previous=activePlan;activePlan=ctx;$("live-all-results").replaceChildren();$("live-all").disabled=!ctx.stops.length;$("toll-price").value="";tollTotal();$("real-km").value=ctx.calculated?String(Math.round(ctx.calculated.km)):"";$("real-cons").value="";for(const id of ["real-arrival","real-duration","real-cost"])$(id).value="";$("destination-results").replaceChildren();$("real-confirm").checked=false;$("learning-feedback").textContent="";showLearning();if(!keepComparison){$("mode-comparison").replaceChildren();$("comparison-status").textContent="";}if(previous!==ctx)resetVoyage();
 const {route,km,chargers,stops,calculated,warning,optimization,start,dest,reserve,cons,price,prices,profile,weatherText}=ctx;
 $("plan-assumptions").textContent="Mode "+MODES[ctx.mode]+" · départ "+ctx.battery+" % · réserve "+reserve+" % · marge aux bornes +"+(profile.stopMargin||0)+" points · "+clock(ctx.departure)+" (heure de votre appareil)"+(ctx.restored?" · Trajet sauvegardé : recalculez avant de partir.":"")+(ctx.settings?.["network-policy"]==="strict"?" · Favoris uniquement":ctx.settings?.["network-policy"]==="preferred"?" · Favoris prioritaires":"")+(networkOptions(ctx.settings,ctx.favorites).excluded.length?" · Réseaux exclus : "+networkOptions(ctx.settings,ctx.favorites).excluded.join(", "):"");
 $("eta").textContent=calculated?clock(ctx.departure,calculated.elapsed):"—";
 $("save-feedback").textContent="";$("stops").replaceChildren();$("nav").replaceChildren();$("charger-list").replaceChildren();
 $("distance").textContent=fmtKm(route.distance/1000);$("duration").textContent=fmtTime(calculated?calculated.elapsed:route.duration/60);$("arrival").textContent=calculated?(displaySOC(calculated.arrival))+" %":"—";$("energy").textContent=(calculated?.energy??route.distance/1000*cons/100).toFixed(1)+" kWh";$("range").textContent=fmtKm(7700/cons);$("reserve-gap").textContent=calculated?((calculated.arrival-reserve)*.77).toFixed(1)+" kWh":"—";
 const totalKwh=calculated?calculated.steps.reduce((sum,s)=>sum+s.kwh,0):null;const totalCost=calculated?priceTotal(calculated.steps,prices,price):null;const detour=calculated?Math.max(0,route.distance/1000-km):null;
 $("detour-result").textContent=detour===null?"—":"+"+detour.toFixed(1)+" km";$("charge-cost").textContent=totalCost===null?"—":totalCost.toFixed(2)+" €";$("charge-energy").textContent=totalKwh===null?"—":totalKwh.toFixed(1)+" kWh";$("drive-time").textContent=fmtTime(calculated?.drive??route.duration/60);
 $("used-consumption").textContent=(calculated?.energy!=null&&calculated.km>0?calculated.energy/calculated.km*100:cons).toFixed(1)+" kWh/100 km";$("weather-result").textContent=weatherText;
 const advice=$("advice");advice.className="advice"+(calculated?"":" warn");advice.textContent=calculated?(stops.length?stops.length+" recharge(s) · "+fmtTime(calculated.charge)+" de recharge estimée, incluses dans la durée totale. Objectif de réserve respecté selon votre consommation. "+optimization+" Détour total : "+detour.toFixed(1)+" km. Coût indicatif : "+totalCost.toFixed(2)+" €. Vérifiez le sens de circulation et les accès.":"Trajet réalisable sans recharge selon les hypothèses saisies."):(warning||"Aucun plan validé. Ne partez pas sans vérifier les recharges.");
 if(calculated){for(const [i,s] of calculated.steps.entries()){const c=s.station,card=el("article","","stop");const rate=tariff(c,prices,price);card.append(el("h3","Arrêt "+(i+1)+" · "+name(c)),el("p","À "+fmtKm(s.km)+" du départ · après "+fmtTime(s.elapsed)),el("p","Arrivée estimée : "+clock(ctx.departure,s.elapsed)+" · reprise "+clock(ctx.departure,s.elapsed+s.minutes)),el("p","Consommation de cette étape : "+(calculated.segments?.[i]?.cons??cons).toFixed(1)+" kWh/100 km"),el("p","Batterie : "+Math.floor(s.arrival)+" % → "+Math.ceil(s.departure)+" % · "+s.kwh.toFixed(1)+" kWh"),el("p","Recharge : environ "+Math.round(s.minutes)+" min · "+(power(c.tags)?power(c.tags)+" kW borne":"Puissance inconnue, hypothèse 50 kW")+" · véhicule limité à "+profile.peak+" kW"),el("p","Coût indicatif : "+(s.kwh*rate).toFixed(2)+" € à "+rate.toFixed(2)+" €/kWh ("+network(c)+" · "+tariffInfo(c,prices,price).source+")"),el("small","CCS indiqué dans OpenStreetMap ; vérifiez disponibilité, sens de circulation et tarifs."));displayCapacity(card,c);displayServices(card,c);navButtons(card,c.lat,c.lon,"Arrêt "+(i+1));card.append(stationFavoriteButton(c));addReplacement(card,i,ctx);stationInfo(card,c);$("stops").append(card)}navButtons($("nav"),dest[0],dest[1],"Destination finale");const full=googleTripURL(ctx);if(full)$("nav").append(navLink("Google Maps · Trajet avec les arrêts",full),el("p","Vérifiez que Google Maps conserve toutes les étapes. Sinon, lancez la navigation arrêt par arrêt.","fine"));else $("nav").append(el("p","Plus de 3 arrêts : utilisez les boutons de navigation étape par étape.","fine"))}
 $("results").classList.remove("hidden");drawMap(route,chargers,stops,start,dest);if(calculated&&!stops.length)$("charger-list").append(el("p","Aucune recherche de borne nécessaire pour ce trajet.","fine"));else renderChargers(chargers);
 if(scroll)$("results").scrollIntoView({behavior:"smooth",block:"start"});activePlan=ctx;$("save-plan").disabled=busy||!calculated;$("compare-modes").disabled=busy||!calculated;renderBattery(ctx);renderAltitude(ctx);renderVoyage();$("speed-comparison").replaceChildren();$("speed-status").textContent="";$("nearby-results").replaceChildren();
}
function alternatives(ctx,index){const original=ctx.stops[index],left=index?ctx.stops[index-1].km:0,right=index+1<ctx.stops.length?ctx.stops[index+1].km:ctx.km;return dedupeStations(ctx.chargers).filter(c=>eligible(c,ctx.km)&&networkAllowed(c,networkOptions(ctx.settings,ctx.favorites))&&c.km>left&&c.km<right&&!ctx.stops.some(s=>sameSite(s,c))&&Math.abs(c.km-original.km)<=100).sort((a,b)=>Math.abs(a.km-original.km)-Math.abs(b.km-original.km)).slice(0,35)}
async function verifiedReplacement(ctx,index,c){
 if(!networkAllowed(c,networkOptions(ctx.settings,ctx.favorites)))return null;
 const stops=ctx.stops.slice();stops[index]=c;
 const route=await getRoute([ctx.start,...stops.map(s=>[s.lat,s.lon]),ctx.dest]);
 const calculated=simulate(route.legs,stops,ctx.battery,ctx.reserve,ctx.cons,ctx.profile);
 if(!calculated||calculated.steps.some(s=>s.kwh<=0.01)||Math.max(0,route.distance/1000-ctx.km)>ctx.maxDetour+.001)return null;
 return {...ctx,stops,route,calculated,restored:false,optimization:"Borne modifiée et trajet vérifié."};
}
function addReplacement(card,index,ctx){
 const candidates=alternatives(ctx,index);
 if(!candidates.length){card.append(el("p","Aucune alternative recensée dans la zone de cet arrêt.","fine"));return}
 const detail=el("details","","replace-details"),summary=el("summary","Remplacer cette borne"),select=el("select",""),placeholder=el("option","Choisir une autre borne");placeholder.value="";select.append(placeholder);
 for(const [j,c] of candidates.entries()){const option=el("option",name(c)+" · "+fmtKm(c.km)+" · "+(power(c.tags)?power(c.tags)+" kW":"puissance inconnue"));option.value=String(j);select.append(option)}
 select.setAttribute("aria-label","Choisir une autre borne");const btn=el("button","Vérifier ce remplacement","replace-station"),msg=el("p","","fine");btn.type="button";
 btn.addEventListener("click",async()=>{if(busy||select.value==="")return;const c=candidates[Number(select.value)];if(!c)return;setBusy(true);msg.textContent="Vérification des distances et de la réserve…";
 try{const replacement=await verifiedReplacement(ctx,index,c);if(!replacement){msg.textContent="Remplacement impossible avec votre réserve et votre limite de détour. Plan initial conservé.";return}
 renderPlan(replacement,false);$("replan-status").textContent="Borne remplacée, trajet recalculé.";
 }catch(e){msg.textContent="Vérification indisponible. Plan initial conservé."}finally{setBusy(false)}});
 detail.append(summary,select,btn,msg);card.append(detail);addBackups(card,index,ctx,candidates);
}
async function computeLeg(input,status=()=>{}){
 const {start,dest,battery,requestedReserve,mode,baseCons,price,maxDetour,preferredPower,profile,departure,favorites,weatherEnabled,windEnabled,reliefEnabled,publicRates,settings,prices,destination,baseRoute,sharedChargers,sharedWeather}=input;
 const reserve=effectiveReserve(requestedReserve,mode),opts={mode,...networkOptions(settings,favorites),prices,price,preferredPower};let cons=baseCons,env=sharedWeather?.env||{},speed=Number(input.settings?.["highway-speed"]||130),margin=Number(input.settings?.["stop-margin"]|| (input.settings?.["stop-margin"]==="0"?"0":"3"));if(![110,120,130].includes(speed))speed=130;if(![0,3,5].includes(margin))margin=3;
 let route=baseRoute||await getRoute([start,dest],true),baseRouteForTrip=route,km=route.distance/1000,chargers=sharedChargers||[],stops=[],calculated=null,warning="",optimization="",weatherText="Ajustement météo désactivé.";
 if(weatherEnabled&&!sharedWeather){status("Météo prévisionnelle du trajet…");try{const temps=await routeWeather(route,departure);env.temps=temps;cons=weatherConsumption(baseCons,temps);weatherText="Open-Meteo : "+temps.map(t=>t.toFixed(0)+" °C").join(" / ")+" · consommation de référence "+baseCons.toFixed(1)+" → "+cons.toFixed(1)+" kWh/100 km (estimation)."}catch(e){weatherText="Météo indisponible, consommation saisie conservée.";}}
 if(sharedWeather){cons=sharedWeather.cons;weatherText=sharedWeather.weatherText.replace(/ (Vitesse cible|Données de vitesse).*$/, "")}
 else{
 if(windEnabled){status("Estimation du vent…");try{const w=await routeWind(route,departure,baseCons);env.wind=w;cons+=w.extra;weatherText+=" Vent de face moyen échantillonné "+w.head.toFixed(0)+" km/h · +"+w.extra.toFixed(1)+" kWh/100 km."}catch(e){weatherText+=" Vent indisponible, sans correction."}}
 if(reliefEnabled){status("Estimation du dénivelé…");try{const h=await routeRelief(route,baseCons);env.relief=h;cons+=h.extra;weatherText+=" Relief échantillonné : +"+Math.round(h.up)+" m / −"+Math.round(h.down)+" m · +"+h.extra.toFixed(1)+" kWh/100 km ("+h.source+")."}catch(e){weatherText+=" Altitude indisponible, sans correction."}}
 }
 if(!env.speedSource){const p=speedProfile(route);env.speedBins=p.bins;env.speedEligible=p.eligible;env.speedSource=p.source;}
 // Keep the compact speed bins, not the large raw annotations, in saved plans.
 if(route.legs?.some(l=>l.annotation||l.steps)){route={...route,legs:route.legs.map(({annotation,steps,...leg})=>leg)};baseRouteForTrip=route;}
 const model=buildModel(env,km,baseCons,speed);const learned=Math.max(.90,Math.min(1.15,Number(settings?.["learned-factor"])||1));for(const part of model.parts)part.cons*=learned;model.avg*=learned;cons=model.avg;
 const detailedProfile={...profile,model,stopMargin:margin};
 weatherText+=(env.speedBins?" Vitesse cible "+speed+" km/h sur "+Math.round(env.speedEligible)+" km exploitables · "+env.speedSource+".":" Données de vitesse insuffisantes : aucune correction de vitesse.");
 if(learned!==1)weatherText+=" Correction personnelle : "+signedPercent(learned)+".";
 if(battery<reserve){warning="Batterie de départ inférieure à la réserve de "+reserve+" %.";}else if(battery-pct(km,cons)>=reserve-1e-8){calculated=simulate(route.legs,[],battery,reserve,cons,detailedProfile)}else{status("Recherche des bornes CCS et des arrêts…");try{if(!sharedChargers)chargers=await findChargers(route);chargers=dedupeStations(chargers).map(c=>({...c,allowPublicRate:!!publicRates}));let roadMatrix=null;
 status("Comparaison des accès routiers aux bornes CCS…");
 try{await new Promise(r=>setTimeout(r,1100));roadMatrix=await getRoadMatrix(chargers,km,start,dest,preferredPower,opts)}catch(e){status("Matrice indisponible : vérification des itinéraires candidats…")}
 const verified=await planWithRetries(chargers,km,battery,reserve,cons,candidates=>getRoute([start,...candidates.map(c=>[c.lat,c.lon]),dest]),status,undefined,{...opts,roadMatrix,maxDetour,preferredPower,baseSpeed:Math.max(30,km/(route.duration/3600||1)),profile:detailedProfile});
 if(verified){let chosen=verified;let serviceNotice="";
 if(settings?.["services-prefer"]===true&&verified.stops.length){try{const result=await preferServices(verified,chargers,{battery,reserve,cons,km,profile:detailedProfile},opts,arr=>getRoute([start,...arr.map(c=>[c.lat,c.lon]),dest]),status);chosen=result.plan;serviceNotice=" "+result.notice;chargers=chargers.map(c=>result.infos.has(stationKey(c))?{...c,services:result.infos.get(stationKey(c))}:c)}catch(e){serviceNotice=" Recherche de services indisponible ; plan initial conservé."}}
 route=chosen.route;stops=chosen.stops;calculated=chosen.calculated;optimization=(chosen.usedMatrix?"Accès routiers comparés.":"Accès vérifiés sur les itinéraires candidats (comparaison limitée).")+serviceNotice}
 else warning="Aucun plan compatible validé avec un détour maximal de "+maxDetour+" km et la réserve de "+reserve+" %."+(opts.networkPolicy==="strict"||opts.excluded.length?" Les restrictions réseau sont conservées : vérifiez ou élargissez vos réseaux autorisés.":" Essayez un détour maximal plus élevé ou vérifiez manuellement les bornes CCS.")+" Ne réduisez pas la réserve pour forcer le calcul."}catch(e){warning="Recherche de bornes ou vérification routière indisponible. Aucun plan de recharge validé."}}
 return {route,baseRoute:baseRouteForTrip,km,chargers,stops,calculated,warning,optimization,start,dest,reserve,cons,price,prices,profile:detailedProfile,env,speed,weatherText,battery,maxDetour,destination,mode,departure,settings,requestedReserve,baseCons,weatherEnabled,windEnabled,reliefEnabled,publicRates,preferredPower,favorites};

}
async function plan(){if(busy)return;const destination=$("destination").value.trim(),startText=$("start").value.trim(),battery=Number($("battery").value),requestedReserve=Number($("reserve").value),mode=Object.hasOwn(MODES,$("trip-mode").value)?$("trip-mode").value:"fast",reserve=effectiveReserve(requestedReserve,mode),baseCons=Number($("consumption").value),price=Number($("price").value),maxDetour=Number($("max-detour").value),preferredPower=Number($("preferred-power").value);let cons=baseCons;const profile={peak:Number($("peak").value),condition:Number($("charge-condition").value)};const dateInput=$("departure-at").value,departure=dateInput?new Date(dateInput).getTime():Date.now(),favorites=NETWORKS.filter(n=>$("favorite-"+n).checked),weatherEnabled=$("weather-auto").checked,windEnabled=$("wind-auto").checked,reliefEnabled=$("relief-auto").checked,publicRates=$("public-rates").checked,settings=gatherSettings();settings["learned-factor"]=settings["learning-auto"]===true?learningFactor(learningRecords()):1;let prices;const status=s=>$("status").textContent=s;const networkOpts=networkOptions(settings,favorites);if(networkOpts.networkPolicy==="strict"&&!favorites.some(n=>!networkOpts.excluded.includes(n))){status("Sélectionnez au moins un réseau favori non exclu, ou choisissez une priorité souple.");return}if(favorites.some(n=>networkOpts.excluded.includes(n))){status("Un réseau ne peut pas être à la fois favori et exclu.");return}try{prices=getPrices()}catch(e){status(e.message);return}if(!Number.isFinite(profile.peak)||profile.peak<50||profile.peak>160||![1,.75,.6].includes(profile.condition)||!destination||!Number.isFinite(price)||price<0||price>3||!Number.isFinite(maxDetour)||maxDetour<0||maxDetour>100||!Number.isFinite(preferredPower)||preferredPower<50||preferredPower>350||!Number.isFinite(cons)||cons<10||cons>60||!Number.isFinite(battery)||!Number.isFinite(reserve)||battery<5||battery>100||requestedReserve<5||requestedReserve>40||battery<reserve){status("Vérifiez les réglages (prix, détour, puissance, consommation et batterie).");return}
 if(!Number.isFinite(departure)||departure<Date.now()-120000||departure>Date.now()+7*86400000){status("Choisissez une date de départ entre maintenant et les 7 prochains jours (ou laissez vide).");return}
 savePreferences();const button=$("plan");setBusy(true);activePlan=null;button.textContent="Calcul en cours…";$("results").classList.add("hidden");$("stops").replaceChildren();$("nav").replaceChildren();$("charger-list").replaceChildren();
 try{status("Recherche du trajet…");let start;if(!startText||startText.toLowerCase()==="ma position"){start=await new Promise((resolve,reject)=>navigator.geolocation?navigator.geolocation.getCurrentPosition(p=>resolve([p.coords.latitude,p.coords.longitude]),()=>reject(Error("Position refusée. Saisissez un départ.")),{enableHighAccuracy:true,timeout:12000}):reject(Error("Position indisponible")))}else{start=await geocode(startText);await new Promise(r=>setTimeout(r,1100))}const dest=await geocode(destination);const ctx=await computeLeg({start,dest,battery,requestedReserve,mode,baseCons,price,maxDetour,preferredPower,profile,departure,favorites,weatherEnabled,windEnabled,reliefEnabled,publicRates,settings,prices,destination},status);const calculated=ctx.calculated;
 renderPlan(ctx);$("actual-battery").value="";$("replan-status").textContent="";status(calculated?"Calcul terminé. Vérifiez les bornes avant de partir.":"Recharge non validée. Consultez les résultats.");if(calculated)rememberTrip(settings);
 }catch(e){status(e.message||"Erreur de calcul.")}finally{setBusy(false);button.textContent="Calculer mon itinéraire →"}}
let voyageIndex=0,voyageOn=false;
function resetVoyage(){voyageIndex=0;voyageOn=false;$("voyage-panel").classList.add("hidden");$("details-results").classList.remove("hidden")}
function renderVoyage(){
 const ctx=activePlan,box=$("voyage-content");box.replaceChildren();if(!ctx?.calculated){$("voyage-toggle").disabled=true;return}$("voyage-toggle").disabled=busy;
 $("voyage-toggle").textContent=voyageOn?"Revenir au trajet détaillé":"Ouvrir le mode voyage";
 if(!voyageOn)return;
 const step=ctx.calculated.steps[voyageIndex],card=el("div","","voyage-card"),previousKm=voyageIndex?ctx.calculated.steps[voyageIndex-1].km:0;
 card.append(el("small",step?"ARRÊT "+(voyageIndex+1)+" / "+ctx.stops.length:"DESTINATION","voyage-step"));
 const progress=el("div","","voyage-progress");progress.setAttribute("role","img");progress.setAttribute("aria-label",voyageIndex+" arrêts terminés sur "+ctx.stops.length);for(let i=0;i<Math.min(ctx.stops.length+1,60);i++)progress.append(el("span","",i<voyageIndex?"done":i===voyageIndex?"current":""));card.append(progress);
 if(step){
 const station=step.station;card.append(el("h3",name(station)),el("p",fmtKm(Math.max(0,step.km-previousKm))+" depuis l’étape précédente · Arrivée "+clock(ctx.departure,step.elapsed),"voyage-distance"));
 const metrics=el("div","","voyage-metrics");for(const [label,value] of [["ARRIVÉE PRÉVUE",Math.floor(step.arrival)+" %"],["RECHARGER À",Math.ceil(step.departure)+" %"]]){const m=el("div","","voyage-metric");m.append(el("small",label),el("strong",value));metrics.append(m)}card.append(metrics,el("p","⚡ "+Math.round(step.minutes)+" min estimées · "+step.kwh.toFixed(1)+" kWh","voyage-charge"));
 navButtons(card,station.lat,station.lon,"Prochain arrêt");
 const next=el("button","Recharge terminée → étape suivante","subtle-btn voyage-next");next.type="button";next.addEventListener("click",()=>{voyageIndex++;renderVoyage()});card.append(next);displayServices(card,station,{compact:true});displayCapacity(card,station);card.append(stationFavoriteButton(station));stationInfo(card,station);
 }else{card.append(el("h3",ctx.destination),el("p",fmtKm(Math.max(0,ctx.calculated.km-previousKm))+" depuis l’étape précédente · Arrivée "+clock(ctx.departure,ctx.calculated.elapsed),"voyage-distance"));const metrics=el("div","","voyage-metrics arrival-only"),m=el("div","","voyage-metric");m.append(el("small","BATTERIE À DESTINATION"),el("strong",displaySOC(ctx.calculated.arrival)+" %"));metrics.append(m);card.append(metrics);navButtons(card,ctx.dest[0],ctx.dest[1],"Destination")}
 if(voyageIndex>0){const prev=el("button","Revenir à l’étape précédente","subtle-btn");prev.type="button";prev.addEventListener("click",()=>{voyageIndex--;renderVoyage()});card.append(prev)}
 const recalc=el("button","Recalculer à l’arrêt","subtle-btn");recalc.type="button";recalc.addEventListener("click",()=>{voyageOn=false;$("voyage-panel").classList.add("hidden");$("details-results").classList.remove("hidden");renderVoyage();$("actual-battery").scrollIntoView({behavior:"smooth",block:"center"})});card.append(recalc);
 box.append(card,el("p","Distances et heures prévues, pas de suivi en direct. Chaque étape est validée manuellement à l’arrêt.","fine"));
}
function batterySeries(ctx){if(!ctx.calculated)return [];return [{km:0,soc:ctx.battery},...ctx.calculated.steps.flatMap(s=>[{km:s.km,soc:s.arrival},{km:s.km,soc:s.departure}]),{km:ctx.calculated.km,soc:ctx.calculated.arrival}]}
function renderBattery(ctx){
 const box=$("battery-chart");box.replaceChildren();const series=batterySeries(ctx);if(!series.length){box.append(el("p","Aucun profil validé.","fine"));return}
 const make=(tag,attrs,text)=>{const a=document.createElementNS("http://www.w3.org/2000/svg",tag);for(const [k,v] of Object.entries(attrs))a.setAttribute(k,String(v));if(text!==undefined)a.textContent=text;return a};
 if(!document.createElementNS)return;
 const svg=make("svg",{viewBox:"0 0 360 210",role:"img","aria-label":"Batterie prévue au fil du trajet, réserve "+ctx.reserve+" %"}),max=Math.max(1,series.at(-1).km),x=k=>38+k/max*304,y=b=>16+(100-b)*1.58;
 for(const v of [0,25,50,75,100]){svg.append(make("line",{x1:38,x2:342,y1:y(v),y2:y(v),stroke:"#334453"}),make("text",{x:30,y:y(v)+4,"text-anchor":"end",fill:"#aebdc8","font-size":10},v+"%"))}
 svg.append(make("line",{x1:38,x2:342,y1:y(ctx.reserve),y2:y(ctx.reserve),stroke:"#f5ae56","stroke-dasharray":"5 4","stroke-width":2}),make("polyline",{points:series.map(p=>x(p.km)+","+y(p.soc)).join(" "),fill:"none",stroke:"#b9f4d4","stroke-width":3,"stroke-linejoin":"round"}));
 for(const p of series)svg.append(make("circle",{cx:x(p.km),cy:y(p.soc),r:3,fill:"#b9f4d4"}));
 for(const [i,t] of [0,.5,1].entries())svg.append(make("text",{x:x(max*t),y:193,"text-anchor":i===0?"start":i===2?"end":"middle",fill:"#aebdc8","font-size":11},Math.round(max*t)+" km"));
 const list=el("div","","battery-stops");for(const [i,t] of ctx.calculated.steps.entries())list.append(el("p","Arrêt "+(i+1)+" · "+fmtKm(t.km)+" : "+Math.floor(t.arrival)+" % → "+Math.ceil(t.departure)+" %"));list.append(el("p","Destination · "+fmtKm(ctx.calculated.km)+" : "+displaySOC(ctx.calculated.arrival)+" %"));box.append(svg,list,el("p","Vert : batterie estimée · pointillés orange : réserve "+ctx.reserve+" % · objectif aux bornes "+(ctx.reserve+(ctx.profile.stopMargin||0))+" % · remontées verticales : recharges.","fine"));
}
function renderAltitude(ctx){
 const box=$("altitude-chart");box.replaceChildren();const h=ctx.env?.relief?.heights;
 if(!h?.length){box.append(el("p",ctx.reliefEnabled?"Altitude non récupérée. Relancez le calcul ultérieurement.":"Activez le dénivelé dans les réglages pour afficher le profil.","fine"));return}
 const make=(tag,attrs,text)=>{const a=document.createElementNS("http://www.w3.org/2000/svg",tag);for(const [k,v] of Object.entries(attrs))a.setAttribute(k,String(v));if(text!==undefined)a.textContent=text;return a};
 const lo=Math.floor(Math.min(...h)/50)*50,hi=Math.max(lo+50,Math.ceil(Math.max(...h)/50)*50),x=i=>42+i/(h.length-1)*300,y=v=>16+(hi-v)/(hi-lo)*110;
 const svg=make("svg",{viewBox:"0 0 360 160",role:"img","aria-label":"Altitude échantillonnée du parcours initial"});
 for(const v of [lo,(lo+hi)/2,hi])svg.append(make("line",{x1:42,x2:342,y1:y(v),y2:y(v),stroke:"#334453"}),make("text",{x:38,y:y(v)+4,"text-anchor":"end",fill:"#aebdc8","font-size":10},Math.round(v)+"m"));
 svg.append(make("polyline",{points:h.map((v,i)=>x(i)+","+y(v)).join(" "),fill:"none",stroke:"#b9f4d4","stroke-width":2.5}));
 for(const [i,t] of [0,.5,1].entries())svg.append(make("text",{x:42+t*300,y:145,"text-anchor":i===0?"start":i===2?"end":"middle",fill:"#aebdc8","font-size":10},Math.round(ctx.km*t)+" km"));
 box.append(svg,el("p","Montées : "+Math.round(ctx.env.relief.up)+" m · descentes : "+Math.round(ctx.env.relief.down)+" m. Altitude du terrain, échantillonnage approximatif de l’itinéraire initial · "+(ctx.env.relief.source||"Open-Meteo")+".","fine"));
}
async function compareSpeeds(){
 if(busy||!activePlan?.calculated)return;
 const origin=activePlan,out=$("speed-comparison"),status=$("speed-status");out.replaceChildren();
 if(!origin.env?.speedSource||!origin.env?.speedBins?.some(b=>b.some(r=>r.v>110))){status.textContent="Aucune section rapide suffisamment exploitable ou ancien trajet sauvegardé. Recalculez un nouvel itinéraire pour comparer.";return}
 setBusy(true);try{
 const results=[];
 for(const speed of [110,120,130]){status.textContent="Calcul indicatif à "+speed+" km/h…";
 try{const settings={...origin.settings,"highway-speed":String(speed)};const result=speed===origin.speed?origin:await computeLeg({...newInput(origin,origin.mode),settings,baseRoute:origin.baseRoute,sharedChargers:origin.chargers.length?origin.chargers:undefined,sharedWeather:{env:origin.env,cons:origin.cons,weatherText:origin.weatherText}},()=>{});results.push({speed,result})}catch(e){results.push({speed,result:null})}}
 for(const {speed,result} of results){const card=el("div","","compare-card");card.append(el("h3",speed+" km/h"));if(result?.calculated){const c=result.calculated;card.append(el("p",fmtTime(c.elapsed)+" · "+c.steps.length+" arrêt(s)"),el("p",priceTotal(c.steps,result.prices,result.price).toFixed(2)+" € · arrivée "+displaySOC(c.arrival)+" %"),el("small",(c.energy/c.km*100).toFixed(1)+" kWh/100 km"));const button=el("button","Choisir cette vitesse","subtle-btn extra-action");button.type="button";button.addEventListener("click",()=>{if(!busy){applySettings(result.settings);savePreferences();renderPlan(result,false)}});card.append(button)}else card.append(el("p","Aucun plan validé.","fine"));out.append(card)}
 const signatures=results.filter(x=>x.result?.calculated).map(x=>{const c=x.result.calculated;return [fmtTime(c.elapsed),c.steps.length,priceTotal(c.steps,x.result.prices,x.result.price).toFixed(2),(c.energy/c.km*100).toFixed(1)].join("|")});
 status.textContent=Math.round(origin.env.speedEligible)+" km exploitables · "+origin.env.speedSource+". "+(signatures.length===3&&new Set(signatures).size===1?"Différence trop faible pour être visible à la précision affichée. ":"")+"Simulation indicative, sans trafic réel ni connaissance des limitations exactes. Respectez les limitations affichées et adaptez votre vitesse aux conditions.";
 }finally{setBusy(false)}
}
async function nearbySearch(){
 if(busy||!activePlan)return;
 const out=$("nearby-results"),raw=$("actual-battery").value.trim(),battery=Number(raw),ctx=activePlan;
 out.replaceChildren();if(!raw||!Number.isFinite(battery)||battery<0||battery>100){out.append(el("p","Saisissez la batterie réelle entre 0 et 100 %.","fine"));return}
 const reserve=ctx.reserve,cons=Math.max(ctx.cons,...(ctx.profile?.model?.parts||[]).map(p=>p.cons))*1.10,range=(battery-reserve)*77/cons;
 if(range<=0){out.append(el("p","Batterie à la réserve ou en dessous : aucune borne avec la marge souhaitée ne peut être confirmée. Ne poursuivez pas uniquement sur cette estimation.","fine"));return}
 setBusy(true);out.append(el("p","Localisation et recherche CCS à proximité…","fine"));
 try{const pos=await new Promise((resolve,reject)=>navigator.geolocation?navigator.geolocation.getCurrentPosition(p=>resolve([p.coords.latitude,p.coords.longitude]),()=>reject(Error("Position refusée.")),{enableHighAccuracy:true,timeout:12000}):reject(Error("Position indisponible.")));
 const radius=Math.min(25000,Math.max(500,range*1000));const query='[out:json][timeout:20];nwr["amenity"="charging_station"](around:'+Math.round(radius)+','+pos.join(',')+');out center tags;';
 const data=await json("https://overpass-api.de/api/interpreter",{method:"POST",body:new URLSearchParams({data:query})});
 const candidates=dedupeStations((data.elements||[]).map(e=>{const lat=e.lat??e.center?.lat,lon=e.lon??e.center?.lon;if(!Number.isFinite(lat)||!Number.isFinite(lon))return null;const km=haversine(pos,[lat,lon]);return {lat,lon,tags:e.tags||{},km,distance:km}}).filter(c=>c&&ccs(c.tags)&&!["private","no","customers","permit"].includes(c.tags.access)&&c.km<=range)).sort((a,b)=>a.km-b.km).slice(0,6);
 const found=[];for(const c of candidates){try{await new Promise(r=>setTimeout(r,1100));const route=await getRoute([pos,[c.lat,c.lon]]);const km=route.distance/1000,arrival=battery-pct(km,cons);if(Number.isFinite(km)&&km>=0&&arrival>=reserve)found.push({c,km,arrival,minutes:route.duration/60})}catch(e){}}
 out.replaceChildren();if(!found.length){out.append(el("p","Aucune borne vérifiée parmi les six candidates les plus proches (rayon maximal 25 km). Vérifiez avec le réseau ou contactez l’assistance si nécessaire.","fine"));return}
 for(const {c,km,arrival,minutes} of found.sort((a,b)=>a.km-b.km).slice(0,3)){const card=el("div","","charger");card.append(el("strong",name(c)),el("p",fmtKm(km)+" par la route · "+Math.round(minutes)+" min · arrivée estimée "+displaySOC(arrival)+" %"),el("small","CCS indiqué · disponibilité et accès non vérifiés. Consommation prudente : "+cons.toFixed(1)+" kWh/100 km."+(networkAllowed(c,networkOptions(ctx.settings,ctx.favorites))?"":" Réseau hors préférences : secours uniquement.")));displayCapacity(card,c);navButtons(card,c.lat,c.lon,"Vers cette borne");card.append(stationFavoriteButton(c));stationInfo(card,c);out.append(card)}
 }catch(e){out.replaceChildren(el("p","Recherche indisponible : "+e.message,"fine"))}finally{setBusy(false)}
}
function newInput(ctx,mode){const settings={...ctx.settings,"trip-mode":mode};return {...ctx,mode,requestedReserve:ctx.requestedReserve??Number(settings.reserve),baseCons:ctx.baseCons??Number(settings.consumption),preferredPower:ctx.preferredPower??Number(settings["preferred-power"]),favorites:ctx.favorites??NETWORKS.filter(n=>settings["favorite-"+n]),weatherEnabled:ctx.weatherEnabled??!!settings["weather-auto"],windEnabled:ctx.windEnabled??!!settings["wind-auto"],reliefEnabled:ctx.reliefEnabled??!!settings["relief-auto"],publicRates:ctx.publicRates??!!settings["public-rates"],settings}}
async function compareModes(){
 if(busy||!activePlan?.calculated)return;
 const origin=activePlan,box=$("mode-comparison");setBusy(true);box.replaceChildren(el("p","Calcul des trois modes…","fine"));let results=[];
 try{
 for(const mode of Object.keys(MODES)){
  if(mode===origin.mode){results.push(origin);continue}
  try{const input=newInput(origin,mode);const ctx=await computeLeg({...input,baseRoute:origin.baseRoute,sharedChargers:origin.chargers.length?origin.chargers:undefined,sharedWeather:{cons:origin.cons,weatherText:origin.weatherText,env:origin.env}},msg=>{$("comparison-status").textContent=MODES[mode]+" · "+msg});results.push(ctx)}catch(e){results.push({mode,calculated:null,warning:"Service indisponible."})}
 }
 const render=()=>{box.replaceChildren();for(const result of results){const card=el("div","","compare-card");card.append(el("h3",MODES[result.mode]+(result===activePlan?" · sélectionné":"")));
 if(result.calculated){const calc=result.calculated;card.append(el("p",fmtTime(calc.elapsed)+" · "+calc.steps.length+" arrêt(s)"),el("p",priceTotal(calc.steps,result.prices,result.price).toFixed(2)+" € · arrivée "+displaySOC(calc.arrival)+" %"),el("small","Réserve "+result.reserve+" %"));const btn=el("button","Choisir ce trajet","subtle-btn extra-action");btn.type="button";btn.disabled=result===activePlan;btn.addEventListener("click",()=>{if(busy)return;applySettings(result.settings);savePreferences();renderPlan(result,false,{keepComparison:true});render()});card.append(btn)}else card.append(el("p",result.warning||"Aucun trajet validé.","fine"));box.append(card)}};
 render();$("comparison-status").textContent="Comparaison des candidats disponibles, prix et temps indicatifs.";
 }finally{setBusy(false)}
}
function addBackups(card,index,ctx,candidates){
 const detail=el("details","","replace-details"),summary=el("summary","Bornes de secours"),hint=el("p","Vérification depuis le départ prévu, pas depuis votre position actuelle. Recalculez à l’arrêt si vous êtes déjà en route.","fine"),btn=el("button","Chercher des alternatives vérifiées","subtle-btn extra-action"),out=el("div","","backup-list");btn.type="button";
 btn.addEventListener("click",async()=>{if(busy||activePlan!==ctx)return;setBusy(true);out.replaceChildren(el("p","Vérification des accès et de la réserve…","fine"));let found=0;try{for(const c of candidates.slice(0,5)){if(found>=2)break;try{await new Promise(r=>setTimeout(r,1100));const plan=await verifiedReplacement(ctx,index,c);if(!plan)continue;if(!found)out.replaceChildren();found++;const step=plan.calculated.steps[index],item=el("div","","charger");item.append(el("strong",name(c)),el("p",fmtKm(step.km)+" du départ · arrivée "+Math.floor(step.arrival)+" % · "+Math.round(step.minutes)+" min"),el("small","Trajet prévu vérifié · disponibilité inconnue"));const choose=el("button","Utiliser cette borne","subtle-btn extra-action");choose.type="button";choose.addEventListener("click",()=>{if(!busy&&activePlan===ctx)renderPlan(plan,false)});item.append(el("small",address(c)+" · "+(power(c.tags)?power(c.tags)+" kW":"puissance inconnue")),el("p","Impact total : "+(plan.calculated.elapsed>=ctx.calculated.elapsed?"+":"−")+Math.round(Math.abs(plan.calculated.elapsed-ctx.calculated.elapsed))+" min · "+(priceTotal(plan.calculated.steps,plan.prices,plan.price)-priceTotal(ctx.calculated.steps,ctx.prices,ctx.price)).toFixed(2)+" €"),choose);out.append(item)}catch(e){}}
 if(!found)out.replaceChildren(el("p","Aucune alternative validée parmi les 5 premières. Vérifiez manuellement ou recalculez depuis votre position.","fine"))}finally{setBusy(false)}});
 detail.append(summary,hint,btn,out);card.append(detail)
}
if(typeof document!=="undefined"){
 renderStationFavorites();
 $("log-add").addEventListener("click",addChargeLog);renderLog();$("destination-search").addEventListener("click",destinationSearch);
 $("live-all").addEventListener("click",checkAllStops);$("toll-price").addEventListener("input",tollTotal);$("learning-save").addEventListener("click",recordConsumption);$("learning-clear").addEventListener("click",()=>{if(writeLocal(LEARN_KEY,[])){$("learning-feedback").textContent="Historique de consommation effacé.";showLearning()}});showLearning();
 $("compare-modes").addEventListener("click",compareModes);$("compare-speeds").addEventListener("click",compareSpeeds);$("nearby-search").addEventListener("click",nearbySearch);$("voyage-toggle").addEventListener("click",()=>{if(busy||!activePlan?.calculated)return;voyageOn=!voyageOn;if(voyageOn){$("voyage-panel").classList.remove("hidden");$("details-results").classList.add("hidden")}else{$("voyage-panel").classList.add("hidden");$("details-results").classList.remove("hidden")}renderVoyage()});
 $("public-presets").addEventListener("click",()=>{const fast=$("price-Fastned"),ion=$("price-Ionity");if(!fast.value.trim())fast.value="0.61";if(!ion.value.trim())ion.value="0.55";savePreferences();$("preset-status").textContent="Repères Fastned et Ionity ajoutés aux champs vides. Vérifiez le prix avant chaque recharge."});
 applySettings(readLocal(SETTINGS_KEY,{}));showLearning();renderHistory();refreshSaved();$("save-plan").addEventListener("click",savePlan);$("restore-plan").addEventListener("click",restorePlan);$("delete-plan").addEventListener("click",()=>{writeLocal(SAVED_KEY,null);refreshSaved()});
 for(const id of PREFERENCE_IDS){const input=$(id);if(input)input.addEventListener("change",savePreferences)}
 $("clear-history").addEventListener("click",()=>{writeLocal(HISTORY_KEY,[]);renderHistory()});
 $("replan").addEventListener("click",()=>{if(!activePlan||busy)return;const raw=$("actual-battery").value.trim(),value=Number(raw);if(!raw||!Number.isFinite(value)||value<5||value>100||value<activePlan.reserve){$("replan-status").textContent="Saisissez la batterie réelle (5–100 %, supérieure ou égale à la réserve effective de "+activePlan.reserve+" %).";return}applySettings(activePlan.settings||{});$("departure-at").value="";$("start").value="Ma position";$("destination").value=activePlan.destination;$("battery").value=String(value);savePreferences();$("status").textContent="Recalcul depuis votre position actuelle…";plan()});
 $("plan").addEventListener("click",plan);$("locate").addEventListener("click",()=>{$("start").value="Ma position";savePreferences();$("status").textContent="Votre position sera utilisée au calcul."});
 if("serviceWorker" in navigator&&location.protocol.startsWith("http"))window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}))
}
if(typeof module!=="undefined")module.exports={pct,haversine,pathMetrics,nearest,ccs,power,shortlist,candidatePaths,selectStops,planWithRetries,simulate,stationKey,edgeKey,googleURL,appleURL,network,tariff,priceTotal,chargeMinutes,weatherFactor,weatherConsumption,effectiveReserve,planScore,googleTripURL,batterySeries,simpleRate,stationRate,tariffInfo,sameSite,dedupeStations,evseIds,liveStatus,windExtra,reliefExtra,bearing,samplePath,buildModel,speedBins,motorwayBins,speedProfile,legEstimate,displaySOC,requiredReserve,networkAllowed,networkOptions,favoritePenalty,matchingStaticIds,staticCoordinates,learningFactor,pointInArea,serviceInfo,serviceScore,noExtraForServices,preferServices,availabilitySummary,stationCapacity,stationFavKey};