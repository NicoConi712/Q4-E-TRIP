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
function name(c){return c.tags.name||c.tags.operator||"Borne CCS"}
function googleURL(lat,lon){return "https://www.google.com/maps/dir/?"+new URLSearchParams({api:"1",destination:lat+","+lon,travelmode:"driving",dir_action:"navigate"}).toString()}
function appleURL(lat,lon){return "https://maps.apple.com/?"+new URLSearchParams({daddr:lat+","+lon,dirflg:"d"}).toString()}
// Search forward through compatible stations, learning actual road distances when a candidate fails.
const START={key:"start",km:0,distance:0};
const END_KEY="end";
function stationKey(c){return c.key||c.lat+","+c.lon+","+c.km}
function edgeKey(a,b){return stationKey(a)+"|"+stationKey(b)}
function selectStops(chargers,km,battery,reserve,cons,known=new Map(),margin=0){
 const nodes=[START,...chargers.filter(c=>ccs(c.tags)&&!(c.tags.access==="private"||c.tags.access==="no")&&c.km>0.5&&c.km<km-0.5).sort((a,b)=>a.km-b.km),{key:END_KEY,km,distance:0}];
 const costs=Array(nodes.length).fill(Infinity),prev=Array(nodes.length).fill(-1);costs[0]=0;
 for(let j=1;j<nodes.length;j++)for(let i=0;i<j;i++){
  if(!Number.isFinite(costs[i]))continue;
  const a=nodes[i],b=nodes[j],actual=known.get(edgeKey(a,b));
  const estimate=actual??(b.km-a.km+2*(a.distance+b.distance));
  const available=(i===0?battery:80)-reserve;
  const limit=available-(actual===undefined?Math.min(margin,Math.max(0,available/4)):0);
  const needed=pct(estimate,cons);
  if(needed>limit+1e-8)continue;
  const final=j===nodes.length-1,score=costs[i]+(final?0:10000+10*b.distance+100/(power(b.tags)||25))+Math.max(0,needed-available+10)*3;
  if(score<costs[j]){costs[j]=score;prev[j]=i}
 }
 if(!Number.isFinite(costs.at(-1)))return null;const out=[];let i=prev.at(-1);while(i>0){out.unshift(nodes[i]);i=prev[i]}return out;
}
async function planWithRetries(chargers,km,battery,reserve,cons,routeFor,progress=()=>{},pause=()=>new Promise(r=>setTimeout(r,1100))){
 const known=new Map(),seen=new Set();let margin=5,attempts=0;
 while(attempts<10){
  const stops=selectStops(chargers,km,battery,reserve,cons,known,margin);
  if(!stops){if(margin){margin=0;continue}return null}
  const signature=JSON.stringify(stops.map(stationKey));
  if(seen.has(signature)){if(margin){margin=0;continue}return null}
  seen.add(signature);attempts++;
  progress("Vérification des distances routières · essai "+attempts+"/10");
  await pause();
  const route=await routeFor(stops);
  if(!route?.legs||route.legs.length!==stops.length+1||route.legs.some(l=>!Number.isFinite(l.distance)||l.distance<0||!Number.isFinite(l.duration)||l.duration<0))throw Error("Distances d'étapes indisponibles");
  const valid=simulate(route.legs,stops,battery,reserve,cons);
  if(valid)return {route,stops,calculated:valid,attempts};
  const nodes=[START,...stops,{key:END_KEY}];
  route.legs.forEach((leg,i)=>known.set(edgeKey(nodes[i],nodes[i+1]),leg.distance/1000));
 }
 return null;
}
function simulate(legs,stops,battery,reserve,cons){let soc=battery,elapsed=0,km=0,charge=0;const steps=[];if(legs.length!==stops.length+1)return null;
 for(let i=0;i<legs.length;i++){const leg=legs[i];km+=leg.distance/1000;elapsed+=leg.duration/60;soc-=pct(leg.distance/1000,cons);if(soc<reserve-1e-6)return null;if(i<stops.length){const target=reserve+pct(legs[i+1].distance/1000,cons);if(target>80+1e-6)return null;const departure=Math.max(soc,Math.min(80,Math.ceil(target+3)));const kwh=(departure-soc)*BATTERY_KWH/100;const rated=power(stops[i].tags),average=Math.min(90,(rated||50)*0.65);const minutes=kwh>0?5+kwh/average*60:0;steps.push({station:stops[i],km,elapsed,arrival:soc,departure,kwh,minutes});soc=departure;elapsed+=minutes;charge+=minutes}}
 return {steps,arrival:soc,charge,elapsed,km}}
async function json(url,options={}){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),35000);try{const r=await fetch(url,{...options,signal:controller.signal});if(!r.ok)throw Error("Service indisponible ("+r.status+")");return await r.json()}finally{clearTimeout(timer)}}
async function geocode(q){const d=await json("https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q="+encodeURIComponent(q),{headers:{"Accept-Language":"fr"}});if(!d.length)throw Error("Lieu introuvable : "+q);return [Number(d[0].lat),Number(d[0].lon)]}
async function getRoute(points){const d=await json("https://router.project-osrm.org/route/v1/driving/"+points.map(p=>p[1]+","+p[0]).join(";")+"?overview=full&geometries=geojson&steps=false");if(d.code!=="Ok"||!d.routes?.length)throw Error("Aucun itinéraire trouvé");return d.routes[0]}
async function findChargers(route){const m=pathMetrics(route.geometry.coordinates,route.distance/1000);let last=-Infinity;const sample=m.pts.filter((p,i)=>{if(i===0||i===m.pts.length-1||m.cumulative[i]-last>=2){last=m.cumulative[i];return true}return false});const data=await json("https://overpass-api.de/api/interpreter",{method:"POST",body:new URLSearchParams({data:"[out:json][timeout:25];nwr[\"amenity\"=\"charging_station\"](around:3500,"+sample.map(p=>p.map(x=>x.toFixed(5)).join(",")).join(",")+");out center tags;"})});return (data.elements||[]).map(e=>{const lat=e.lat??e.center?.lat,lon=e.lon??e.center?.lon;if(!Number.isFinite(lat)||!Number.isFinite(lon))return null;return {lat,lon,tags:e.tags||{},...nearest([lat,lon],m)}}).filter(c=>c&&c.distance<=3.5).sort((a,b)=>a.km-b.km)}
let map,routeLayer,markers;
function drawMap(route,chargers,stops,start,end){if(typeof L==="undefined"){$("map").textContent="Carte indisponible";return}if(!map){map=L.map("map").setView([46.8,2.5],6);L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:"© OpenStreetMap"}).addTo(map);markers=L.layerGroup().addTo(map)}if(routeLayer)map.removeLayer(routeLayer);markers.clearLayers();routeLayer=L.geoJSON(route.geometry,{style:{color:"#16a477",weight:5}}).addTo(map);L.marker(start).addTo(markers).bindPopup("Départ");L.marker(end).addTo(markers).bindPopup("Destination");const others=chargers.filter(c=>ccs(c.tags)&&!stops.includes(c));const stride=Math.max(1,Math.ceil(others.length/35));const visible=[...others.filter((_,i)=>i%stride===0),...stops];for(const c of visible){const selected=stops.includes(c),el=document.createElement("span");el.textContent=name(c)+(selected?" — arrêt prévu":"");L.circleMarker([c.lat,c.lon],{radius:selected?12:4,fillColor:selected?"#55d6a2":"#efa638",color:selected?"#fff":"#b77b33",weight:selected?3:1,fillOpacity:selected?1:.65}).addTo(markers).bindPopup(el)}map.invalidateSize();map.fitBounds(routeLayer.getBounds(),{padding:[20,20]})}
function el(tag,text,cls){const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e}
function navLink(label,url,secondary=false){const a=el("a",label,"navlink"+(secondary?" secondary":""));a.href=url;a.target="_blank";a.rel="noopener noreferrer";return a}
function navButtons(parent,lat,lon,label){parent.append(navLink("Google Maps · "+label,googleURL(lat,lon)),navLink("Apple Plans",appleURL(lat,lon),true))}
function renderChargers(chargers){const list=$("charger-list");list.replaceChildren();if(!chargers.length){list.append(el("p","Aucune borne recensée dans ce corridor.","fine"));return}const compatible=chargers.filter(c=>ccs(c.tags));const sorted=(compatible.length?compatible:chargers).slice().sort((a,b)=>a.km-b.km);const stride=Math.max(1,Math.ceil(sorted.length/30));for(const c of sorted.filter((_,i)=>i%stride===0||i===sorted.length-1)){const card=el("div","","charger");card.append(el("strong",name(c)),el("small",fmtKm(c.km)+" après le départ · "+(ccs(c.tags)?"CCS indiqué":"CCS non confirmé")+" · "+(power(c.tags)?power(c.tags)+" kW":"Puissance CCS non renseignée")));navButtons(card,c.lat,c.lon,"Vers cette borne");list.append(card)}}
async function plan(){const destination=$("destination").value.trim(),startText=$("start").value.trim(),battery=Number($("battery").value),reserve=Number($("reserve").value),cons=Number($("consumption").value);const status=s=>$("status").textContent=s;if(!destination||!Number.isFinite(cons)||cons<10||cons>60||!Number.isFinite(battery)||!Number.isFinite(reserve)||battery<5||battery>100||reserve<5||reserve>40||battery<reserve){status("Vérifiez destination, consommation et batterie (départ ≥ réserve).");return}
 const button=$("plan");button.disabled=true;button.textContent="Calcul en cours…";$("results").classList.add("hidden");$("stops").replaceChildren();$("nav").replaceChildren();$("charger-list").replaceChildren();
 try{status("Recherche du trajet…");let start;if(!startText||startText.toLowerCase()==="ma position"){start=await new Promise((resolve,reject)=>navigator.geolocation?navigator.geolocation.getCurrentPosition(p=>resolve([p.coords.latitude,p.coords.longitude]),()=>reject(Error("Position refusée. Saisissez un départ.")),{enableHighAccuracy:true,timeout:12000}):reject(Error("Position indisponible")))}else{start=await geocode(startText);await new Promise(r=>setTimeout(r,1100))}const dest=await geocode(destination);let route=await getRoute([start,dest]),km=route.distance/1000,chargers=[],stops=[],calculated=null,warning="";
 if(battery-pct(km,cons)>=reserve){calculated=simulate(route.legs,[],battery,reserve,cons)}else{status("Recherche des bornes CCS et des arrêts…");try{chargers=await findChargers(route);const verified=await planWithRetries(chargers,km,battery,reserve,cons,candidates=>getRoute([start,...candidates.map(c=>[c.lat,c.lon]),dest]),status);if(verified){route=verified.route;stops=verified.stops;calculated=verified.calculated}else warning="Aucun plan compatible validé après recherche d’alternatives. Vérifiez manuellement les bornes CCS et leurs accès ; ne réduisez pas votre réserve pour forcer le calcul."}catch(e){warning="Recherche de bornes ou vérification routière indisponible. Aucun plan de recharge validé."}}
 $("distance").textContent=fmtKm(route.distance/1000);$("duration").textContent=fmtTime(calculated?calculated.elapsed:route.duration/60);$("arrival").textContent=calculated?Math.floor(calculated.arrival)+" %":"—";$("energy").textContent=(route.distance/1000*cons/100).toFixed(1)+" kWh";$("range").textContent=fmtKm(7700/cons);$("reserve-gap").textContent=calculated?((calculated.arrival-reserve)*.77).toFixed(1)+" kWh":"—";
 const advice=$("advice");advice.className="advice"+(calculated?"":" warn");advice.textContent=calculated?(stops.length?stops.length+" recharge(s) · "+fmtTime(calculated.charge)+" de recharge estimée, incluses dans la durée totale. Objectif de réserve respecté selon votre consommation.":"Trajet réalisable sans recharge selon les hypothèses saisies."):(warning||"Aucun plan validé. Ne partez pas sans vérifier les recharges.");
 if(calculated){for(const [i,s] of calculated.steps.entries()){const c=s.station,card=el("article","","stop");card.append(el("h3","Arrêt "+(i+1)+" · "+name(c)),el("p","À "+fmtKm(s.km)+" du départ · après "+fmtTime(s.elapsed)),el("p","Batterie : "+Math.floor(s.arrival)+" % → "+Math.ceil(s.departure)+" % · "+s.kwh.toFixed(1)+" kWh"),el("p","Recharge : environ "+Math.ceil(s.minutes)+" min · "+(power(c.tags)?power(c.tags)+" kW annoncés":"Puissance inconnue, hypothèse 50 kW")),el("small","CCS indiqué dans OpenStreetMap ; disponibilité non vérifiée."));navButtons(card,c.lat,c.lon,"Arrêt "+(i+1));$("stops").append(card)}navButtons($("nav"),dest[0],dest[1],"Destination finale")}
 $("results").classList.remove("hidden");drawMap(route,chargers,stops,start,dest);if(calculated&&!stops.length){$("charger-list").append(el("p","Aucune recherche de borne nécessaire pour ce trajet.","fine"))}else renderChargers(chargers);status(calculated?"Calcul terminé. Vérifiez les bornes avant de partir.":"Recharge non validée. Consultez les résultats.");$("results").scrollIntoView({behavior:"smooth",block:"start"});
 }catch(e){status(e.message||"Erreur de calcul.")}finally{button.disabled=false;button.textContent="Calculer mon itinéraire →"}}
if(typeof document!=="undefined"){$("plan").addEventListener("click",plan);$("locate").addEventListener("click",()=>{$("start").value="Ma position";$("status").textContent="Votre position sera utilisée au calcul."});if("serviceWorker" in navigator&&location.protocol.startsWith("http"))window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}))}
if(typeof module!=="undefined")module.exports={pct,haversine,pathMetrics,nearest,ccs,power,selectStops,planWithRetries,simulate,googleURL,appleURL};