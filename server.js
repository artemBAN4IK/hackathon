const express=require("express"),fs=require("fs"),path=require("path");
const app=express(),PORT=process.env.PORT||3000,DB=path.join(__dirname,"data","db.json");
app.use(express.json());app.use(express.static(path.join(__dirname,"public")));
const compareRoutes = require("./route-order");
const read = () => {
    const data = JSON.parse(fs.readFileSync(DB, "utf8"));
    data.routes.sort(compareRoutes);
    const order = new Map(data.routes.map((route, index) => [route.id, index]));
    data.stops.sort((a, b) => (order.get(a.route) ?? Infinity) - (order.get(b.route) ?? Infinity));
    return data;
};
const mode = process.env.TRANSPORT_SOURCE || "live";
if (!["live", "demo"].includes(mode)) throw new Error("TRANSPORT_SOURCE must be live or demo");
app.get("/api/health",(q,s)=>s.json({ok:true,service:"SurgutBus API",mode}));
if (mode === "live") {
    app.use("/api", require("./transport")());
    app.use("/api", (req, res) => res.status(404).json({ error: "Раздел недоступен для текущего источника данных" }));
}
app.get("/api/routes",(q,s)=>{let a=read().routes,term=(q.query.search||"").toLowerCase();s.json(a.filter(x=>String(x.id).includes(term)||x.name.toLowerCase().includes(term)))});
app.get("/api/stops",(q,s)=>{let a=read().stops,id=Number(q.query.route);s.json(id?a.filter(x=>x.route===id):a)});
app.get("/api/buses",(q,s)=>{let a=read().buses,id=Number(q.query.route);s.json(id?a.filter(x=>x.route===id):a)});
app.get("/api/alerts",(q,s)=>s.json(read().routes.filter(x=>x.delay>=5).map(x=>({id:x.id,title:x.name,delay:x.delay,message:x.delay>=10?"Задержка на нескольких остановках":"Небольшое отклонение",severity:x.delay>=10?"high":"medium"}))));
app.get("/api/stats",(q,s)=>{let d=read(),v=d.routes.map(x=>x.delay);s.json({activeBuses:d.buses.length,averageDelay:+(v.reduce((a,b)=>a+b,0)/v.length).toFixed(1),punctuality:Math.round(d.routes.reduce((a,x)=>a+x.punctuality,0)/d.routes.length),monitoredRoutes:d.routes.length,delayedRoutes:d.routes.filter(x=>x.delay>=5).length})});
app.get("/api/analytics/delays",(q,s)=>s.json(read().delaySeries));
app.get("/api/analytics/heatmap",(q,s)=>s.json(read().stops.map(x=>({stop:x.name,route:x.route,delay:x.delay,level:x.delay>=10?"high":x.delay>=5?"medium":"low"}))));
app.get("/api/export.csv",(q,s)=>{let rows=[["Маршрут","Задержка, мин","Пунктуальность, %","Статус"],...read().routes.map(x=>[x.name,x.delay,x.punctuality,x.status])];let csv="\uFEFF"+rows.map(r=>r.map(v=>`"${String(v).replace(/"/g,'""')}"`).join(";")).join("\n");s.setHeader("Content-Type","text/csv; charset=utf-8");s.setHeader("Content-Disposition",'attachment; filename="surgutbus-report.csv"');s.send(csv)});
app.listen(PORT,()=>console.log(`SurgutBus: http://localhost:${PORT}`));
