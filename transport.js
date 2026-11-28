const express = require("express");
const compareRoutes = require("./route-order");
const punctuality = require("./punctuality");

const portalUrl = "https://bus.admsurgut.ru/php/apiRequest.php";
// Public guest token shipped by the city's transport portal.
const portalGuestToken = "11111111-50b3-4fec-b922-8a50a1d38366";
const retryableStatus = new Set([502, 503, 504]);

function transportRouter() {
    const router = express.Router();
    const baseUrl = process.env.SMART_TRANSPORT_BASE_URL;
    const token = process.env.SMART_TRANSPORT_TOKEN || (!baseUrl && portalGuestToken);
    const region = Number(process.env.SMART_TRANSPORT_REGION_ID || 86002);

    async function call(command, data) {
        if (!token || !Number.isSafeInteger(region) || region < 1) {
            throw new Error("Invalid SmartTransport configuration");
        }
        const url = baseUrl ? `${baseUrl.replace(/\/+$/, "")}/${command}` : `${portalUrl}?${command}`;
        const options = {
            method: "POST",
            headers: { "Content-Type": baseUrl ? "application/json" : "text/plain;charset=UTF-8" },
            body: JSON.stringify({ t: token, ct: 26, cd: command, reg: region, w: -1, data })
        };
        const request = () => fetch(url, { ...options, signal: AbortSignal.timeout(8000) });
        let response;
        try {
            response = await request();
        } catch (error) {
            if (error.name !== "TimeoutError" && !error.cause?.code) throw error;
        }
        if (!response || retryableStatus.has(response.status)) {
            await response?.body?.cancel();
            await new Promise(resolve => setTimeout(resolve, 300));
            response = await request();
        }
        if (!response.ok) throw new Error(`SmartTransport HTTP ${response.status}`);
        const result = await response.json();
        if (result.r !== "ok") throw new Error(`SmartTransport status: ${result.r}`);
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
                console.warn("SmartTransport request failed", path, error.cause?.code || error.message);
                res.status(502).json({ error: "Данные транспортного портала недоступны" });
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
    endpoint("/routes/:id", async req => {
        const data = await call("getRouteById.php", { id: Number(req.params.id) });
        return Array.isArray(data) ? data[0] ?? null : data;
    });
    router.get("/buses", (req, res, next) => {
        if (!id(req.query.route)) return res.status(400).json({ error: "Укажите ID маршрута" });
        next();
    });
    endpoint("/buses", async req => {
        const data = await call("getVehiclesAnimation.php", { rids: String(req.query.route) });
        return list(data?.anims ?? data);
    });
    endpoint("/stops/:id/forecast", async req => {
        return list(await call("getStationForecasts.php", { sid: Number(req.params.id) }));
    });
    const report = punctuality(call);
    router.get("/analytics/punctuality", (req, res, next) => {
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
    return router;
}

module.exports = transportRouter;
