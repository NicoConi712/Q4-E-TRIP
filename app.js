const $=id=>document.getElementById(id);
const BATTERY_KWH=77;
const pct=(km,cons)=>km*cons/BATTERY_KWH;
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
function stationInfo(parent,c){const detail=el("details","","replace-details");detail.append(el("summary","Tarif et disponibilité"));parent.append(detail);parent=detail;parent.append(el("small",address(c)+" · "+(power(c.tags)?power(c.tags)+" kW CCS annoncés":"Puissance CCS inconnue")));const link=OPERATOR_LINKS[network(c)];if(link)parent.append(navLink("Infos et tarifs du réseau",link,true));const ids=evseIds(c);const b=el("button","Vérifier la disponibilité publiée","subtle-btn"),status=el("p","","fine");b.type="button";b.addEventListener("click",async()=>{if(!ids.length){status.textContent="Aucun identifiant de point de recharge compatible dans OpenStreetMap. Consultez l’application du réseau.";return}b.disabled=true;status.textContent="Interrogation de QualiCharge…";try{const results=[];for(const id of ids){const data=await json(LIVE_RESOURCE+"?"+new URLSearchParams({"id_pdc_itinerance__exact":id,page_size:"10"}));if(!Array.isArray(data.data))continue;const row=data.data.filter(x=>String(x.id_pdc_itinerance).toUpperCase().replace(/[* -]/g,"")===id).sort((a,b)=>Date.parse(b.horodatage)-Date.parse(a.horodatage))[0];if(row){const timestamp=Date.parse(row.horodatage);results.push(id+" : "+liveStatus(row)+(Number.isFinite(timestamp)?" · "+clock(timestamp):""))}}
 status.textContent=results.length?"QualiCharge · "+results.join(" / ")+" · état observé, pas une prévision à l’arrivée.":"Aucune donnée correspondante. Disponibilité inconnue."; }catch(e){status.textContent="Service public indisponible. Disponibilité inconnue ; consultez le réseau."}finally{b.disabled=false}});parent.append(b,status)}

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
function windExtra(base,speed,segments){const head=segments.map(s=>Math.max(0,s.speed*Math.cos(rad(s.dir-s.bearing))));const extra=head.reduce((sum,h)=>sum+.45*base*((1+h/speed)**2-1),0)/head.length;return {extra:Math.min(base*.25,extra),head:head.reduce((a,b)=>a+b,0)/head.length}}
function reliefExtra(base,km,heights){let up=0,down=0;for(let i=1;i<heights.length;i++){const d=heights[i]-heights[i-1];if(d>0)up+=d;else down-=d}const kwh=2100*9.81/3600000*(up/.9-down*.6);return {up,down,extra:Math.min(base*.25,Math.max(0,kwh/Math.max(1,km)*100))}}
async function routeWind(route,departure,base){const points=samplePath(route,6),centers=points.slice(1).map((b,i)=>[(b[0]+points[i][0])/2,(b[1]+points[i][1])/2]);const q=new URLSearchParams({latitude:centers.map(p=>p[0].toFixed(2)).join(","),longitude:centers.map(p=>p[1].toFixed(2)).join(","),hourly:"wind_speed_10m,wind_direction_10m",wind_speed_unit:"kmh",timeformat:"unixtime",timezone:"GMT",forecast_days:"8"});const data=await json("https://api.open-meteo.com/v1/forecast?"+q);if(!Array.isArray(data)||data.length!==5)throw Error("Vent incomplet");const segments=data.map((v,i)=>{const h=v.hourly,t=h?.time,target=departure/1000+(route.duration+1800)*(i+.5)/5;if(!Array.isArray(t)||!t.length||target<t[0]-3600||target>t.at(-1)+3600)throw Error("Prévision indisponible");const j=t.reduce((best,n,j)=>Math.abs(n-target)<Math.abs(t[best]-target)?j:best,0),speed=h.wind_speed_10m?.[j],dir=h.wind_direction_10m?.[j];if(!Number.isFinite(speed)||speed<0||!Number.isFinite(dir))throw Error("Vent incomplet");return {speed,dir,bearing:bearing(points[i],points[i+1])}});const speed=Math.max(50,Math.min(115,route.distance/1000/(route.duration/3600||1)));return windExtra(base,speed,segments)}
async function routeRelief(route,base){const km=route.distance/1000,pts=samplePath(route,Math.min(96,Math.max(3,Math.ceil(km/4)+1))),q=new URLSearchParams({latitude:pts.map(p=>p[0].toFixed(5)).join(","),longitude:pts.map(p=>p[1].toFixed(5)).join(",")});const data=await json("https://elevation-api.open-meteo.com/v1/elevation?"+q);if(!Array.isArray(data.elevation)||data.elevation.length!==pts.length||!data.elevation.every(Number.isFinite))throw Error("Altitude incomplète");return reliefExtra(base,km,data.elevation)}
function googleURL(lat,lon){return "https://www.google.com/maps/dir/?"+new URLSearchParams({api:"1",destination:lat+","+lon,travelmode:"driving",dir_action:"navigate"}).toString()}
const MODES={fast:"Rapide",eco:"Économique",comfort:"Confort"};
function effectiveReserve(reserve,mode){return reserve+(mode==="comfort"?10:0)}
function favoritePenalty(c,opts){return opts.favorites?.length&&!opts.favorites.includes(network(c))?4:0}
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
 for(const c of chargers.filter(c=>eligible(c,km))){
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
 const nodes=[START,...chargers.filter(c=>eligible(c,km)).sort((a,b)=>a.km-b.km),{key:END_KEY,km,distance:0}];
 const labels=nodes.map(()=>[]);labels[0]=[{stops:[],legs:[],distance:0,score:0}];
 for(let j=1;j<nodes.length;j++){
  const final=j===nodes.length-1,choices=[];
  for(let i=0;i<j;i++){
   if(!labels[i].length)continue;
   const a=nodes[i],b=nodes[j],edge=getEdge(a,b,known,roadMatrix,baseSpeed);
   if(!edge||!Number.isFinite(edge.km)||edge.km<0||!Number.isFinite(edge.minutes)||edge.minutes<0)continue;
   const available=(i===0?battery:80)-reserve;
   const actual=roadMatrix||known.has(edgeKey(a,b));
   const safety=actual?0:Math.min(margin,Math.max(0,available/4));
   if(pct(edge.km,cons)>available-safety+1e-8)continue;
   const charging=i===0?0:5+edge.km*cons/100/averagePower(a,profile)*60;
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
      distance,score:prev.score+(opts.mode==="eco"?(i===0?0:edge.km*cons/100*tariff(a,opts.prices,opts.price??.6))+(.005*(edge.minutes+charging+penalty+detour*1.1))+(i===0?0:favoritePenalty(a,opts)*.1):edge.minutes+charging+penalty+detour*1.1)});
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
 const known=new Map(),seen=new Set();let margin=roadMatrix?0:5,attempts=0,best=null,validCount=0;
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
   if(!best||score<best.score)best={route,stops,calculated,detour,score,attempts,usedMatrix:!!roadMatrix};
   validCount++;
   if(validCount>=3)break;
  }
 }
 return best;
}
function simulate(legs,stops,battery,reserve,cons,profile={}){let soc=battery,elapsed=0,km=0,charge=0;const steps=[];if(legs.length!==stops.length+1)return null;
 for(let i=0;i<legs.length;i++){const leg=legs[i];km+=leg.distance/1000;elapsed+=leg.duration/60;soc-=pct(leg.distance/1000,cons);if(soc<reserve-1e-6)return null;if(i<stops.length){const target=reserve+pct(legs[i+1].distance/1000,cons);if(target>80+1e-6)return null;const departure=Math.max(soc,Math.min(80,Math.ceil(target+3)));const kwh=(departure-soc)*BATTERY_KWH/100;const minutes=chargeMinutes(stops[i],soc,departure,profile);steps.push({station:stops[i],km,elapsed,arrival:soc,departure,kwh,minutes});soc=departure;elapsed+=minutes;charge+=minutes}}
 return {steps,arrival:soc,charge,elapsed,km}}
async function json(url,options={}){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),35000);try{const r=await fetch(url,{...options,signal:controller.signal});if(!r.ok)throw Error("Service indisponible ("+r.status+")");return await r.json()}finally{clearTimeout(timer)}}
async function geocode(q){const coords=q.trim().match(/^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/);if(coords&&Math.abs(Number(coords[1]))<=90&&Math.abs(Number(coords[2]))<=180)return [Number(coords[1]),Number(coords[2])];const d=await json("https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q="+encodeURIComponent(q),{headers:{"Accept-Language":"fr"}});if(!d.length)throw Error("Lieu introuvable : "+q);return [Number(d[0].lat),Number(d[0].lon)]}
async function getRoute(points){const d=await json("https://router.project-osrm.org/route/v1/driving/"+points.map(p=>p[1]+","+p[0]).join(";")+"?overview=full&geometries=geojson&steps=false");if(d.code!=="Ok"||!d.routes?.length)throw Error("Aucun itinéraire trouvé");return d.routes[0]}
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
function drawMap(route,chargers,stops,start,end){if(typeof L==="undefined"){$("map").textContent="Carte indisponible";return}if(!map){map=L.map("map").setView([46.8,2.5],6);L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:"© OpenStreetMap"}).addTo(map);markers=L.layerGroup().addTo(map)}if(routeLayer)map.removeLayer(routeLayer);markers.clearLayers();routeLayer=L.geoJSON(route.geometry,{style:{color:"#16a477",weight:5}}).addTo(map);L.marker(start).addTo(markers).bindPopup("Départ");L.marker(end).addTo(markers).bindPopup("Destination");const keys=new Set(stops.map(stationKey));const others=chargers.filter(c=>ccs(c.tags)&&!keys.has(stationKey(c)));const stride=Math.max(1,Math.ceil(others.length/35));const visible=[...others.filter((_,i)=>i%stride===0),...stops];for(const c of visible){const selected=keys.has(stationKey(c)),el=document.createElement("span");el.textContent=name(c)+(selected?" — arrêt prévu":"");L.circleMarker([c.lat,c.lon],{radius:selected?12:4,fillColor:selected?"#55d6a2":"#efa638",color:selected?"#fff":"#b77b33",weight:selected?3:1,fillOpacity:selected?1:.65}).addTo(markers).bindPopup(el)}map.invalidateSize();map.fitBounds(routeLayer.getBounds(),{padding:[20,20]})}
function el(tag,text,cls){const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e}
function navLink(label,url,secondary=false){const a=el("a",label,"navlink"+(secondary?" secondary":""));a.href=url;a.target="_blank";a.rel="noopener noreferrer";return a}
function navButtons(parent,lat,lon,label){parent.append(navLink("Google Maps · "+label,googleURL(lat,lon)),navLink("Apple Plans",appleURL(lat,lon),true))}
function renderChargers(chargers){const list=$("charger-list");list.replaceChildren();if(!chargers.length){list.append(el("p","Aucune borne recensée dans ce corridor.","fine"));return}const compatible=chargers.filter(c=>ccs(c.tags));const sorted=(compatible.length?compatible:chargers).slice().sort((a,b)=>a.km-b.km);const stride=Math.max(1,Math.ceil(sorted.length/30));for(const c of sorted.filter((_,i)=>i%stride===0||i===sorted.length-1)){const card=el("div","","charger");card.append(el("strong",name(c)),el("small",fmtKm(c.km)+" après le départ · "+(ccs(c.tags)?"CCS indiqué":"CCS non confirmé")+" · "+(power(c.tags)?power(c.tags)+" kW":"Puissance CCS non renseignée")));navButtons(card,c.lat,c.lon,"Vers cette borne");list.append(card)}}
const PREFERENCE_IDS=["start","destination","battery","reserve","consumption","price","max-detour","preferred-power","peak","charge-condition","weather-auto","wind-auto","relief-auto","public-rates","trip-mode","departure-at",...NETWORKS.map(n=>"favorite-"+n),...NETWORKS.map(n=>"price-"+n)];
const SETTINGS_KEY="q4-e-trip-settings-3",HISTORY_KEY="q4-e-trip-history-3";
function readLocal(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback}catch(e){return fallback}}
function writeLocal(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true}catch(e){return false}}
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

function setBusy(value){busy=value;$("voyage-toggle").disabled=value||!activePlan?.calculated;$("compare-modes").disabled=value||!activePlan?.calculated;for(const b of document.querySelectorAll(".extra-action"))b.disabled=value;$("plan").disabled=value;$("replan").disabled=value;for(const b of document.querySelectorAll(".replace-station"))b.disabled=value; $("save-plan").disabled=value||!activePlan?.calculated;refreshSaved()}
function renderPlan(ctx,scroll=true,{keepComparison=false}={}){
 const previous=activePlan;activePlan=ctx;if(!keepComparison){$("mode-comparison").replaceChildren();$("comparison-status").textContent="";}if(previous!==ctx)resetVoyage();
 const {route,km,chargers,stops,calculated,warning,optimization,start,dest,reserve,cons,price,prices,profile,weatherText}=ctx;
 $("plan-assumptions").textContent="Mode "+MODES[ctx.mode]+" · départ "+ctx.battery+" % · réserve "+reserve+" % · "+clock(ctx.departure)+" (heure de votre appareil)"+(ctx.restored?" · Trajet sauvegardé : recalculez avant de partir.":"");
 $("eta").textContent=calculated?clock(ctx.departure,calculated.elapsed):"—";
 $("save-feedback").textContent="";$("stops").replaceChildren();$("nav").replaceChildren();$("charger-list").replaceChildren();
 $("distance").textContent=fmtKm(route.distance/1000);$("duration").textContent=fmtTime(calculated?calculated.elapsed:route.duration/60);$("arrival").textContent=calculated?(Math.floor(calculated.arrival*10)/10).toFixed(1)+" %":"—";$("energy").textContent=(route.distance/1000*cons/100).toFixed(1)+" kWh";$("range").textContent=fmtKm(7700/cons);$("reserve-gap").textContent=calculated?((calculated.arrival-reserve)*.77).toFixed(1)+" kWh":"—";
 const totalKwh=calculated?calculated.steps.reduce((sum,s)=>sum+s.kwh,0):null;const totalCost=calculated?priceTotal(calculated.steps,prices,price):null;const detour=calculated?Math.max(0,route.distance/1000-km):null;
 $("detour-result").textContent=detour===null?"—":"+"+detour.toFixed(1)+" km";$("charge-cost").textContent=totalCost===null?"—":totalCost.toFixed(2)+" €";$("charge-energy").textContent=totalKwh===null?"—":totalKwh.toFixed(1)+" kWh";$("drive-time").textContent=fmtTime(route.duration/60);
 $("used-consumption").textContent=cons.toFixed(1)+" kWh/100 km";$("weather-result").textContent=weatherText;
 const advice=$("advice");advice.className="advice"+(calculated?"":" warn");advice.textContent=calculated?(stops.length?stops.length+" recharge(s) · "+fmtTime(calculated.charge)+" de recharge estimée, incluses dans la durée totale. Objectif de réserve respecté selon votre consommation. "+optimization+" Détour total : "+detour.toFixed(1)+" km. Coût indicatif : "+totalCost.toFixed(2)+" €. Vérifiez le sens de circulation et les accès.":"Trajet réalisable sans recharge selon les hypothèses saisies."):(warning||"Aucun plan validé. Ne partez pas sans vérifier les recharges.");
 if(calculated){for(const [i,s] of calculated.steps.entries()){const c=s.station,card=el("article","","stop");const rate=tariff(c,prices,price);card.append(el("h3","Arrêt "+(i+1)+" · "+name(c)),el("p","À "+fmtKm(s.km)+" du départ · après "+fmtTime(s.elapsed)),el("p","Arrivée estimée : "+clock(ctx.departure,s.elapsed)+" · reprise "+clock(ctx.departure,s.elapsed+s.minutes)),el("p","Batterie : "+Math.floor(s.arrival)+" % → "+Math.ceil(s.departure)+" % · "+s.kwh.toFixed(1)+" kWh"),el("p","Recharge : environ "+Math.round(s.minutes)+" min · "+(power(c.tags)?power(c.tags)+" kW borne":"Puissance inconnue, hypothèse 50 kW")+" · véhicule limité à "+profile.peak+" kW"),el("p","Coût indicatif : "+(s.kwh*rate).toFixed(2)+" € à "+rate.toFixed(2)+" €/kWh ("+network(c)+" · "+tariffInfo(c,prices,price).source+")"),el("small","CCS indiqué dans OpenStreetMap ; vérifiez disponibilité, sens de circulation et tarifs."));navButtons(card,c.lat,c.lon,"Arrêt "+(i+1));addReplacement(card,i,ctx);stationInfo(card,c);$("stops").append(card)}navButtons($("nav"),dest[0],dest[1],"Destination finale");const full=googleTripURL(ctx);if(full)$("nav").append(navLink("Google Maps · Trajet avec les arrêts",full),el("p","Vérifiez que Google Maps conserve toutes les étapes. Sinon, lancez la navigation arrêt par arrêt.","fine"));else $("nav").append(el("p","Plus de 3 arrêts : utilisez les boutons de navigation étape par étape.","fine"))}
 $("results").classList.remove("hidden");drawMap(route,chargers,stops,start,dest);if(calculated&&!stops.length)$("charger-list").append(el("p","Aucune recherche de borne nécessaire pour ce trajet.","fine"));else renderChargers(chargers);
 if(scroll)$("results").scrollIntoView({behavior:"smooth",block:"start"});activePlan=ctx;$("save-plan").disabled=busy||!calculated;$("compare-modes").disabled=busy||!calculated;renderBattery(ctx);renderVoyage();
}
function alternatives(ctx,index){const original=ctx.stops[index],left=index?ctx.stops[index-1].km:0,right=index+1<ctx.stops.length?ctx.stops[index+1].km:ctx.km;return dedupeStations(ctx.chargers).filter(c=>eligible(c,ctx.km)&&c.km>left&&c.km<right&&!ctx.stops.some(s=>sameSite(s,c))&&Math.abs(c.km-original.km)<=100).sort((a,b)=>Math.abs(a.km-original.km)-Math.abs(b.km-original.km)).slice(0,35)}
async function verifiedReplacement(ctx,index,c){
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
 const reserve=effectiveReserve(requestedReserve,mode),opts={mode,favorites,prices,price,preferredPower};let cons=baseCons;
 let route=baseRoute||await getRoute([start,dest]),baseRouteForTrip=route,km=route.distance/1000,chargers=sharedChargers||[],stops=[],calculated=null,warning="",optimization="",weatherText="Ajustement météo désactivé.";
 if(weatherEnabled&&!sharedWeather){status("Météo prévisionnelle du trajet…");try{const temps=await routeWeather(route,departure);cons=weatherConsumption(baseCons,temps);weatherText="Open-Meteo : "+temps.map(t=>t.toFixed(0)+" °C").join(" / ")+" · consommation de référence "+baseCons.toFixed(1)+" → "+cons.toFixed(1)+" kWh/100 km (estimation)."}catch(e){weatherText="Météo indisponible, consommation saisie conservée.";}}
 if(sharedWeather){cons=sharedWeather.cons;weatherText=sharedWeather.weatherText}
 else{
 if(windEnabled){status("Estimation du vent…");try{const w=await routeWind(route,departure,baseCons);cons+=w.extra;weatherText+=" Vent de face moyen échantillonné "+w.head.toFixed(0)+" km/h · +"+w.extra.toFixed(1)+" kWh/100 km."}catch(e){weatherText+=" Vent indisponible, sans correction."}}
 if(reliefEnabled){status("Estimation du dénivelé…");try{const h=await routeRelief(route,baseCons);cons+=h.extra;weatherText+=" Relief échantillonné : +"+Math.round(h.up)+" m / −"+Math.round(h.down)+" m · +"+h.extra.toFixed(1)+" kWh/100 km (Open-Meteo / Copernicus DEM)."}catch(e){weatherText+=" Altitude indisponible, sans correction."}}
 }
 if(battery<reserve){warning="Batterie de départ inférieure à la réserve de "+reserve+" %.";}else if(battery-pct(km,cons)>=reserve){calculated=simulate(route.legs,[],battery,reserve,cons,profile)}else{status("Recherche des bornes CCS et des arrêts…");try{if(!sharedChargers)chargers=await findChargers(route);chargers=dedupeStations(chargers).map(c=>({...c,allowPublicRate:!!publicRates}));let roadMatrix=null;
 status("Comparaison des accès routiers aux bornes CCS…");
 try{await new Promise(r=>setTimeout(r,1100));roadMatrix=await getRoadMatrix(chargers,km,start,dest,preferredPower,opts)}catch(e){status("Matrice indisponible : vérification des itinéraires candidats…")}
 const verified=await planWithRetries(chargers,km,battery,reserve,cons,candidates=>getRoute([start,...candidates.map(c=>[c.lat,c.lon]),dest]),status,undefined,{...opts,roadMatrix,maxDetour,preferredPower,baseSpeed:Math.max(30,km/(route.duration/3600||1)),profile});
 if(verified){route=verified.route;stops=verified.stops;calculated=verified.calculated;optimization=verified.usedMatrix?"Accès routiers comparés.":"Accès vérifiés sur les itinéraires candidats (comparaison limitée)."}
 else warning="Aucun plan compatible validé avec un détour maximal de "+maxDetour+" km et la réserve de "+reserve+" %. Essayez un détour maximal plus élevé ou vérifiez manuellement les bornes CCS. Ne réduisez pas la réserve pour forcer le calcul."}catch(e){warning="Recherche de bornes ou vérification routière indisponible. Aucun plan de recharge validé."}}
 return {route,baseRoute:baseRouteForTrip,km,chargers,stops,calculated,warning,optimization,start,dest,reserve,cons,price,prices,profile,weatherText,battery,maxDetour,destination,mode,departure,settings,requestedReserve,baseCons,weatherEnabled,windEnabled,reliefEnabled,publicRates,preferredPower,favorites};

}
async function plan(){if(busy)return;const destination=$("destination").value.trim(),startText=$("start").value.trim(),battery=Number($("battery").value),requestedReserve=Number($("reserve").value),mode=Object.hasOwn(MODES,$("trip-mode").value)?$("trip-mode").value:"fast",reserve=effectiveReserve(requestedReserve,mode),baseCons=Number($("consumption").value),price=Number($("price").value),maxDetour=Number($("max-detour").value),preferredPower=Number($("preferred-power").value);let cons=baseCons;const profile={peak:Number($("peak").value),condition:Number($("charge-condition").value)};const dateInput=$("departure-at").value,departure=dateInput?new Date(dateInput).getTime():Date.now(),favorites=NETWORKS.filter(n=>$("favorite-"+n).checked),weatherEnabled=$("weather-auto").checked,windEnabled=$("wind-auto").checked,reliefEnabled=$("relief-auto").checked,publicRates=$("public-rates").checked,settings=gatherSettings();let prices;const status=s=>$("status").textContent=s;try{prices=getPrices()}catch(e){status(e.message);return}if(!Number.isFinite(profile.peak)||profile.peak<50||profile.peak>160||![1,.75,.6].includes(profile.condition)||!destination||!Number.isFinite(price)||price<0||price>3||!Number.isFinite(maxDetour)||maxDetour<0||maxDetour>100||!Number.isFinite(preferredPower)||preferredPower<50||preferredPower>350||!Number.isFinite(cons)||cons<10||cons>60||!Number.isFinite(battery)||!Number.isFinite(reserve)||battery<5||battery>100||requestedReserve<5||requestedReserve>40||battery<reserve){status("Vérifiez les réglages (prix, détour, puissance, consommation et batterie).");return}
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
 const step=ctx.calculated.steps[voyageIndex], card=el("div","","voyage-card");
 if(step){card.append(el("small","ARRÊT "+(voyageIndex+1)+" / "+ctx.stops.length),el("h3",name(step.station)),el("p","À "+fmtKm(step.km)+" du départ · "+clock(ctx.departure,step.elapsed)),el("p","Batterie prévue : "+Math.floor(step.arrival)+" % → "+Math.ceil(step.departure)+" %"),el("p","Recharge : "+Math.round(step.minutes)+" min · "+step.kwh.toFixed(1)+" kWh"));navButtons(card,step.station.lat,step.station.lon,"Prochain arrêt");
 const next=el("button","Recharge terminée → étape suivante","subtle-btn");next.type="button";next.addEventListener("click",()=>{voyageIndex++;renderVoyage()});card.append(next);stationInfo(card,step.station);
 }else{card.append(el("small","DESTINATION"),el("h3",ctx.destination),el("p","Arrivée estimée : "+clock(ctx.departure,ctx.calculated.elapsed)+" · "+ctx.calculated.arrival.toFixed(1)+" %"));navButtons(card,ctx.dest[0],ctx.dest[1],"Destination")}
 if(voyageIndex>0){const prev=el("button","Revenir à l’étape précédente","subtle-btn");prev.type="button";prev.addEventListener("click",()=>{voyageIndex--;renderVoyage()});card.append(prev)}
 box.append(card,el("p","Pour recalculer depuis votre position réelle, revenez au trajet détaillé.","fine"));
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
 const list=el("div","","battery-stops");for(const [i,t] of ctx.calculated.steps.entries())list.append(el("p","Arrêt "+(i+1)+" · "+fmtKm(t.km)+" : "+Math.floor(t.arrival)+" % → "+Math.ceil(t.departure)+" %"));list.append(el("p","Destination · "+fmtKm(ctx.calculated.km)+" : "+ctx.calculated.arrival.toFixed(1)+" %"));box.append(svg,list,el("p","Vert : batterie estimée · pointillés orange : réserve "+ctx.reserve+" % · remontées verticales : recharges.","fine"));
}
function newInput(ctx,mode){const settings={...ctx.settings,"trip-mode":mode};return {...ctx,mode,requestedReserve:ctx.requestedReserve??Number(settings.reserve),baseCons:ctx.baseCons??Number(settings.consumption),preferredPower:ctx.preferredPower??Number(settings["preferred-power"]),favorites:ctx.favorites??NETWORKS.filter(n=>settings["favorite-"+n]),weatherEnabled:ctx.weatherEnabled??!!settings["weather-auto"],windEnabled:ctx.windEnabled??!!settings["wind-auto"],reliefEnabled:ctx.reliefEnabled??!!settings["relief-auto"],publicRates:ctx.publicRates??!!settings["public-rates"],settings}}
async function compareModes(){
 if(busy||!activePlan?.calculated)return;
 const origin=activePlan,box=$("mode-comparison");setBusy(true);box.replaceChildren(el("p","Calcul des trois modes…","fine"));let results=[];
 try{
 for(const mode of Object.keys(MODES)){
  if(mode===origin.mode){results.push(origin);continue}
  try{const input=newInput(origin,mode);const ctx=await computeLeg({...input,baseRoute:origin.baseRoute,sharedChargers:origin.chargers.length?origin.chargers:undefined,sharedWeather:{cons:origin.cons,weatherText:origin.weatherText}},msg=>{$("comparison-status").textContent=MODES[mode]+" · "+msg});results.push(ctx)}catch(e){results.push({mode,calculated:null,warning:"Service indisponible."})}
 }
 const render=()=>{box.replaceChildren();for(const result of results){const card=el("div","","compare-card");card.append(el("h3",MODES[result.mode]+(result===activePlan?" · sélectionné":"")));
 if(result.calculated){const calc=result.calculated;card.append(el("p",fmtTime(calc.elapsed)+" · "+calc.steps.length+" arrêt(s)"),el("p",priceTotal(calc.steps,result.prices,result.price).toFixed(2)+" € · arrivée "+calc.arrival.toFixed(1)+" %"),el("small","Réserve "+result.reserve+" %"));const btn=el("button","Choisir ce trajet","subtle-btn extra-action");btn.type="button";btn.disabled=result===activePlan;btn.addEventListener("click",()=>{if(busy)return;applySettings(result.settings);savePreferences();renderPlan(result,false,{keepComparison:true});render()});card.append(btn)}else card.append(el("p",result.warning||"Aucun trajet validé.","fine"));box.append(card)}};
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
 $("compare-modes").addEventListener("click",compareModes);$("voyage-toggle").addEventListener("click",()=>{if(busy||!activePlan?.calculated)return;voyageOn=!voyageOn;if(voyageOn){$("voyage-panel").classList.remove("hidden");$("details-results").classList.add("hidden")}else{$("voyage-panel").classList.add("hidden");$("details-results").classList.remove("hidden")}renderVoyage()});
 $("public-presets").addEventListener("click",()=>{const fast=$("price-Fastned"),ion=$("price-Ionity");if(!fast.value.trim())fast.value="0.61";if(!ion.value.trim())ion.value="0.55";savePreferences();$("preset-status").textContent="Repères Fastned et Ionity ajoutés aux champs vides. Vérifiez le prix avant chaque recharge."});
 applySettings(readLocal(SETTINGS_KEY,{}));renderHistory();refreshSaved();$("save-plan").addEventListener("click",savePlan);$("restore-plan").addEventListener("click",restorePlan);$("delete-plan").addEventListener("click",()=>{writeLocal(SAVED_KEY,null);refreshSaved()});
 for(const id of PREFERENCE_IDS){const input=$(id);if(input)input.addEventListener("change",savePreferences)}
 $("clear-history").addEventListener("click",()=>{writeLocal(HISTORY_KEY,[]);renderHistory()});
 $("replan").addEventListener("click",()=>{if(!activePlan||busy)return;const raw=$("actual-battery").value.trim(),value=Number(raw);if(!raw||!Number.isFinite(value)||value<5||value>100||value<activePlan.reserve){$("replan-status").textContent="Saisissez la batterie réelle (5–100 %, supérieure ou égale à la réserve effective de "+activePlan.reserve+" %).";return}applySettings(activePlan.settings||{});$("departure-at").value="";$("start").value="Ma position";$("destination").value=activePlan.destination;$("battery").value=String(value);savePreferences();$("status").textContent="Recalcul depuis votre position actuelle…";plan()});
 $("plan").addEventListener("click",plan);$("locate").addEventListener("click",()=>{$("start").value="Ma position";savePreferences();$("status").textContent="Votre position sera utilisée au calcul."});
 if("serviceWorker" in navigator&&location.protocol.startsWith("http"))window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}))
}
if(typeof module!=="undefined")module.exports={pct,haversine,pathMetrics,nearest,ccs,power,shortlist,candidatePaths,selectStops,planWithRetries,simulate,stationKey,edgeKey,googleURL,appleURL,network,tariff,priceTotal,chargeMinutes,weatherFactor,weatherConsumption,effectiveReserve,planScore,googleTripURL,batterySeries,simpleRate,stationRate,tariffInfo,sameSite,dedupeStations,evseIds,liveStatus,windExtra,reliefExtra,bearing,samplePath};