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
    let stopMarkers = [], busMarkers = [], selection, poll;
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

    async function selectRoute(route) {
        clearTimeout(poll);
        closeInlineForecast();
        const active = { id: route.id };
        selection = active;
        stopMarkers.forEach(marker => marker.remove());
        busMarkers.forEach(marker => marker.remove());
        stopMarkers = [];
        busMarkers = [];
        liveMap?.setRoutes([]);
        renderRoutes();
        hint.textContent = `Загрузка маршрута №${route.number}…`;
        stopMessage("Загрузка остановок…");
        let geometryAvailable = false;
        try {
            const detail = await api(`/api/routes/${route.id}`);
            if (selection !== active) return;
            const seen = new Set();
            const lines = [];
            const positions = [];
            $("stopsTable").replaceChildren();
            for (const subroute of detail?.subroutes ?? []) {
                const points = (subroute.points ?? []).filter(mapCoordinates);
                if (points.length > 1) {
                    const line = points.map(mapPosition);
                    lines.push(line);
                    positions.push(...line);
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
            if (!seen.size) stopMessage("API не вернул остановки для этого маршрута.");
            geometryAvailable = positions.length > 0;
            liveMap?.fit(positions);
        } catch {
            if (selection !== active) return;
            stopMessage("Остановки маршрута недоступны.");
        }
        if (!liveMap) {
            hint.textContent = `Маршрут №${route.number} · остановки и прогнозы доступны в списке.`;
            return;
        }
        const label = `Маршрут №${route.number}${geometryAvailable ? "" : " · схема недоступна"}`;
        let lastUpdate;
        async function refreshBuses() {
            try {
                const buses = await api(`/api/buses?route=${route.id}`);
                if (selection !== active) return;
                const positions = buses.filter(mapCoordinates);
                busMarkers.forEach(marker => marker.remove());
                busMarkers = [];
                for (const bus of positions) {
                    const title = document.createElement("span");
                    title.textContent = `Автобус №${route.number}${bus.gosNum ? " · " + bus.gosNum : ""}`;
                    busMarkers.push(liveMap.marker(bus, title, { label: title.textContent, routeNumber: route.number }));
                }
                lastUpdate = new Date().toLocaleTimeString("ru-RU");
                hint.textContent = `${label} · автобусов на карте: ${positions.length} · обновлено в ${lastUpdate}`;
            } catch {
                if (selection !== active) return;
                hint.textContent = `${label} · позиции недоступны${lastUpdate ? ", показаны данные за " + lastUpdate : ""}`;
            }
            if (selection === active) poll = setTimeout(refreshBuses, 20000);
        }
        await refreshBuses();
    }

    function renderRoutes() {
        const query = $("searchInput").value.trim().toLowerCase();
        const visible = routes.filter(route => [route.number, route.name, route.fromStation, route.toStation]
            .some(value => String(value ?? "").toLowerCase().includes(query)));
        const rows = visible.map(route => {
            const row = document.createElement("tr");
            const button = document.createElement("button");
            button.type = "button";
            button.className = "export";
            button.textContent = `№${route.number}`;
            button.setAttribute("aria-pressed", String(selection?.id === route.id));
            button.onclick = () => {
                const target = liveMap ? "#mapSection" : "#stops";
                if (location.hash !== target) location.hash = target;
                selectRoute(route);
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
            cell.colSpan = 4;
            cell.textContent = "Маршруты не найдены.";
            rows.push(row);
        }
        $("routeTable").replaceChildren(...rows);
    }

    $("searchInput").addEventListener("input", renderRoutes);
    renderRoutes();
    stopMessage(routes.length ? "Выберите маршрут в списке." : "Маршруты не найдены.");
    hint.textContent = routes.length ? "Выберите маршрут в списке." : "Маршруты не найдены.";
    if (routes.length) await selectRoute(routes[0]);
}
