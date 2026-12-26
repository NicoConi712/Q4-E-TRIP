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
// Directional road graph. A station on the opposite carriageway is penalized
// by the actual inbound/outbound road distance, not just its straight-line proximity.
const START={key:"start",km:0,distance:0};
const END_KEY="end";
function stationKey(c){return c.key||c.lat+","+c.lon+","+c.km}
function edgeKey(a,b){return stationKey(a)+"|"+stationKey(b)}
function eligible(c,km){return ccs(c.tags)&&!(["private","no","customers","permit"].includes(c.tags.access))&&c.km>0.5&&c.km<km-0.5}
function averagePower(c){return Math.max(1,Math.min(90,(power(c.tags)||50)*0.65))}
function shortlist(chargers,km,preferredPower=150,max=60){
 const bucketSize=Math.max(15,km/Math.floor(max/3)),buckets=new Map();
 for(const c of chargers.filter(c=>eligible(c,km))){
  const k=Math.floor(c.km/bucketSize);
  if(!buckets.has(k))buckets.set(k,[]);
  buckets.get(k).push(c);
 }
 const score=c=>c.distance*3+(power(c.tags)>=preferredPower?0:power(c.tags)?8:14);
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
 const {known=new Map(),roadMatrix=null,preferredPower=150,maxDetour=15,baseSpeed=95,margin=0}=opts;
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
   const charging=i===0?0:5+edge.km*cons/100/averagePower(a)*60;
   const penalty=i===0?0:power(a.tags)>=preferredPower?0:power(a.tags)?5:9;
   // Penalize real extra driving and favor higher power without excluding
   // slower/unknown CCS stations when they are required to keep the reserve.
   const detour=Math.max(0,edge.km-(b.km-a.km));
   for(const prev of labels[i]){
    const distance=prev.distance+edge.km;
    // Keep intermediate possibilities; validate the real whole route later.
    if(final&&distance>km+maxDetour+(roadMatrix?0.25:12))continue;
    choices.push({stops:final?prev.stops:[...prev.stops,b],
      legs:[...prev.legs,{distance:edge.km*1000,duration:edge.minutes*60}],
      distance,score:prev.score+edge.minutes+charging+penalty+detour*1.1});
   }
  }
  const byScore=choices.slice().sort((a,b)=>a.score-b.score).slice(0,10);
  const byDist=choices.slice().sort((a,b)=>a.distance-b.distance||a.score-b.score).slice(0,5);
  labels[j]=[...new Set([...byScore,...byDist])];
 }
 return labels.at(-1).map(p=>({...p,simulation:simulate(p.legs,p.stops,battery,reserve,cons)}))
  .filter(p=>p.simulation)
  .sort((a,b)=>a.simulation.elapsed-b.simulation.elapsed+1.1*(a.distance-b.distance) + powerPenalty(a.stops,preferredPower)-powerPenalty(b.stops,preferredPower));
}
function powerPenalty(stops,preferredPower){return stops.reduce((sum,c)=>sum+(power(c.tags)>=preferredPower?0:power(c.tags)?5:9),0)}
function selectStops(chargers,km,battery,reserve,cons,opts={}){
 return candidatePaths(chargers,km,battery,reserve,cons,opts)[0]?.stops??null;
}
async function planWithRetries(chargers,km,battery,reserve,cons,routeFor,progress=()=>{},pause=()=>new Promise(r=>setTimeout(r,1100)),opts={}){
 const {roadMatrix=null,maxDetour=15,preferredPower=150,baseSpeed=95}=opts;
 const known=new Map(),seen=new Set();let margin=roadMatrix?0:5,attempts=0,best=null,validCount=0;
 const candidates=shortlist(chargers,km,preferredPower);
 while(attempts<8){
  const paths=candidatePaths(candidates,km,battery,reserve,cons,{known,roadMatrix,preferredPower,maxDetour,baseSpeed,margin});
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
  const calculated=simulate(route.legs,stops,battery,reserve,cons);
  const detour=Math.max(0,route.distance/1000-km);
  if(calculated&&detour<=maxDetour+0.001){
   const score=calculated.elapsed+1.1*detour+powerPenalty(stops,preferredPower);
   if(!best||score<best.score)best={route,stops,calculated,detour,score,attempts,usedMatrix:!!roadMatrix};
   validCount++;
   if(validCount>=3)break;
  }
 }
 return best;
}
function simulate(legs,stops,battery,reserve,cons){let soc=battery,elapsed=0,km=0,charge=0;const steps=[];if(legs.length!==stops.length+1)return null;
 for(let i=0;i<legs.length;i++){const leg=legs[i];km+=leg.distance/1000;elapsed+=leg.duration/60;soc-=pct(leg.distance/1000,cons);if(soc<reserve-1e-6)return null;if(i<stops.length){const target=reserve+pct(legs[i+1].distance/1000,cons);if(target>80+1e-6)return null;const departure=Math.max(soc,Math.min(80,Math.ceil(target+3)));const kwh=(departure-soc)*BATTERY_KWH/100;const average=averagePower(stops[i]);const minutes=kwh>0?5+kwh/average*60:0;steps.push({station:stops[i],km,elapsed,arrival:soc,departure,kwh,minutes});soc=departure;elapsed+=minutes;charge+=minutes}}
 return {steps,arrival:soc,charge,elapsed,km}}
async function json(url,options={}){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),35000);try{const r=await fetch(url,{...options,signal:controller.signal});if(!r.ok)throw Error("Service indisponible ("+r.status+")");return await r.json()}finally{clearTimeout(timer)}}
async function geocode(q){const d=await json("https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q="+encodeURIComponent(q),{headers:{"Accept-Language":"fr"}});if(!d.length)throw Error("Lieu introuvable : "+q);return [Number(d[0].lat),Number(d[0].lon)]}
async function getRoute(points){const d=await json("https://router.project-osrm.org/route/v1/driving/"+points.map(p=>p[1]+","+p[0]).join(";")+"?overview=full&geometries=geojson&steps=false");if(d.code!=="Ok"||!d.routes?.length)throw Error("Aucun itinéraire trouvé");return d.routes[0]}
async function getRoadMatrix(chargers,km,start,dest,preferredPower){
 const stations=shortlist(chargers,km,preferredPower),nodes=[START,...stations,{key:END_KEY,km,distance:0}];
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
async function findChargers(route){const m=pathMetrics(route.geometry.coordinates,route.distance/1000);let last=-Infinity;const sample=m.pts.filter((p,i)=>{if(i===0||i===m.pts.length-1||m.cumulative[i]-last>=2){last=m.cumulative[i];return true}return false});const data=await json("https://overpass-api.de/api/interpreter",{method:"POST",body:new URLSearchParams({data:"[out:json][timeout:25];nwr[\"amenity\"=\"charging_station\"](around:3500,"+sample.map(p=>p.map(x=>x.toFixed(5)).join(",")).join(",")+");out center tags;"})});return (data.elements||[]).map(e=>{const lat=e.lat??e.center?.lat,lon=e.lon??e.center?.lon;if(!Number.isFinite(lat)||!Number.isFinite(lon))return null;return {lat,lon,tags:e.tags||{},...nearest([lat,lon],m)}}).filter(c=>c&&c.distance<=3.5).sort((a,b)=>a.km-b.km)}
let map,routeLayer,markers;
function drawMap(route,chargers,stops,start,end){if(typeof L==="undefined"){$("map").textContent="Carte indisponible";return}if(!map){map=L.map("map").setView([46.8,2.5],6);L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:"© OpenStreetMap"}).addTo(map);markers=L.layerGroup().addTo(map)}if(routeLayer)map.removeLayer(routeLayer);markers.clearLayers();routeLayer=L.geoJSON(route.geometry,{style:{color:"#16a477",weight:5}}).addTo(map);L.marker(start).addTo(markers).bindPopup("Départ");L.marker(end).addTo(markers).bindPopup("Destination");const others=chargers.filter(c=>ccs(c.tags)&&!stops.includes(c));const stride=Math.max(1,Math.ceil(others.length/35));const visible=[...others.filter((_,i)=>i%stride===0),...stops];for(const c of visible){const selected=stops.includes(c),el=document.createElement("span");el.textContent=name(c)+(selected?" — arrêt prévu":"");L.circleMarker([c.lat,c.lon],{radius:selected?12:4,fillColor:selected?"#55d6a2":"#efa638",color:selected?"#fff":"#b77b33",weight:selected?3:1,fillOpacity:selected?1:.65}).addTo(markers).bindPopup(el)}map.invalidateSize();map.fitBounds(routeLayer.getBounds(),{padding:[20,20]})}
function el(tag,text,cls){const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e}
function navLink(label,url,secondary=false){const a=el("a",label,"navlink"+(secondary?" secondary":""));a.href=url;a.target="_blank";a.rel="noopener noreferrer";return a}
function navButtons(parent,lat,lon,label){parent.append(navLink("Google Maps · "+label,googleURL(lat,lon)),navLink("Apple Plans",appleURL(lat,lon),true))}
function renderChargers(chargers){const list=$("charger-list");list.replaceChildren();if(!chargers.length){list.append(el("p","Aucune borne recensée dans ce corridor.","fine"));return}const compatible=chargers.filter(c=>ccs(c.tags));const sorted=(compatible.length?compatible:chargers).slice().sort((a,b)=>a.km-b.km);const stride=Math.max(1,Math.ceil(sorted.length/30));for(const c of sorted.filter((_,i)=>i%stride===0||i===sorted.length-1)){const card=el("div","","charger");card.append(el("strong",name(c)),el("small",fmtKm(c.km)+" après le départ · "+(ccs(c.tags)?"CCS indiqué":"CCS non confirmé")+" · "+(power(c.tags)?power(c.tags)+" kW":"Puissance CCS non renseignée")));navButtons(card,c.lat,c.lon,"Vers cette borne");list.append(card)}}
async function plan(){const destination=$("destination").value.trim(),startText=$("start").value.trim(),battery=Number($("battery").value),reserve=Number($("reserve").value),cons=Number($("consumption").value),price=Number($("price").value),maxDetour=Number($("max-detour").value),preferredPower=Number($("preferred-power").value);const status=s=>$("status").textContent=s;if(!destination||!Number.isFinite(price)||price<0||price>3||!Number.isFinite(maxDetour)||maxDetour<0||maxDetour>100||!Number.isFinite(preferredPower)||preferredPower<50||preferredPower>350||!Number.isFinite(cons)||cons<10||cons>60||!Number.isFinite(battery)||!Number.isFinite(reserve)||battery<5||battery>100||reserve<5||reserve>40||battery<reserve){status("Vérifiez les réglages (prix, détour, puissance, consommation et batterie).");return}
 const button=$("plan");button.disabled=true;button.textContent="Calcul en cours…";$("results").classList.add("hidden");$("stops").replaceChildren();$("nav").replaceChildren();$("charger-list").replaceChildren();
 try{status("Recherche du trajet…");let start;if(!startText||startText.toLowerCase()==="ma position"){start=await new Promise((resolve,reject)=>navigator.geolocation?navigator.geolocation.getCurrentPosition(p=>resolve([p.coords.latitude,p.coords.longitude]),()=>reject(Error("Position refusée. Saisissez un départ.")),{enableHighAccuracy:true,timeout:12000}):reject(Error("Position indisponible")))}else{start=await geocode(startText);await new Promise(r=>setTimeout(r,1100))}const dest=await geocode(destination);let route=await getRoute([start,dest]),km=route.distance/1000,chargers=[],stops=[],calculated=null,warning="",optimization="";
 if(battery-pct(km,cons)>=reserve){calculated=simulate(route.legs,[],battery,reserve,cons)}else{status("Recherche des bornes CCS et des arrêts…");try{chargers=await findChargers(route);let roadMatrix=null;
 status("Comparaison des accès routiers aux bornes CCS…");
 try{await new Promise(r=>setTimeout(r,1100));roadMatrix=await getRoadMatrix(chargers,km,start,dest,preferredPower)}catch(e){status("Matrice indisponible : vérification des itinéraires candidats…")}
 const verified=await planWithRetries(chargers,km,battery,reserve,cons,candidates=>getRoute([start,...candidates.map(c=>[c.lat,c.lon]),dest]),status,undefined,{roadMatrix,maxDetour,preferredPower,baseSpeed:Math.max(30,km/(route.duration/3600||1))});
 if(verified){route=verified.route;stops=verified.stops;calculated=verified.calculated;optimization=verified.usedMatrix?"Accès routiers comparés.":"Accès vérifiés sur les itinéraires candidats (comparaison limitée)."}
 else warning="Aucun plan compatible validé avec un détour maximal de "+maxDetour+" km et la réserve de "+reserve+" %. Essayez un détour maximal plus élevé ou vérifiez manuellement les bornes CCS. Ne réduisez pas la réserve pour forcer le calcul."}catch(e){warning="Recherche de bornes ou vérification routière indisponible. Aucun plan de recharge validé."}}
 $("distance").textContent=fmtKm(route.distance/1000);$("duration").textContent=fmtTime(calculated?calculated.elapsed:route.duration/60);$("arrival").textContent=calculated?Math.floor(calculated.arrival)+" %":"—";$("energy").textContent=(route.distance/1000*cons/100).toFixed(1)+" kWh";$("range").textContent=fmtKm(7700/cons);$("reserve-gap").textContent=calculated?((calculated.arrival-reserve)*.77).toFixed(1)+" kWh":"—";
 const totalKwh=calculated?calculated.steps.reduce((sum,s)=>sum+s.kwh,0):null;const detour=calculated?Math.max(0,route.distance/1000-km):null;
 $("detour-result").textContent=detour===null?"—":"+"+detour.toFixed(1)+" km";$("charge-cost").textContent=totalKwh===null?"—":(totalKwh*price).toFixed(2)+" €";$("charge-energy").textContent=totalKwh===null?"—":totalKwh.toFixed(1)+" kWh";$("drive-time").textContent=fmtTime(route.duration/60);
 const advice=$("advice");advice.className="advice"+(calculated?"":" warn");advice.textContent=calculated?(stops.length?stops.length+" recharge(s) · "+fmtTime(calculated.charge)+" de recharge estimée, incluses dans la durée totale. Objectif de réserve respecté selon votre consommation. "+optimization+" Détour total : "+detour.toFixed(1)+" km. Coût indicatif : "+(totalKwh*price).toFixed(2)+" €. Vérifiez le sens de circulation et les accès.":"Trajet réalisable sans recharge selon les hypothèses saisies."):(warning||"Aucun plan validé. Ne partez pas sans vérifier les recharges.");
 if(calculated){for(const [i,s] of calculated.steps.entries()){const c=s.station,card=el("article","","stop");card.append(el("h3","Arrêt "+(i+1)+" · "+name(c)),el("p","À "+fmtKm(s.km)+" du départ · après "+fmtTime(s.elapsed)),el("p","Batterie : "+Math.floor(s.arrival)+" % → "+Math.ceil(s.departure)+" % · "+s.kwh.toFixed(1)+" kWh"),el("p","Recharge : environ "+Math.round(s.minutes)+" min · "+(power(c.tags)?power(c.tags)+" kW annoncés":"Puissance inconnue, hypothèse 50 kW")),el("p","Coût indicatif : "+(s.kwh*price).toFixed(2)+" € à "+price.toFixed(2)+" €/kWh"),el("small","CCS indiqué dans OpenStreetMap ; vérifiez disponibilité, sens de circulation et tarifs."));navButtons(card,c.lat,c.lon,"Arrêt "+(i+1));$("stops").append(card)}navButtons($("nav"),dest[0],dest[1],"Destination finale")}
 $("results").classList.remove("hidden");drawMap(route,chargers,stops,start,dest);if(calculated&&!stops.length){$("charger-list").append(el("p","Aucune recherche de borne nécessaire pour ce trajet.","fine"))}else renderChargers(chargers);status(calculated?"Calcul terminé. Vérifiez les bornes avant de partir.":"Recharge non validée. Consultez les résultats.");$("results").scrollIntoView({behavior:"smooth",block:"start"});
 }catch(e){status(e.message||"Erreur de calcul.")}finally{button.disabled=false;button.textContent="Calculer mon itinéraire →"}}
if(typeof document!=="undefined"){$("plan").addEventListener("click",plan);$("locate").addEventListener("click",()=>{$("start").value="Ma position";$("status").textContent="Votre position sera utilisée au calcul."});if("serviceWorker" in navigator&&location.protocol.startsWith("http"))window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}))}
if(typeof module!=="undefined")module.exports={pct,haversine,pathMetrics,nearest,ccs,power,shortlist,candidatePaths,selectStops,planWithRetries,simulate,stationKey,edgeKey,googleURL,appleURL};