const localSchedule = require("./data/local-schedule.json");
const estimateStopTimes = require("./schedule-estimates");
const cityClock = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Yekaterinburg", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit"
});
const clock = timestamp => cityClock.format(timestamp);
const distance = (bus, stop) => Math.hypot((bus.lat - stop.lat) * 111200,
    (bus.lng - stop.lng) * 111200 * Math.cos(stop.lat * Math.PI / 180));
const searchWindow = 20 * 60;
const arrivalRadius = 45;
const forecastInterval = 5 * 60 * 1000;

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

function punctuality(call, stationSchedules, history) {
    const routes = new Map();
    const schedules = new Map();
    const fullSchedules = new Map();
    const standardSchedules = new Map();
    const controlScans = new Map();
    let scanQueue = Promise.resolve();
    let timer;
    let day;
    const localTimes = new Map(localSchedule.map(rule => {
        const start = scheduleSeconds(rule.start);
        const end = scheduleSeconds(rule.end);
        const step = rule.intervalMinutes * 60;
        if (start == null || end == null || start > end || !Number.isSafeInteger(step) || step < 60) {
            throw new Error("Invalid time range in data/local-schedule.json");
        }
        const times = [];
        for (let time = start; time <= end; time += step) times.push(time);
        return [[rule.routeId, rule.stopId, rule.subrouteId].join(":"), times];
    }));

    function matchSchedule(times, timestamp, scheduleSource) {
        if (!times.length) return { status: "noSchedule" };
        const actual = scheduleSeconds(clock(timestamp).slice(11));
        const candidates = times.filter(time => actual - time >= -120 && actual - time <= searchWindow);
        if (candidates.length !== 1) return { status: "unmatched", scheduleSource };
        return { status: "matched", scheduleSource, plannedSeconds: candidates[0], delaySeconds: actual - candidates[0] };
    }

    function fullSchedule(route, stopId, routeType, timestamp) {
        const date = clock(timestamp).slice(0, 10);
        const key = [date, route.id, stopId, routeType].join(":");
        let cached = fullSchedules.get(key);
        if (!cached || cached.expires <= Date.now()) {
            cached = { expires: Date.now() + 3600000 };
            cached.request = stationSchedules.full({
                sid: stopId, rid: route.id, date: new Date(timestamp).toISOString(), rnum: route.number, rtype: routeType
            }).catch(() => {
                cached.expires = Date.now() + 60000;
                return null;
            });
            fullSchedules.set(key, cached);
        }
        return cached.request;
    }

    function standardSchedule(route, stopId, timestamp) {
        const date = clock(timestamp).slice(0, 10);
        const key = [date, route.id, stopId].join(":");
        let cached = standardSchedules.get(key);
        if (!cached || cached.expires <= Date.now()) {
            cached = { expires: Date.now() + 3600000 };
            cached.request = stationSchedules.standard({
                sid: stopId, rid: route.id, date: new Date(timestamp).toISOString()
            }).catch(() => {
                cached.expires = Date.now() + 60000;
                return null;
            });
            standardSchedules.set(key, cached);
        }
        return cached.request;
    }

    function startControlScan(route, subroute, routeType, timestamp) {
        if (!subroute.stations?.length) return;
        const date = clock(timestamp).slice(0, 10);
        const key = [date, route.id, subroute.id].join(":");
        const previous = controlScans.get(key);
        if (previous?.pending || previous?.expires > Date.now()) return;
        const scan = {
            pending: true, estimates: previous?.estimates ?? new Map(),
            planned: new Map(previous?.planned), expires: 0
        };
        controlScans.set(key, scan);
        scanQueue = scanQueue.then(async () => {
            const ids = [...new Set(subroute.stations.map(stop => stop.id))];
            const points = new Map();
            let failures = 0;
            for (let index = 0; index < ids.length; index += 3) {
                if (day !== date || routes.get(route.id) !== route) return;
                await Promise.all(ids.slice(index, index + 3).map(async stopId => {
                    const full = routeType ? await fullSchedule(route, stopId, routeType, timestamp) : null;
                    const controlPoints = full?.type === "byTrips" && Array.isArray(full.points) ?
                        full.points.filter(point => Number(point.stationId) === stopId &&
                            Number(point.subroute?.id) === subroute.id) : [];
                    points.set(stopId, controlPoints);

                    const standard = controlPoints.length ? null : await standardSchedule(route, stopId, timestamp);
                    if ((routeType && full == null) || (full == null && standard == null)) failures++;
                    if (full == null && standard == null) return;
                    const rows = controlPoints.length ? controlPoints : (standard ?? []).filter(point =>
                        (point.stationId == null || Number(point.stationId) === stopId) &&
                        (point.subroute?.id == null || Number(point.subroute.id) === subroute.id));
                    scan.planned.set(stopId, rows.flatMap(point => {
                        const seconds = scheduleSeconds(point.time);
                        if (seconds == null) return [];
                        const order = Number(point.ord);
                        const kind = order === 1 ? "departure" : order > 1 ? "arrival" : "scheduled";
                        const tripId = Number(point.scheduleElementId);
                        return [{
                            stopId, seconds, kind, subrouteId: point.subroute?.id ?? null,
                            tripId: Number.isSafeInteger(tripId) && tripId > 0 ? tripId : null
                        }];
                    }));
                }));
            }
            if (!failures) {
                scan.estimates = estimateStopTimes(subroute.stations, points, scheduleSeconds, distance);
                if (scan.estimates.size) route.historyDirty = true;
            }
            scan.expires = Date.now() + (failures ? 300000 : 3600000);
        }).catch(() => {
            scan.expires = Date.now() + 300000;
        }).finally(() => {
            scan.pending = false;
        });
    }

    async function plan(route, job, timestamp) {
        const date = clock(timestamp).slice(0, 10);
        const stopKey = [route.id, job.stop.id, job.subrouteId].join(":");
        const key = date + ":" + stopKey;
        let entry = schedules.get(key);
        if (!entry || entry.expires < Date.now()) {
            entry = { expires: Date.now() + 300000 };
            entry.request = (async () => {
                const readTimes = rows => rows.map(row => scheduleSeconds(row.time)).filter(time => time !== null);
                const rows = await standardSchedule(route, job.stop.id, timestamp);
                const times = Array.isArray(rows) ? readTimes(rows.filter(row =>
                    row.subroute == null || Number(row.subroute.id) === job.subrouteId)) : [];
                if (times.length || !job.routeType) return times;

                const full = await fullSchedule(route, job.stop.id, job.routeType, timestamp);
                if (full?.type !== "byTrips" || !Array.isArray(full.points)) return [];
                return readTimes(full.points.filter(point =>
                    Number(point.stationId) === job.stop.id && Number(point.subroute?.id) === job.subrouteId &&
                    Number(point.ord) > 1
                ));
            })();
            schedules.set(key, entry);
        }
        const times = await entry.request;
        if (times.length) return matchSchedule(times, timestamp, "api");
        startControlScan(route, job.subroute, job.routeType, timestamp);
        return matchSchedule(localTimes.get(stopKey) ?? [], timestamp, "local");
    }

    function withEstimate(entry) {
        if (entry.scheduleSource === "api") return entry;
        const date = clock(entry.timestamp).slice(0, 10);
        const key = [date, entry.routeId, entry.subrouteId].join(":");
        const estimate = controlScans.get(key)?.estimates.get(entry.stopId);
        if (!estimate) return entry;
        const { delaySeconds, plannedSeconds, ...observation } = entry;
        return { ...observation, ...matchSchedule(estimate.times, entry.timestamp, "estimated"), scheduleAnchors: estimate.anchors };
    }

    async function sample(route) {
        try {
            const sampleDay = day;
            if (route.historyDay !== sampleDay) {
                const saved = await history.read(sampleDay, route.id);
                if (day !== sampleDay) return;
                route.observed = saved;
                route.historyDay = sampleDay;
            }
            route.geometry ||= await call("getRouteById.php", { id: route.id });
            const geometry = Array.isArray(route.geometry) ? route.geometry[0] : route.geometry;
            if (!geometry?.subroutes) throw new Error("Missing route geometry");
            route.number = geometry.number;
            const subroutes = geometry.subroutes;
            for (const subroute of subroutes) {
                startControlScan(route, subroute, geometry.type, Date.now());
            }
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
                jobs.push({ stop, timestamp, kind: "arrival", subroute, subrouteId: subroute.id, routeType: bus.rtype });
            }
            const updateForecasts = activeBuses.length > 0 && now >= (route.nextForecastAt ?? 0);
            if (updateForecasts) {
                route.nextForecastAt = now + forecastInterval;
                const predictedJobs = await Promise.all(activeBuses.slice(0, 4).map(async ({ bus, subroute }) => {
                    const rows = await call("getVehicleForecasts.php", { deviceCode: bus.deviceCode }).catch(() => null);
                    if (!Array.isArray(rows)) return [];
                    const stations = new Map((subroute.stations ?? []).map(stop => [stop.id, stop]));
                    return rows.filter(row => stations.has(Number(row.stid)) && Number.isFinite(row.arrt) &&
                        row.arrt > 0 && row.arrt <= 1800)
                        .sort((a, b) => a.arrt - b.arrt).slice(0, 3).map(row => ({
                            stop: stations.get(Number(row.stid)), timestamp: now + row.arrt * 1000,
                            kind: "forecast", subroute, subrouteId: subroute.id, routeType: bus.rtype
                        }));
                }));
                jobs.push(...predictedJobs.flat());
            }
            const entries = await Promise.all(jobs.map(async job => {
                const { timestamp } = job;
                if (clock(timestamp).slice(0, 10) !== day) return null;
                return { routeId: route.id, stopId: job.stop.id, stopName: job.stop.name, timestamp,
                    hour: Number(clock(timestamp).slice(11, 13)), date: sampleDay,
                    kind: job.kind, subrouteId: job.subrouteId, ...await plan(route, job, timestamp) };
            }));
            if (day !== sampleDay) return;
            const arrivals = entries.filter(entry => entry?.kind === "arrival");
            route.observed.push(...arrivals);
            if (arrivals.length) route.historyDirty = true;
            if (route.historyDirty && route.observed.length) {
                route.historyDirty = false;
                try {
                    await history.save(sampleDay, route.id, route.observed.map(withEstimate));
                } catch (error) {
                    route.historyDirty = true;
                    console.warn("Could not persist arrival history", route.id, error.code || error.name);
                }
            }
            if (updateForecasts) route.predicted = entries.filter(entry => entry?.kind === "forecast");
            if (!activeBuses.length) {
                route.predicted = [];
                route.nextForecastAt = undefined;
            }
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
            fullSchedules.clear();
            standardSchedules.clear();
            controlScans.clear();
            for (const route of routes.values()) {
                route.observed = [];
                route.historyDirty = false;
                route.predicted = [];
                route.nextForecastAt = undefined;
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
        return { date: day, routes: selected.map(route => {
            const geometry = Array.isArray(route.geometry) ? route.geometry[0] : route.geometry;
            const scans = (geometry?.subroutes ?? []).map(subroute => controlScans.get([day, route.id, subroute.id].join(":")));
            const estimatedStops = new Set(scans.flatMap(scan => scan ? [...scan.estimates.keys()] : []));
            const planned = new Map();
            for (const scan of scans) {
                for (const rows of scan?.planned.values() ?? []) {
                    for (const item of rows) {
                        const key = [item.stopId, item.seconds, item.kind, item.subrouteId, item.tripId].join(":");
                        planned.set(key, item);
                    }
                }
            }
            return {
                id: route.id, number: route.number, stops: route.stops, updated: route.updated, error: route.error,
                activeBuses: route.activeBuses, estimatedStops: estimatedStops.size,
                scanningSchedule: scans.some(scan => scan?.pending),
                planned: [...planned.values()],
                observations: [...route.observed, ...route.predicted.filter(entry => entry.timestamp > Date.now())].map(withEstimate)
            };
        }) };
    };
}

module.exports = punctuality;
