const $=id=>document.getElementById(id);
async function api(url){const r=await fetch(url);if(!r.ok)throw Error("API error");return r.json()}
function txt(id,v){$(id).textContent=v}
async function load(){
 const [st,routes,alerts,series,heat,buses,stops]=await Promise.all([api("/api/stats"),api("/api/routes"),api("/api/alerts"),api("/api/analytics/delays"),api("/api/analytics/heatmap"),api("/api/buses"),api("/api/stops")]);
 txt("activeBuses",st.activeBuses);txt("averageDelay",st.averageDelay);txt("punctuality",st.punctuality);txt("delayedRoutes",st.delayedRoutes);
 txt("heroBuses",st.activeBuses);txt("heroDelay",`±${st.averageDelay} мин`);txt("heroPunctuality",st.punctuality+"%");txt("alertCount",alerts.length);
 $("alertsList").innerHTML=alerts.map(a=>`<div class="alert"><i class="alertdot ${a.severity}"></i><div class="alertcontent"><div class="alerttitle"><span>${a.title}</span><b>+${a.delay} мин</b></div><p>${a.message}</p></div></div>`).join("")||'<p class="muted">Отклонений нет</p>';
 $("routesList").innerHTML=routes.map((r,i)=>`<div class="routeitem"><span>${i+1}</span><i class="dot" style="background:${r.color}"></i><span>№${r.id}</span><div class="bar"><span style="width:${r.punctuality}%"></span></div><b class="percent">${r.punctuality}%</b></div>`).join("");
 $("routeTable").innerHTML=routes.map(r=>`<tr><td><b>${r.name}</b></td><td>${r.delay?`+${r.delay} мин`:"0 мин"}</td><td>${r.punctuality}%</td><td><span class="status ${r.delay>=5?"late":""}">${r.status}</span></td></tr>`).join("");
 const peak=Math.max(...series.map(x=>x.delay));txt("chartPeak",peak+" мин");
 $("delayChart").innerHTML=series.map(x=>`<div class="chartcol" title="${x.time}: ${x.delay} мин"><div class="chartbar" style="height:${Math.max(4,x.delay/peak*110)}px"></div><small>${x.time}</small></div>`).join("");
 $("heatmapList").innerHTML=heat.map(x=>`<div class="heatrow"><span>${x.stop}</span><b class="${x.level}">+${x.delay} мин</b></div>`).join("");
 for (const stop of stops) {
  const row = $("stopsTable").insertRow();
  for (const value of [stop.name, `№${stop.route}`, `+${stop.delay} мин`]) row.insertCell().textContent = value;
 }
 lastData=[buses,stops];drawMap(buses,stops);
}
let demoMap, demoMarkers = [], lastData;
const cssVar=n=>getComputedStyle(document.documentElement).getPropertyValue(n).trim();
function drawMap(buses, stops) {
 const map = demoMap ??= createTransportMap();
 if (!map) return;
 demoMarkers.forEach(marker => marker.remove());
 demoMarkers = [];
 for (const bus of buses.filter(mapCoordinates)) {
  const content = document.createElement("div");
  content.textContent = `Автобус ${bus.id} · Маршрут №${bus.route} · Задержка: +${bus.delay} мин`;
  demoMarkers.push(map.marker(bus, content, { label: `Автобус ${bus.id}, маршрут №${bus.route}`, routeNumber: bus.route }));
 }
 for (const stop of stops.filter(mapCoordinates)) {
  const content = document.createElement("div");
  content.textContent = `${stop.name} · Маршрут №${stop.route} · +${stop.delay} мин`;
  const color = cssVar(stop.delay >= 10 ? "--red" : stop.delay >= 5 ? "--orange" : "--green");
  demoMarkers.push(map.marker(stop, content, { label: stop.name, color }));
 }
}
$("exportBtn").onclick=()=>location.href="/api/export.csv";
document.querySelectorAll(".switch button").forEach(b=>b.onclick=()=>{document.querySelectorAll(".switch button").forEach(x=>x.classList.remove("selected"));b.classList.add("selected")});
$("currentDate").textContent=new Date().toLocaleDateString("ru-RU");
const pageTitles = { overview: "аналитика транспорта", routes: "маршруты", stops: "остановки", search: "поиск остановок", analytics: "аналитика" };
function showPage() {
 const hash = location.hash.slice(1);
 const page = Object.hasOwn(pageTitles, hash) ? hash : "overview";
 document.querySelectorAll("[data-page]").forEach(section => {
  section.hidden = !section.dataset.page.split(" ").includes(page) ||
   (section.id === "liveAnalytics" && document.body.dataset.mode !== "live");
 });
 document.querySelectorAll(".sidebar nav a").forEach(link => {
  const active = link.hash === "#" + page;
  link.classList.toggle("active", active);
  if (active) link.setAttribute("aria-current", "page");
  else link.removeAttribute("aria-current");
 });
 document.title = "SurgutBus — " + pageTitles[page];
 if (hash === "mapSection") $("mapSection").scrollIntoView({ block: "start" });
 else window.scrollTo(0, 0);
}
window.addEventListener("hashchange", showPage);
$("searchInput").addEventListener("input", () => { if (location.hash !== "#routes") location.hash = "#routes"; });
showPage();
function initStopSearch() {
 const input = $("stopSearchInput");
 const results = $("stopSearchResults");
 const status = $("stopSearchStatus");
 const normalize = value => String(value ?? "").trim().toLocaleLowerCase("ru").replaceAll("ё", "е");
 let stations, pending;
 function render() {
  if (!stations) return;
  const query = normalize(input.value);
  const matches = stations.filter(stop => normalize(stop.name).includes(query))
   .sort((a,b) => a.name.localeCompare(b.name,"ru"));
  results.replaceChildren();
  for (const stop of matches) {
   const row = results.insertRow();
   row.insertCell().textContent = stop.name;
   row.insertCell().textContent = String(stop.description ?? "").trim() || "—";
  }
  status.textContent = matches.length ? `Найдено: ${matches.length}` : "Остановки не найдены.";
 }
 async function loadWhenVisible() {
  if (location.hash !== "#search" || stations || pending) return;
  status.textContent = "Загрузка остановок…";
  pending = true;
  try {
   stations = await api("/api/stops");
   render();
  } catch {
   status.textContent = "Не удалось загрузить остановки. Повторите поиск.";
  } finally {
   pending = false;
  }
 }
 input.addEventListener("input", () => { render(); loadWhenVisible(); });
 window.addEventListener("hashchange", loadWhenVisible);
 loadWhenVisible();
}
async function start() {
 const {mode} = await api("/api/health");
 document.body.dataset.mode = mode;
 initStopSearch();
 showPage();
 if (mode === "live") return Promise.all([loadLive(), loadPunctuality()]);
 $("searchInput").addEventListener("input",async e=>{let q=e.target.value.trim();let r=await api("/api/routes?search="+encodeURIComponent(q));$("routeTable").innerHTML=r.map(x=>`<tr><td>${x.name}</td><td>+${x.delay} мин</td><td>${x.punctuality}%</td><td>${x.status}</td></tr>`).join("");});
 return load();
}
start().catch(e=>{$("alertsList").textContent="Не удалось загрузить данные. Проверьте запуск сервера.";console.error(e)});

function applyTheme(t){
 document.documentElement.setAttribute("data-theme",t);
 try{localStorage.setItem("theme",t)}catch(e){}
 $("themeLabel").textContent=t==="dark"?"Светлая тема":"Тёмная тема";
 $("themeToggle").setAttribute("aria-label",t==="dark"?"Включить светлую тему":"Включить тёмную тему");
 if(lastData&&demoMap)drawMap(...lastData);
}
$("themeToggle").onclick=()=>applyTheme(document.documentElement.getAttribute("data-theme")==="dark"?"light":"dark");
applyTheme(document.documentElement.getAttribute("data-theme")==="dark"?"dark":"light");
