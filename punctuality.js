const cityClock = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Yekaterinburg", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit"
});
const clock = timestamp => cityClock.format(timestamp);
const distance = (bus, stop) => Math.hypot((bus.lat - stop.lat) * 111200,
    (bus.lng - stop.lng) * 111200 * Math.cos(stop.lat * Math.PI / 180));
const searchWindow = 20 * 60;
const arrivalRadius = 45;

function scheduleSeconds(time) {
    if (time && typeof time === "object") {
        const { hours, minutes, seconds = 0 } = time;
        if (![hours, minutes, seconds].every(Number.isInteger)) return null;
        time = [hours, minutes, seconds].map(part => String(part).padStart(2, "0")).join(":");
    }
    const match = typeof time === "string" && time.match(/(?:^|T)(\d{1,2}):([0-5]\d)(?::([0-5]\d))?(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/);
    if (!match || Number(match[1]) >= 24) return null;
    return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] || 0);
}

function punctuality(call) {
    const routes = new Map();
    const schedules = new Map();
    let timer;
    let day;

    async function plan(route, job, timestamp) {
        const date = clock(timestamp).slice(0, 10);
        const key = [date, route.id, job.stop.id, job.subrouteId].join(":");
        let entry = schedules.get(key);
        if (!entry || entry.expires < Date.now()) {
            entry = { expires: Date.now() + 300000 };
            entry.request = (async () => {
                const data = { sid: job.stop.id, rid: route.id, date: new Date(timestamp).toISOString() };
                const readTimes = rows => rows.map(row => scheduleSeconds(row.time)).filter(time => time !== null);
                const rows = await call("getStationSchedules.php", data).catch(() => []);
                const times = Array.isArray(rows) ? readTimes(rows.filter(row =>
                    row.subroute == null || Number(row.subroute.id) === job.subrouteId)) : [];
                if (times.length || !job.routeType) return times;

                const full = await call("getStationSchedulesFull.php", {
                    ...data, rnum: route.number, rtype: job.routeType
                }).catch(() => null);
                if (full?.type !== "byTrips" || !Array.isArray(full.points)) return [];
                return readTimes(full.points.filter(point =>
                    Number(point.stationId) === job.stop.id && Number(point.subroute?.id) === job.subrouteId &&
                    point.ord !== 1
                ));
            })();
            schedules.set(key, entry);
        }
        const times = await entry.request;
        if (!times.length) return { status: "noSchedule" };
        const actual = scheduleSeconds(clock(timestamp).slice(11));
        const candidates = times.filter(time => actual - time >= -120 && actual - time <= searchWindow);
        if (candidates.length !== 1) return { status: "unmatched" };
        return { status: "matched", delaySeconds: actual - candidates[0] };
    }

    async function sample(route) {
        try {
            route.geometry ||= await call("getRouteById.php", { id: route.id });
            const geometry = Array.isArray(route.geometry) ? route.geometry[0] : route.geometry;
            if (!geometry?.subroutes) throw new Error("Missing route geometry");
            route.number = geometry.number;
            route.stops = [...new Map(geometry.subroutes.flatMap(subroute => subroute.stations ?? [])
                .map(stop => [stop.id, { id: stop.id, name: stop.name }])).values()];
            const result = await call("getVehiclesAnimation.php", { rids: String(route.id) });
            const buses = result?.anims ?? result;
            if (!Array.isArray(buses)) throw new Error("Missing GPS data");
            const now = Date.now();
            const previous = route.previous;
            route.previous = new Map();
            const jobs = [];
            const activeBuses = [];
            for (const bus of buses) {
                if (!bus.deviceCode || !Number.isFinite(bus.lat) || !Number.isFinite(bus.lng)) continue;
                const navTime = String(bus.navTime ?? "");
                const timestamp = Date.parse(/T\d\d:\d\d:\d\d(?:\.\d+)?$/.test(navTime) ? navTime + "Z" : navTime);
                if (!Number.isFinite(timestamp) || now - timestamp > 90000 || timestamp - now > 15000) continue;
                route.previous.set(bus.deviceCode, { bus, timestamp });
                const subroute = geometry.subroutes.find(item => item.id === bus.srid);
                if (!subroute) continue;
                activeBuses.push({ bus, subroute });
                const nearest = (subroute?.stations ?? []).map(stop => ({ stop, meters: distance(bus, stop) }))
                    .filter(item => item.meters <= arrivalRadius).sort((a, b) => a.meters - b.meters)[0];
                if (!nearest) continue;
                const { stop } = nearest;
                const key = bus.deviceCode + ":" + stop.id;
                const last = previous.get(bus.deviceCode);
                if (!last || last.bus.srid !== bus.srid || timestamp <= last.timestamp ||
                    timestamp - last.timestamp > 90000 || distance(last.bus, stop) <= arrivalRadius ||
                    route.lastArrival.get(key) >= timestamp - 180000) continue;
                route.lastArrival.set(key, timestamp);
                jobs.push({ stop, timestamp, kind: "arrival", subrouteId: subroute.id, routeType: bus.rtype });
            }
            const predictedJobs = await Promise.all(activeBuses.slice(0, 4).map(async ({ bus, subroute }) => {
                const rows = await call("getVehicleForecasts.php", { deviceCode: bus.deviceCode }).catch(() => null);
                if (!Array.isArray(rows)) return [];
                const stations = new Map((subroute.stations ?? []).map(stop => [stop.id, stop]));
                return rows.filter(row => stations.has(Number(row.stid)) && Number.isFinite(row.arrt) &&
                    row.arrt > 0 && row.arrt <= 1800)
                    .sort((a, b) => a.arrt - b.arrt).slice(0, 3).map(row => ({
                        stop: stations.get(Number(row.stid)), timestamp: now + row.arrt * 1000,
                        kind: "forecast", subrouteId: subroute.id, routeType: bus.rtype
                    }));
            }));
            jobs.push(...predictedJobs.flat());
            const entries = await Promise.all(jobs.map(async job => {
                const { timestamp } = job;
                if (clock(timestamp).slice(0, 10) !== day) return null;
                return { routeId: route.id, stopId: job.stop.id, timestamp, hour: Number(clock(timestamp).slice(11, 13)),
                    kind: job.kind, ...await plan(route, job, timestamp) };
            }));
            route.observed.push(...entries.filter(entry => entry?.kind === "arrival"));
            route.predicted = entries.filter(entry => entry?.kind === "forecast");
            route.activeBuses = activeBuses.length;
            route.updated = Date.now();
            route.error = false;
        } catch {
            route.error = true;
            route.predicted = [];
        }
    }

    function refresh(route) {
        route.pending ||= sample(route).finally(() => { route.pending = undefined; });
        return route.pending;
    }

    function tick() {
        const date = clock(Date.now()).slice(0, 10);
        if (date !== day) {
            day = date;
            schedules.clear();
            for (const route of routes.values()) {
                route.observed = [];
                route.predicted = [];
                route.lastArrival.clear();
            }
        }
        for (const route of routes.values()) {
            if (Date.now() - route.requested < 600000) refresh(route);
        }
    }

    return async ids => {
        for (const id of ids) {
            if (!routes.has(id) && routes.size >= 38) {
                const oldest = [...routes.values()].sort((a, b) => a.requested - b.requested).find(route => !route.pending);
                if (!oldest) continue;
                routes.delete(oldest.id);
            }
            if (!routes.has(id)) routes.set(id, { id, stops: [], observed: [], predicted: [], previous: new Map(), lastArrival: new Map() });
            routes.get(id).requested = Date.now();
        }
        if (!timer) timer = setInterval(tick, 20000).unref();
        if (!day) tick();
        const selected = ids.map(id => routes.get(id)).filter(Boolean);
        await Promise.all(selected.filter(route => !route.updated || Date.now() - route.updated > 25000).map(refresh));
        return { date: day, routes: selected.map(route => ({
            id: route.id, number: route.number, stops: route.stops, updated: route.updated, error: route.error,
            activeBuses: route.activeBuses,
            observations: [...route.observed, ...route.predicted]
        })) };
    };
}

module.exports = punctuality;
