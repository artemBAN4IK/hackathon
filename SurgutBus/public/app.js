const $=id=>document.getElementById(id);
async function api(url){const r=await fetch(url);if(!r.ok)throw Error("API error");return r.json()}
function txt(id,v){$(id).textContent=v}
async function load(){
 const [st,routes,alerts,series,heat,buses,stops]=await Promise.all([api("/api/stats"),api("/api/routes"),api("/api/alerts"),api("/api/analytics/delays"),api("/api/analytics/heatmap"),api("/api/buses"),api("/api/stops")]);
 txt("activeBuses",st.activeBuses);txt("averageDelay",st.averageDelay);txt("punctuality",st.punctuality);txt("delayedRoutes",st.delayedRoutes);
 txt("heroBuses",st.activeBuses);txt("heroDelay",`±${st.averageDelay} мин`);txt("heroPunctuality",st.punctuality+"%");txt("alertCount",alerts.length);
 $("alertsList").innerHTML=alerts.map(a=>`<div class="alert"><i class="alertdot ${a.severity}"></i><div class="alertcontent"><div class="alerttitle"><span>${a.title}</span><b>+${a.delay} мин</b></div><p>${a.message}</p></div></div>`).join("")||'<p class="muted">Отклонений нет</p>';
 $("routesList").innerHTML=[...routes].sort((a,b)=>b.punctuality-a.punctuality).map((r,i)=>`<div class="routeitem"><span>${i+1}</span><i class="dot" style="background:${r.color}"></i><span>№${r.id}</span><div class="bar"><span style="width:${r.punctuality}%"></span></div><b class="percent">${r.punctuality}%</b></div>`).join("");
 $("routeTable").innerHTML=routes.map(r=>`<tr><td><b>${r.name}</b></td><td>${r.delay?`+${r.delay} мин`:"0 мин"}</td><td>${r.punctuality}%</td><td><span class="status ${r.delay>=5?"late":""}">${r.status}</span></td></tr>`).join("");
 const peak=Math.max(...series.map(x=>x.delay));txt("chartPeak",peak+" мин");
 $("delayChart").innerHTML=series.map(x=>`<div class="chartcol" title="${x.time}: ${x.delay} мин"><div class="chartbar" style="height:${Math.max(4,x.delay/peak*110)}px"></div><small>${x.time}</small></div>`).join("");
 window.stopsData=heat;$("stopsTable").innerHTML=heat.map(x=>`<tr><td><b>${x.stop}</b></td><td>№${x.route}</td><td>+${x.delay} мин</td><td><span class="status ${{high:"late",medium:"mid",low:""}[x.level]}">${{high:"Высокая",medium:"Средняя",low:"Низкая"}[x.level]}</span></td></tr>`).join("");
 $("heatmapList").innerHTML=heat.map(x=>`<div class="heatrow"><span>${x.stop}</span><b class="${x.level}">+${x.delay} мин</b></div>`).join("");
 lastData=[buses,stops];drawMap(buses,stops);
}
let map,markers,lastData;
const cssVar=n=>getComputedStyle(document.documentElement).getPropertyValue(n).trim();
function drawMap(buses,stops){
 if(!window.L){$("map").innerHTML="Для интерактивной карты требуется интернет.";return}
 if(!map){map=L.map("map").setView([61.254,73.405],12);L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{attribution:"© OpenStreetMap"}).addTo(map)}
 if(markers)map.removeLayer(markers);markers=L.layerGroup().addTo(map);
 buses.forEach(b=>{let icon=L.divIcon({className:"",html:'<div class="busmarker">▣</div>',iconSize:[29,29],iconAnchor:[14,14]});L.marker([b.lat,b.lng],{icon}).bindPopup(`<b>Автобус ${b.id}</b><br>Маршрут №${b.route}<br>Задержка: +${b.delay} мин`).addTo(markers)});
 stops.forEach(s=>L.circleMarker([s.lat,s.lng],{radius:6,color:s.delay>=10?cssVar("--red"):s.delay>=5?cssVar("--orange"):cssVar("--green"),fillOpacity:.9}).bindPopup(`${s.name}<br>Маршрут №${s.route}<br>+${s.delay} мин`).addTo(markers));
 setTimeout(()=>map.invalidateSize(),150);
}
$("exportBtn").onclick=()=>location.href="/api/export.csv";
$("searchInput").addEventListener("input",async e=>{if(location.hash!=="#routes")location.hash="#routes";let q=e.target.value.trim();let r=await api("/api/routes?search="+encodeURIComponent(q));$("routeTable").innerHTML=r.map(x=>`<tr><td>${x.name}</td><td>+${x.delay} мин</td><td>${x.punctuality}%</td><td>${x.status}</td></tr>`).join("");});
document.querySelectorAll(".switch button").forEach(b=>b.onclick=()=>{document.querySelectorAll(".switch button").forEach(x=>x.classList.remove("selected"));b.classList.add("selected")});
$("currentDate").textContent=new Date().toLocaleDateString("ru-RU");
load().catch(e=>{$("alertsList").textContent="Не удалось загрузить данные. Проверьте запуск сервера." ;console.error(e)});

function applyTheme(t){
 document.documentElement.setAttribute("data-theme",t);
 try{localStorage.setItem("theme",t)}catch(e){}
 $("themeLabel").textContent=t==="dark"?"Светлая тема":"Тёмная тема";
 $("themeToggle").setAttribute("aria-label",t==="dark"?"Включить светлую тему":"Включить тёмную тему");
 if(lastData&&window.L)drawMap(...lastData);
}
$("themeToggle").onclick=()=>applyTheme(document.documentElement.getAttribute("data-theme")==="dark"?"light":"dark");
applyTheme(document.documentElement.getAttribute("data-theme")==="dark"?"dark":"light");


(function(){
 const pages=["overview","stops","analytics","routes"];
 const links=[...document.querySelectorAll("nav a")];
 function show(){
  let h=location.hash.slice(1);
  const anchor=h==="mapSection";
  const page=anchor?"overview":(pages.includes(h)?h:"overview");
  document.querySelectorAll(".page").forEach(el=>{el.hidden=el.dataset.page!==page});
  links.forEach(a=>a.classList.toggle("active",a.getAttribute("href")==="#"+page));
  document.title="SurgutBus — "+({overview:"аналитика транспорта",routes:"маршруты",stops:"остановки",analytics:"аналитика"})[page];
  if(anchor){const el=$("mapSection");if(el)el.scrollIntoView({behavior:"smooth"})}else window.scrollTo(0,0);
  if(map)setTimeout(()=>map.invalidateSize(),50);
 }
 document.querySelector(".brand").addEventListener("click",e=>{e.preventDefault();location.hash="#overview"});
 window.addEventListener("hashchange",show);
 show();
})();
