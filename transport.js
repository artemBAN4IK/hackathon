const express = require("express");
const compareRoutes = require("./route-order");
const punctuality = require("./punctuality");
const analyticsHistory = require("./analytics-history");

const portalUrl = "https://bus.admsurgut.ru/php/apiRequest.php";
// Public guest token shipped by the city's transport portal.
const portalGuestToken = "11111111-50b3-4fec-b922-8a50a1d38366";
const retryableStatus = new Set([502, 503, 504]);
const serviceDate = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Yekaterinburg", year: "numeric", month: "2-digit", day: "2-digit"
});

const normalizeStopName = value => String(value ?? "").trim().toLocaleLowerCase("ru").replaceAll("ё", "е");

function transportRouter() {
    const router = express.Router();
    const baseUrl = process.env.SMART_TRANSPORT_BASE_URL;
    const staticToken = process.env.SMART_TRANSPORT_TOKEN;
    const user = process.env.SMART_TRANSPORT_USER;
    const pass = process.env.SMART_TRANSPORT_PASSWORD;
    const useLogin = !staticToken && Boolean(user && pass);
    const guestToken = baseUrl ? "" : portalGuestToken;
    const region = Number(process.env.SMART_TRANSPORT_REGION_ID || 86002);
    let sessionToken;
    let loginRequest;

    function redact(value) {
        if (typeof value !== "string") return null;
        for (const secret of [user, pass, staticToken, sessionToken, guestToken]) {
            if (secret) value = value.replaceAll(secret, "[скрыто]");
        }
        return value.slice(0, 400);
    }

    function upstreamError(command, result) {
        const upstream = { command, status: redact(result.r), reason: redact(result.reason), message: redact(result.message) };
        console.warn("SmartTransport rejected command", upstream);
        return Object.assign(new Error("SmartTransport rejected " + command), { upstream });
    }

    async function requestCommand(ct, command, token, data) {
        if (!Number.isSafeInteger(region) || region < 1) {
            throw new Error("Invalid SmartTransport region");
        }
        const url = baseUrl ? `${baseUrl.replace(/\/+$/, "")}/${command}` : `${portalUrl}?${command}`;
        const options = {
            method: "POST",
            headers: { "Content-Type": baseUrl ? "application/json" : "text/plain;charset=UTF-8" },
            body: JSON.stringify({ t: token, ct, cd: command, reg: region, ...(ct === 26 ? { w: -1 } : {}), data })
        };
        const request = () => fetch(url, { ...options, signal: AbortSignal.timeout(8000),
            ...(ct === 0 ? { redirect: "error" } : {}) });
        let response;
        try {
            response = await request();
        } catch (error) {
            if (ct === 0 || (error.name !== "TimeoutError" && !error.cause?.code)) throw error;
        }
        if (ct !== 0 && (!response || retryableStatus.has(response.status))) {
            await response?.body?.cancel();
            await new Promise(resolve => setTimeout(resolve, 300));
            response = await request();
        }
        if (!response.ok) throw new Error(`SmartTransport HTTP ${response.status}`);
        return response.json().catch(() => { throw new Error("Invalid SmartTransport JSON response"); });
    }

    function getToken() {
        if (staticToken) return staticToken;
        if (Boolean(user) !== Boolean(pass)) throw new Error("Incomplete SmartTransport credentials");
        if (!useLogin) {
            if (!guestToken) throw new Error("Missing SmartTransport token");
            return guestToken;
        }
        if (sessionToken) return sessionToken;
        loginRequest ??= requestCommand(0, "login", guestToken, { user, pass }).then(result => {
            if (result.r !== "ok") throw upstreamError("login", result);
            if (typeof result.data?.token !== "string" || !result.data.token) {
                throw new Error("SmartTransport login failed");
            }
            sessionToken = result.data.token;
            return sessionToken;
        }).finally(() => { loginRequest = undefined; });
        return loginRequest;
    }

    async function call(command, data) {
        const token = await getToken();
        let result = await requestCommand(26, command, token, data);
        if (result.r === "no auth" && useLogin) {
            if (sessionToken === token) sessionToken = undefined;
            result = await requestCommand(26, command, await getToken(), data);
        }
        if (result.r !== "ok") throw upstreamError(command, result);
        return result.data;
    }

    function list(value) {
        if (!Array.isArray(value)) throw new Error("Unexpected SmartTransport response");
        return value;
    }

    function endpoint(path, handler) {
        router.get(path, async (req, res) => {
            try {
                res.json(await handler(req));
            } catch (error) {
                if (!error.upstream) console.warn("SmartTransport request failed", path, redact(error.cause?.code || error.message));
                res.status(502).json({ error: "Данные транспортного портала недоступны", upstream: error.upstream });
            }
        });
    }

    function id(value) {
        return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0;
    }

    router.param("id", (req, res, next, value) => {
        if (!id(value)) return res.status(400).json({ error: "Некорректный идентификатор" });
        next();
    });
    let routeCatalog;
    let catalogExpires = 0;
    let catalogRequest;
    endpoint("/routes", async req => {
        if (Date.now() >= catalogExpires) {
            catalogRequest ||= call("getRoutes.php", {}).then(data => {
                routeCatalog = list(data).sort(compareRoutes);
                catalogExpires = Date.now() + 300000;
            }).finally(() => { catalogRequest = undefined; });
            await catalogRequest;
        }
        const query = String(req.query.search || "").trim().toLowerCase();
        return routeCatalog.filter(route =>
            [route.number, route.name, route.fromStation, route.toStation].some(
                value => String(value ?? "").toLowerCase().includes(query)
            )
        );
    });
    async function getRoute(id) {
        const data = await call("getRouteById.php", { id });
        return Array.isArray(data) ? data[0] ?? null : data;
    }
    endpoint("/routes/:id", req => getRoute(Number(req.params.id)));
    router.get("/buses", (req, res, next) => {
        const raw = req.query.routes ?? req.query.route;
        const ids = typeof raw === "string" ? raw.split(",") : [];
        if (!ids.length || ids.length > 100 || !ids.every(id)) {
            return res.status(400).json({ error: "Укажите ID маршрутов через запятую" });
        }
        req.busRoutes = [...new Set(ids)].join(",");
        next();
    });
    endpoint("/buses", async req => {
        const data = await call("getVehiclesAnimation.php", { rids: req.busRoutes });
        return list(data?.anims ?? data);
    });
    let stopCatalog;
    let stopCatalogExpires = 0;
    let stopCatalogRequest;
    endpoint("/stops", async req => {
        if (Date.now() >= stopCatalogExpires) {
            stopCatalogRequest ??= call("getStations.php", {}).then(data => {
                stopCatalog = list(data);
                stopCatalogExpires = Date.now() + 300000;
            }).finally(() => { stopCatalogRequest = undefined; });
            await stopCatalogRequest;
        }
        const query = normalizeStopName(req.query.search);
        return stopCatalog.filter(stop => normalizeStopName(stop.name).includes(query));
    });
    endpoint("/stops/:id/forecast", async req => {
        return list(await call("getStationForecasts.php", { sid: Number(req.params.id) }));
    });
    const stationSchedules = {
        standard: async data => list(await call("getStationSchedules.php", data)),
        full: data => call("getStationSchedulesFull.php", data)
    };
    router.get("/stops/:id/schedules", (req, res, next) => {
        const { route, date = serviceDate.format(Date.now()), source = "auto" } = req.query;
        if (!id(route)) return res.status(400).json({ error: "Укажите внутренний ID маршрута в параметре route" });
        if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            return res.status(400).json({ error: "Укажите дату в формате ГГГГ-ММ-ДД" });
        }
        const stamp = new Date(date + "T12:00:00Z");
        if (!Number.isFinite(stamp.getTime()) || stamp.toISOString().slice(0, 10) !== date) {
            return res.status(400).json({ error: "Некорректная дата расписания" });
        }
        if (!["auto", "standard", "full"].includes(source)) {
            return res.status(400).json({ error: "Допустимые источники расписания: auto, standard, full" });
        }
        req.scheduleQuery = { sid: Number(req.params.id), rid: Number(route), date: stamp.toISOString(), source };
        next();
    });
    endpoint("/stops/:id/schedules", async req => {
        const { source, ...data } = req.scheduleQuery;
        if (source !== "full") {
            const points = await stationSchedules.standard(data);
            if (source === "standard" || points.length) return { source: "standard", points };
        }
        const route = await getRoute(data.rid);
        if (!route || !route.type || route.number == null) throw new Error("Missing SmartTransport route or vehicle type");
        const result = await stationSchedules.full({ ...data, rnum: String(route.number), rtype: route.type });
        return { source: "full", ...result };
    });
    const history = analyticsHistory();
    const report = punctuality(call, stationSchedules, history);
    router.use(["/analytics/punctuality", "/analytics/history"], (req, res, next) => {
        const routes = typeof req.query.routes === "string" ? req.query.routes.split(",") : [];
        if (!routes.length || routes.length > 3 || !routes.every(id)) {
            return res.status(400).json({ error: "Укажите от одного до трёх ID маршрутов" });
        }
        req.routeIds = [...new Set(routes.map(Number))];
        next();
    });
    endpoint("/analytics/punctuality", async req => {
        const data = await report(req.routeIds);
        data.routes.sort(compareRoutes);
        return data;
    });
    router.get("/analytics/history", (req, res, next) => {
        const { month = serviceDate.format(Date.now()).slice(0, 7), days = "all",
            stop, from = "0", to = "23" } = req.query;
        if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
            !["all", "weekdays", "weekends"].includes(days) || (stop != null && !id(stop)) ||
            typeof from !== "string" || typeof to !== "string" || !/^\d{1,2}$/.test(from) ||
            !/^\d{1,2}$/.test(to) || Number(to) > 23 || Number(from) > Number(to)) {
            return res.status(400).json({ error: "Некорректные параметры фильтра аналитики" });
        }
        req.historyFilters = { month, days, stopId: Number(stop) || null, firstHour: Number(from), lastHour: Number(to) };
        next();
    });
    endpoint("/analytics/history", req => history.report(req.routeIds, req.historyFilters));
    return router;
}

module.exports = transportRouter;
