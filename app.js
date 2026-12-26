const $ = id => document.getElementById(id);
const BATTERY_KWH = 77, CONSUMPTION = 22;
let map, routeLayer, markers;
const status = (s) => $("status").textContent = s;
const fmtKm = n => `${Math.round(n)} km`;
const haversine = (a,b) => {const R=6371, rad=x=>x*Math.PI/180, dLat=rad(b[0]-a[0]),dLon=rad(b[1]-a[1]);const x=Math.sin(dLat/2)**2+Math.cos(rad(a[0]))*Math.cos(rad(b[0]))*Math.sin(dLon/2)**2;return 2*R*Math.asin(Math.sqrt(x));};
async function geocode(q){
  const u=`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(q)}`;
  const r=await fetch(u,{headers:{"Accept-Language":"fr"}}); if(!r.ok) throw Error("Géocodage indisponible"); const d=await r.json(); if(!d.length) throw Error(`Lieu introuvable : ${q}`); return [Number(d[0].lat),Number(d[0].lon),d[0].display_name];
}
async function getRoute(a,b){
  const u=`https://router.project-osrm.org/route/v1/driving/${a[1]},${a[0]};${b[1]},${b[0]}?overview=full&geometries=geojson&steps=false`;
  const r=await fetch(u); if(!r.ok) throw Error("Calcul d'itinéraire indisponible"); const d=await r.json(); if(d.code!=="Ok"||!d.routes?.length) throw Error("Aucun itinéraire trouvé"); return d.routes[0];
}
function nearestRouteDistance(point, coords){
  let best=Infinity, bestIndex=0;
  // Distance au point le plus proche de la ligne, approximation géographique suffisante pour filtrer les bornes.
  for(let i=0;i<coords.length;i+=Math.max(1,Math.floor(coords.length/350))){
    const c=coords[i], d=haversine(point,[c[1],c[0]]); if(d<best){best=d;bestIndex=i;}
  }
  return {distance:best,index:bestIndex};
}
async function findChargers(coords){
  const lats=coords.map(c=>c[1]), lons=coords.map(c=>c[0]);
  const south=Math.min(...lats)-0.045,north=Math.max(...lats)+0.045,west=Math.min(...lons)-0.045,east=Math.max(...lons)+0.045;
  const query=`[out:json][timeout:25];(node["amenity"="charging_station"](${south},${west},${north},${east});way["amenity"="charging_station"](${south},${west},${north},${east}););out center tags;`;
  const r=await fetch("https://overpass-api.de/api/interpreter",{method:"POST",body:"data="+encodeURIComponent(query)});
  if(!r.ok) throw Error("Recherche des bornes temporairement indisponible");
  const data=await r.json();
  return data.elements.map(e=>{
    const lat=e.lat??e.center?.lat,lon=e.lon??e.center?.lon;if(!lat||!lon)return null;
    const tags=e.tags||{}, near=nearestRouteDistance([lat,lon],coords);
    return {lat,lon,tags,near};
  }).filter(x=>x&&x.near.distance<3).sort((a,b)=>a.near.index-b.near.index).slice(0,35);
}
function chargerName(c){return c.tags.name||c.tags.operator||"Borne de recharge";}
function chargerInfo(c){
 const t=c.tags, bits=[];
 if(t.operator)bits.push(t.operator);
 if(t["socket:ccs"]||t["socket:ccs2"])bits.push("CCS indiqué");
 if(t["socket:type2"])bits.push("Type 2 indiqué");
 if(t["capacity"])bits.push(`${t.capacity} points de charge`);
 if(t["charging_station:output"])bits.push(t["charging_station:output"]);
 return bits.join(" · ")||"Informations de puissance non renseignées";
}
function initMap(){
 if(map)return;
 map=L.map("map").setView([46.8,2.5],6);
 L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(map);
 markers=L.layerGroup().addTo(map);
}
function drawMap(route,chargers,start,end){
 initMap(); if(routeLayer)map.removeLayer(routeLayer); markers.clearLayers();
 const latlngs=route.geometry.coordinates.map(c=>[c[1],c[0]]);
 routeLayer=L.polyline(latlngs,{color:"#16a477",weight:5,opacity:.9}).addTo(map);
 L.marker(start).addTo(markers).bindPopup("Départ");
 L.marker(end).addTo(markers).bindPopup("Destination");
 chargers.forEach(c=>L.circleMarker([c.lat,c.lon],{radius:7,color:"#fff",weight:2,fillColor:"#efa638",fillOpacity:1}).addTo(markers).bindPopup(`<b>${chargerName(c)}</b><br>${chargerInfo(c)}`));
 map.fitBounds(routeLayer.getBounds(),{padding:[20,20]}); setTimeout(()=>map.invalidateSize(),150);
}
function renderChargers(chargers,coords,routeKm){
 const list=$("charger-list");list.innerHTML="";
 if(!chargers.length){list.innerHTML='<div class="charger"><strong>Aucune borne trouvée dans les données consultées</strong><small>Essayez à nouveau plus tard ou vérifiez les bornes avec une application spécialisée.</small></div>';return;}
 chargers.slice(0,12).forEach(c=>{
  const kmAlong=haversine([coords[0][1],coords[0][0]],[coords[c.near.index][1],coords[c.near.index][0]]);
  const el=document.createElement("div");el.className="charger";
  const title=document.createElement("strong");title.textContent=chargerName(c);
  const detail=document.createElement("small");detail.textContent=`À proximité de l'itinéraire · ${chargerInfo(c)} · Position approximative sur le trajet : ${Math.round(kmAlong)} km après le départ`;
  el.append(title,detail);list.append(el);
 });
}
async function plan(){
 const destination=$("destination").value.trim(); if(!destination){status("Saisissez une destination.");return;}
 const startText=$("start").value.trim(), battery=Number($("battery").value), reserve=Number($("reserve").value);
 if(!(battery>=5&&battery<=100)||!(reserve>=5&&reserve<=40)){status("Vérifiez les pourcentages de batterie et de réserve.");return;}
 $("plan").disabled=true;$("plan").textContent="Calcul en cours…";$("results").classList.add("hidden");
 try{
  status("Recherche des lieux et calcul de la route…");
  let start;
  if(!startText||startText.toLowerCase()==="ma position"){
   if(!navigator.geolocation)throw Error("La géolocalisation n'est pas disponible sur cet appareil.");
   start=await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(p=>resolve([p.coords.latitude,p.coords.longitude]),()=>reject(Error("Position refusée. Autorisez la localisation ou saisissez un départ.")),{enableHighAccuracy:true,timeout:12000}));
  }else{const s=await geocode(startText);start=[s[0],s[1]];}
  const dest=await geocode(destination);status("Calcul de l'itinéraire…");
  const route=await getRoute(start,dest);const km=route.distance/1000,minutes=route.duration/60;
  const energy=km*CONSUMPTION/100,remaining=battery/100*BATTERY_KWH-energy,arrival=remaining/BATTERY_KWH*100,need=BATTERY_KWH*reserve/100;
  $("distance").textContent=fmtKm(km);$("duration").textContent=`${Math.floor(minutes/60)} h ${Math.round(minutes%60)} min`;
  $("arrival").textContent=`${Math.round(arrival)} %`;
  $("energy").textContent=`${energy.toFixed(1)} kWh`; $("range").textContent=fmtKm(BATTERY_KWH/CONSUMPTION*100);
  $("reserve-gap").textContent=`${(remaining-need).toFixed(1)} kWh`;
  const advice=$("advice");
  if(remaining<need)advice.textContent="Recharge probablement nécessaire : la batterie estimée passe sous votre réserve souhaitée avant l'arrivée. Consultez les bornes affichées et vérifiez leur puissance et leur disponibilité.";
  else advice.textContent="Avec ces hypothèses, le trajet semble réalisable sans recharge tout en conservant la réserve souhaitée. Gardez une marge : vitesse, relief, température et chauffage peuvent augmenter la consommation.";
  $("results").classList.remove("hidden");status("Itinéraire calculé. Recherche des bornes à proximité…");
  let chargers=[];
  try{chargers=await findChargers(route.geometry.coordinates);renderChargers(chargers,route.geometry.coordinates,km);}
  catch(e){$("charger-list").innerHTML='<div class="charger"><strong>Bornes momentanément indisponibles</strong><small>La route est calculée, mais la source de bornes ne répond pas. Réessayez plus tard.</small></div>';}
  drawMap(route,chargers,start,dest.slice(0,2));status("Calcul terminé. Vérifiez les informations des bornes avant le départ.");
  $("results").scrollIntoView({behavior:"smooth",block:"start"});
 }catch(e){status(e.message||"Une erreur est survenue.");}
 finally{$("plan").disabled=false;$("plan").innerHTML='Calculer mon itinéraire <span>→</span>';}
}
$("plan").addEventListener("click",plan);
$("locate").addEventListener("click",()=>{
 if(!navigator.geolocation){status("Géolocalisation indisponible.");return;}
 status("Localisation en cours…");navigator.geolocation.getCurrentPosition(p=>{$("start").value="Ma position";status("Votre position sera utilisée au calcul.");},()=>status("Autorisez la localisation dans les réglages de Safari."),{enableHighAccuracy:true,timeout:10000});
});
if("serviceWorker" in navigator && location.protocol.startsWith("http"))window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}));
