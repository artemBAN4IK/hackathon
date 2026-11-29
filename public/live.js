async function loadLive() {
    for (const selector of [".hero-cards", ".stats", "#analytics", ".alerts", ".map-panel .legend", "#stopHeatmap"]) {
        document.querySelector(selector).style.display = "none";
    }
    document.querySelector(".mapgrid").style.gridTemplateColumns = "1fr";
    document.querySelector(".sidebottom small").textContent = "Данные транспортного портала";
    document.querySelector(".sidebottom > span").style.display = "none";
    document.querySelector(".online").style.display = "none";
    document.querySelector(".hero-copy p").textContent = "Выберите маршрут, чтобы увидеть автобусы и прогноз прибытия по остановкам.";
    document.querySelector("#routes h2").textContent = "Маршруты Сургута";
    $("chooseRoute").hidden = false;
    $("stopDetailHeading").textContent = "Прогноз";
    $("exportBtn").hidden = true;
    $("searchInput").placeholder = "Номер маршрута или конечная остановка";
    const routeHeaders = document.querySelectorAll("#routes th");
    ["Маршрут", "Откуда", "Куда"].forEach((label, index) => {
        routeHeaders[index].textContent = label;
    });
    routeHeaders[3].remove();

    $("mapSection").dataset.page = "overview stops routes";
    $("routeControls").hidden = false;
    showPage();

    const hint = document.querySelector(".map-panel .hint");
    hint.setAttribute("role", "status");
    hint.textContent = "Загрузка маршрутов…";
    let routes;
    try {
        routes = await api("/api/routes");
    } catch {
        hint.textContent = "Маршруты недоступны. Обновите страницу, чтобы повторить запрос.";
        stopMessage("Список маршрутов недоступен. Обновите страницу, чтобы повторить запрос.");
        return;
    }
    const liveMap = createTransportMap();
    let stopMarkers = [], selection, focus, poll;
    const busMarkers = new Map();
    const selected = new Map();
    const routeDetails = new Map();
    const selectionStatus = $("routeSelectionStatus");
    const buttons = new Map();
    $("routeMapButton").hidden = !liveMap;
    $("routeMapButton").onclick = () => $("mapSection").scrollIntoView({ block: "start" });
    $("clearRoutes").onclick = () => {
        selected.clear();
        updateSelection();
    };
    $("routeSort").addEventListener("change", renderRoutes);
    const minutesFormat = new Intl.NumberFormat("ru-RU", { style: "unit", unit: "minute", unitDisplay: "long" });
    const routeOrder = new Intl.Collator("ru", { numeric: true });
    const inlineForecast = document.createElement("div");
    inlineForecast.className = "stop-inline-forecast";
    inlineForecast.hidden = true;
    $("stopsPanel").querySelector(".heading").after(inlineForecast);
    let selectedInlineButton;

    function closeInlineForecast() {
        selectedInlineButton?.closest("tr").classList.remove("stop-selected");
        selectedInlineButton?.setAttribute("aria-expanded", "false");
        selectedInlineButton = undefined;
        inlineForecast.hidden = true;
        inlineForecast.replaceChildren();
    }
    window.addEventListener("hashchange", closeInlineForecast);

    function stopMessage(message) {
        const row = document.createElement("tr");
        const cell = row.insertCell();
        cell.colSpan = 3;
        cell.textContent = message;
        $("stopsTable").replaceChildren(row);
    }

    function addStopRow(stop, route, marker) {
        const row = $("stopsTable").insertRow();
        row.insertCell().textContent = stop.name;
        row.insertCell().textContent = `№${route.number}`;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "export stop-action";
        button.textContent = "Показать прогноз";
        button.setAttribute("aria-label", `Показать прогноз для остановки «${stop.name}»`);
        button.setAttribute("aria-expanded", "false");
        const markerPopup = marker?.getPopup();
        markerPopup?.on("open", () => {
            closeInlineForecast();
            row.classList.add("stop-selected");
            button.setAttribute("aria-expanded", "true");
        });
        markerPopup?.on("close", () => {
            row.classList.remove("stop-selected");
            button.setAttribute("aria-expanded", "false");
        });
        button.addEventListener("click", () => {
            if (!marker) {
                if (selectedInlineButton === button) {
                    closeInlineForecast();
                    return;
                }
                closeInlineForecast();
                selectedInlineButton = button;
                row.classList.add("stop-selected");
                button.setAttribute("aria-expanded", "true");
                const { popup, onOpen } = stopForecast(stop);
                inlineForecast.replaceChildren(popup);
                inlineForecast.hidden = false;
                inlineForecast.scrollIntoView({ block: "nearest" });
                onOpen();
                return;
            }
            if (!marker.getPopup().isOpen()) marker.togglePopup();
            $("mapSection").scrollIntoView({ block: "start" });
        });
        row.insertCell().append(button);
    }

    function stopForecast(stop) {
        const popup = document.createElement("div");
        popup.className = "stop-forecast";
        const title = document.createElement("strong");
        title.textContent = stop.name;
        const forecast = document.createElement("div");
        forecast.className = "stop-arrivals";
        forecast.setAttribute("aria-live", "polite");
        popup.append(title, forecast);
        const onOpen = async () => {
            forecast.textContent = "Загрузка прогноза…";
            try {
                const arrivals = await api(`/api/stops/${stop.id}/forecast`);
                const groups = new Map();
                const arrivalsByTime = arrivals.filter(item => item.routeNumber != null && Number.isFinite(item.arrivalTimeInSec))
                    .sort((a, b) => a.arrivalTimeInSec - b.arrivalTimeInSec).slice(0, 6);
                for (const item of arrivalsByTime) {
                    const number = String(item.routeNumber);
                    if (!groups.has(number)) groups.set(number, []);
                    groups.get(number).push(item);
                }
                if (!groups.size) {
                    forecast.textContent = "Сейчас нет прогнозов.";
                    return;
                }
                const list = document.createElement("ul");
                list.className = "stop-arrival-routes";
                for (const number of [...groups.keys()].sort(routeOrder.compare)) {
                    const row = document.createElement("li");
                    const badge = document.createElement("span");
                    badge.className = "stop-route-number";
                    badge.textContent = `№${number}`;
                    const times = document.createElement("span");
                    times.className = "stop-arrival-times";
                    for (const item of groups.get(number)) {
                        const time = document.createElement("span");
                        time.textContent = minutesFormat.format(Math.max(0, Math.ceil(item.arrivalTimeInSec / 60)));
                        if (item.whereGo) {
                            time.title = `В сторону «${item.whereGo}»`;
                            time.setAttribute("aria-label", `${time.textContent}, ${time.title}`);
                        }
                        times.append(time);
                    }
                    row.append(badge, times);
                    list.append(row);
                }
                forecast.replaceChildren(list);
            } catch {
                forecast.textContent = "Прогноз недоступен.";
            }
        };
        return { popup, onOpen };
    }

    function clearGeometry() {
        closeInlineForecast();
        stopMarkers.forEach(marker => marker.remove());
        stopMarkers = [];
        liveMap?.setRoutes([]);
    }

    async function showGeometry(route, subrouteId = null) {
        const current = { route, subrouteId };
        focus = current;
        clearGeometry();
        stopMessage("Загрузка остановок…");
        try {
            if (!routeDetails.has(route.id)) {
                const request = api(`/api/routes/${route.id}`).catch(error => {
                    routeDetails.delete(route.id);
                    throw error;
                });
                routeDetails.set(route.id, request);
            }
            const detail = await routeDetails.get(route.id);
            if (focus !== current) return;
            const subroutes = detail?.subroutes ?? [];
            const direction = subroutes.find(subroute => Number(subroute.id) === Number(subrouteId));
            const seen = new Set();
            const lines = [];
            const positions = [];
            $("stopsTable").replaceChildren();
            for (const subroute of direction ? [direction] : subroutes) {
                const points = (subroute.points ?? []).filter(mapCoordinates).map(mapPosition);
                if (points.length > 1) {
                    lines.push(points);
                    positions.push(...points);
                }
                for (const stop of subroute.stations ?? []) {
                    if (seen.has(stop.id)) continue;
                    seen.add(stop.id);
                    let marker;
                    if (liveMap && mapCoordinates(stop)) {
                        const { popup, onOpen } = stopForecast(stop);
                        marker = liveMap.marker(stop, popup, { label: stop.name, color: "#067650", onOpen });
                        stopMarkers.push(marker);
                        positions.push(mapPosition(stop));
                    }
                    addStopRow(stop, route, marker);
                }
            }
            liveMap?.setRoutes(lines);
            liveMap?.fit(positions);
            if (!seen.size) stopMessage("API не вернул остановки для этого маршрута.");
        } catch {
            if (focus === current) stopMessage("Остановки и линия маршрута недоступны.");
        }
    }

    function updateSelection() {
        clearTimeout(poll);
        focus = undefined;
        clearGeometry();
        for (const { marker } of busMarkers.values()) marker.remove();
        busMarkers.clear();
        const current = { routes: new Map(selected), zoomed: false };
        selection = current;
        const ids = [...current.routes.keys()];
        for (const [id, button] of buttons) button.setAttribute("aria-pressed", String(selected.has(id)));
        selectionStatus.textContent = `Выбрано маршрутов: ${ids.length}`;
        $("clearRoutes").disabled = !ids.length;
        if (!ids.length) {
            hint.textContent = "Выберите один или несколько маршрутов.";
            stopMessage("Выберите маршрут в списке.");
            return;
        }

        const only = ids.length === 1 ? current.routes.get(ids[0]) : null;
        if (only) showGeometry(only);
        else stopMessage(liveMap ? "Выберите автобус на карте, чтобы увидеть его остановки." :
            "Выберите один маршрут, чтобы увидеть остановки без карты.");
        const label = only ? `Маршрут №${only.number}` : `Маршрутов: ${ids.length}`;
        if (!liveMap) {
            hint.textContent = only ? label + " · остановки и прогнозы доступны в списке." : "Карта недоступна.";
            return;
        }

        const guidance = only ? "" : " · нажмите на автобус, чтобы увидеть линию";
        hint.textContent = label + guidance;
        let lastUpdate;
        async function refreshBuses() {
            try {
                const param = only ? "route=" + ids[0] : "routes=" + ids.join(",");
                const buses = await api("/api/buses?" + param);
                if (selection !== current) return;
                const visible = new Set();
                const positions = [];
                for (const [index, bus] of buses.entries()) {
                    const route = current.routes.get(Number(bus.rid)) ?? (bus.rid == null ? only : null);
                    if (!route || !mapCoordinates(bus)) continue;
                    const key = route.id + ":" + (bus.deviceCode || bus.gosNum || bus.garageNum || index);
                    const existing = busMarkers.get(key);
                    visible.add(key);
                    positions.push(mapPosition(bus));
                    if (existing) {
                        existing.subrouteId = bus.srid;
                        existing.marker.setLngLat(mapPosition(bus));
                        continue;
                    }
                    const title = document.createElement("span");
                    title.textContent = `Автобус №${route.number}${bus.gosNum ? " · " + bus.gosNum : ""}`;
                    const item = { subrouteId: bus.srid };
                    item.marker = liveMap.marker(bus, title, {
                        label: title.textContent,
                        routeNumber: route.number,
                        onOpen: () => {
                            if (!only && selection === current) showGeometry(route, item.subrouteId);
                        }
                    });
                    busMarkers.set(key, item);
                }
                for (const [key, item] of busMarkers) {
                    if (!visible.has(key)) {
                        item.marker.remove();
                        busMarkers.delete(key);
                    }
                }
                if (!only && !current.zoomed && !focus && positions.length) {
                    liveMap.fit(positions);
                    current.zoomed = true;
                }
                lastUpdate = new Date().toLocaleTimeString("ru-RU");
                hint.textContent = `${label} · автобусов на карте: ${visible.size} · обновлено в ${lastUpdate}${guidance}`;
            } catch {
                if (selection !== current) return;
                hint.textContent = `${label} · позиции недоступны${lastUpdate ? ", показаны данные за " + lastUpdate : ""}`;
            }
            if (selection === current) poll = setTimeout(refreshBuses, 20000);
        }
        refreshBuses();
    }

    function renderRoutes() {
        const query = $("searchInput").value.trim().toLowerCase();
        const visible = routes.filter(route => [route.number, route.name, route.fromStation, route.toStation]
            .some(value => String(value ?? "").toLowerCase().includes(query)));
        const multiplier = $("routeSort").value === "descending" ? -1 : 1;
        visible.sort((a, b) => multiplier * routeOrder.compare(String(a.number), String(b.number)));
        buttons.clear();
        const rows = visible.map(route => {
            const row = document.createElement("tr");
            const button = document.createElement("button");
            button.type = "button";
            button.className = "export";
            button.textContent = `№${route.number}`;
            button.setAttribute("aria-pressed", String(selected.has(route.id)));
            buttons.set(route.id, button);
            button.onclick = () => {
                if (selected.has(route.id)) selected.delete(route.id);
                else selected.set(route.id, route);
                updateSelection();
            };
            row.insertCell().append(button);
            for (const value of [route.fromStation, route.toStation]) {
                row.insertCell().textContent = value || "—";
            }
            return row;
        });
        if (!rows.length) {
            const row = document.createElement("tr");
            const cell = row.insertCell();
            cell.colSpan = 3;
            cell.textContent = "Маршруты не найдены.";
            rows.push(row);
        }
        $("routeTable").replaceChildren(...rows);
    }

    $("searchInput").addEventListener("input", renderRoutes);
    if (routes.length) selected.set(routes[0].id, routes[0]);
    renderRoutes();
    updateSelection();
}
