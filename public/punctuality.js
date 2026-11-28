async function loadPunctuality() {
    const panel = $("liveAnalytics");
    const select = $("heatRoutes");
    const status = $("heatStatus");
    const details = $("heatDetails");
    const formatTime = new Intl.DateTimeFormat("ru-RU", {
        timeZone: "Asia/Yekaterinburg", hour: "2-digit", minute: "2-digit"
    });
    let routes;
    try {
        routes = await api("/api/routes");
    } catch {
        status.textContent = "Список маршрутов недоступен. Обновите страницу, чтобы повторить запрос.";
        return;
    }
    for (const route of routes) select.add(new Option(`№${route.number} · ${route.fromStation ?? ""} — ${route.toStation ?? ""}`, route.id));
    if (select.options.length) select.options[0].selected = true;
    let revision = 0;
    let timer;

    function description(entry) {
        const forecast = entry.kind === "forecast";
        const observation = forecast ? "Ожидаемое прибытие" : "Автобус прибыл";
        if (entry.status === "noSchedule") return observation + " · расписание недоступно";
        if (entry.status === "unmatched") return observation + " · рейс по расписанию не определён";
        if (entry.delaySeconds > 60) {
            const minutes = Math.ceil(entry.delaySeconds / 60);
            return forecast ? `Прогноз опоздания: ${minutes} мин` : `Автобус опоздал на ${minutes} мин`;
        }
        if (entry.delaySeconds < -60) return forecast ? "Ожидается раньше расписания" : "Автобус пришёл раньше расписания";
        return forecast ? "Ожидается вовремя" : "Автобус пришёл вовремя";
    }

    function drawMatrix(id, columns, entries, key) {
        const table = $(id);
        table.replaceChildren();
        const header = table.createTHead().insertRow();
        const heading = (row, text, scope) => {
            const th = document.createElement("th");
            th.scope = scope;
            th.textContent = text;
            row.append(th);
        };
        heading(header, "Час", "col");
        columns.forEach(column => heading(header, column.name, "col"));
        const cells = new Map();
        for (const entry of entries) {
            const cell = entry.hour + ":" + entry[key];
            if (!cells.has(cell)) cells.set(cell, []);
            cells.get(cell).push(entry);
        }
        const body = table.createTBody();
        for (let hour = 0; hour < 24; hour++) {
            const label = String(hour).padStart(2, "0") + ":00";
            const row = body.insertRow();
            heading(row, label, "row");
            for (const column of columns) {
                const items = cells.get(hour + ":" + column.id);
                const td = row.insertCell();
                if (!items?.length) {
                    td.textContent = "—";
                    continue;
                }
                const ranked = [...items].sort((a, b) => (b.delaySeconds ?? -Infinity) - (a.delaySeconds ?? -Infinity) ||
                    Number(b.kind === "arrival") - Number(a.kind === "arrival"));
                const worst = ranked[0];
                const button = document.createElement("button");
                button.type = "button";
                button.className = "heat-cell";
                button.dataset.level = worst.status !== "matched" ? "unknown" : worst.delaySeconds > 300 ? "high" :
                    worst.delaySeconds > 60 ? "late" : worst.delaySeconds < -60 ? "early" : "on-time";
                if (worst.kind === "arrival") {
                    const arrived = `Прибыл в ${formatTime.format(worst.timestamp)}`;
                    button.textContent = worst.status === "matched" ? description(worst) :
                        `${arrived} · ${worst.status === "noSchedule" ? "нет расписания" : "рейс не определён"}`;
                } else {
                    button.textContent = worst.status !== "matched" ? `~ ${formatTime.format(worst.timestamp)}` :
                        "~ " + (worst.delaySeconds > 60 ? `+${Math.ceil(worst.delaySeconds / 60)} мин` :
                            worst.delaySeconds < -60 ? "Раньше" : "Вовремя");
                }
                button.setAttribute("aria-label", `${column.name}, ${label}. ${description(worst)}`);
                button.onclick = () => {
                    details.replaceChildren();
                    for (const entry of [...items].sort((a, b) => a.timestamp - b.timestamp)) {
                        const li = document.createElement("li");
                        li.textContent = `${formatTime.format(entry.timestamp)} · №${entry.routeNumber} · ${entry.stopName} · ${description(entry)}`;
                        details.append(li);
                    }
                };
                td.append(button);
            }
        }
    }

    async function refresh() {
        clearTimeout(timer);
        const current = ++revision;
        if (panel.hidden) return;
        const ids = [...select.selectedOptions].map(option => option.value);
        if (!ids.length || ids.length > 3) {
            status.textContent = "Выберите от одного до трёх маршрутов.";
            $("stopHeatMatrix").replaceChildren();
            $("routeHeatMatrix").replaceChildren();
            return;
        }
        try {
            const report = await api("/api/analytics/punctuality?routes=" + ids.join(","));
            if (revision !== current) return;
            const stops = new Map();
            const entries = [];
            for (const route of report.routes) {
                const names = new Map(route.stops.map(stop => [stop.id, stop.name]));
                for (const stop of route.stops) stops.set(stop.id, stop);
                for (const entry of route.observations) entries.push({
                    ...entry, routeNumber: route.number, stopName: names.get(entry.stopId) ?? entry.stopId
                });
            }
            drawMatrix("stopHeatMatrix", [...stops.values()], entries, "stopId");
            drawMatrix("routeHeatMatrix", report.routes.map(route => ({ id: route.id, name: `№${route.number ?? route.id}` })), entries, "routeId");
            const availability = report.routes.some(route => route.error) ? " GPS части маршрутов недоступен." : "";
            const match = entries.some(entry => entry.status === "matched") ? "" :
                entries.some(entry => entry.status === "noSchedule") ? " Портал не вернул время расписания для проверенных остановок." :
                    " Пока нет наблюдений, сопоставленных с расписанием.";
            const active = report.routes.reduce((sum, route) => sum + (route.error ? 0 : route.activeBuses ?? 0), 0);
            const coverage = entries.length
                ? ` Автобусов с актуальным GPS: ${active}. «—» означает, что за этот час пока нет прогноза или наблюдения.`
                : active ? ` Автобусов с актуальным GPS: ${active}. Пока нет прогнозов или зафиксированных прибытий.`
                    : " Сейчас нет автобусов с актуальным GPS на выбранных маршрутах.";
            status.textContent = `${report.date} · время Сургута.${coverage}${availability}${match}`;
        } catch {
            if (revision === current) status.textContent = "Не удалось обновить данные. Повторим запрос автоматически.";
        } finally {
            if (revision === current) timer = setTimeout(refresh, 20000);
        }
    }
    select.onchange = () => { details.replaceChildren(); refresh(); };
    window.addEventListener("hashchange", refresh);
    refresh();
}
