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
    document.querySelectorAll("#routes th").forEach((cell, index) => {
        cell.textContent = ["Маршрут", "Откуда", "Куда", "Перевозчик"][index];
    });

    const hint = document.querySelector(".map-panel .hint");
    hint.setAttribute("role", "status");
    hint.textContent = "Загрузка маршрутов…";
    let routes;
    try {
        routes = await api("/api/routes");
    } catch {
        hint.textContent = "Маршруты недоступны. Обновите страницу, чтобы повторить запрос.";
        return;
    }
    const liveMap = createTransportMap();
    let stopMarkers = [], busMarkers = [], selection, poll;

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
        button.className = "export";
        button.textContent = "На карте";
        button.addEventListener("click", () => {
            if (!marker.getPopup().isOpen()) marker.togglePopup();
            $("mapSection").scrollIntoView({ block: "start" });
        });
        row.insertCell().append(button);
    }

    function addStop(stop) {
        const popup = document.createElement("div");
        const title = document.createElement("strong");
        title.textContent = stop.name;
        const forecast = document.createElement("div");
        popup.append(title, forecast);
        const onOpen = async () => {
            forecast.textContent = "Загрузка прогноза…";
            try {
                const arrivals = await api(`/api/stops/${stop.id}/forecast`);
                const rows = arrivals.filter(item => Number.isFinite(item.arrivalTimeInSec));
                forecast.replaceChildren();
                for (const item of rows.sort((a, b) => a.arrivalTimeInSec - b.arrivalTimeInSec).slice(0, 6)) {
                    const row = document.createElement("div");
                    row.textContent = `№${item.routeNumber} · ${Math.max(0, Math.ceil(item.arrivalTimeInSec / 60))} мин${item.whereGo ? " · " + item.whereGo : ""}`;
                    forecast.append(row);
                }
                if (!rows.length) forecast.textContent = "Сейчас нет прогнозов.";
            } catch {
                forecast.textContent = "Прогноз недоступен.";
            }
        };
        return liveMap.marker(stop, popup, { label: stop.name, color: "#067650", onOpen });
    }

    async function selectRoute(route) {
        if (!liveMap) return;
        clearTimeout(poll);
        const active = { id: route.id };
        selection = active;
        stopMarkers.forEach(marker => marker.remove());
        busMarkers.forEach(marker => marker.remove());
        stopMarkers = [];
        busMarkers = [];
        liveMap.setRoutes([]);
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
                for (const stop of (subroute.stations ?? []).filter(mapCoordinates)) {
                    if (seen.has(stop.id)) continue;
                    seen.add(stop.id);
                    const marker = addStop(stop);
                    stopMarkers.push(marker);
                    addStopRow(stop, route, marker);
                    positions.push(mapPosition(stop));
                }
            }
            liveMap.setRoutes(lines);
            if (!seen.size) stopMessage("Для этого маршрута нет остановок на карте.");
            geometryAvailable = positions.length > 0;
            liveMap.fit(positions);
        } catch {
            if (selection !== active) return;
            stopMessage("Остановки маршрута недоступны.");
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
                    busMarkers.push(liveMap.marker(bus, title, { label: title.textContent }));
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
            button.disabled = !liveMap;
            button.setAttribute("aria-pressed", String(selection?.id === route.id));
            button.onclick = () => {
                if (location.hash !== "#mapSection") location.hash = "#mapSection";
                selectRoute(route);
            };
            row.insertCell().append(button);
            for (const value of [route.fromStation, route.toStation, route.companyName]) {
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
    stopMessage(liveMap ? "Выберите маршрут в списке." : "Карта недоступна.");
    hint.textContent = routes.length ? "Выберите маршрут в списке." : "Маршруты не найдены.";
    if (liveMap && routes.length) await selectRoute(routes[0]);
}
