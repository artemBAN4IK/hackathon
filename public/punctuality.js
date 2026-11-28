async function loadPunctuality() {
    const panel = $("liveAnalytics");
    const select = $("heatRoutes");
    const status = $("heatStatus");
    const details = $("heatDetails");
    const reportExport = $("exportPerformance");
    const periodSelect = $("heatPeriod");
    const monthInput = $("heatMonth");
    const dayFilter = $("heatDays");
    const stopFilter = $("heatStop");
    const fromHour = $("heatFrom");
    const toHour = $("heatTo");
    const modeSelect = $("heatMode");
    const localDate = new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Asia/Yekaterinburg", year: "numeric", month: "2-digit", day: "2-digit"
    });
    monthInput.value = localDate.format(Date.now()).slice(0, 7);
    for (let hour = 0; hour < 24; hour++) {
        const label = String(hour).padStart(2, "0") + ":00";
        fromHour.add(new Option(label, hour));
        toHour.add(new Option(label, hour));
    }
    toHour.value = "23";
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
    const catalog = new Map(routes.map(route => [Number(route.id), route]));
    if (select.options.length) select.options[0].selected = true;
    let revision = 0;
    let timer;
    const refreshInterval = 5 * 60 * 1000;
    const percent = new Intl.NumberFormat("ru-RU", { style: "percent", maximumFractionDigits: 1 });
    const decimal = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
    const reportColumns = [
        "Все прибытия", "Сопоставлены", "По локальному графику", "По расчётному графику", "Нет планового времени", "Рейс не определён", "Покрытие",
        "Вовремя", "Раньше", "Опоздали", "Пунктуальность по расписанию", "Среднее опоздание, мин", "Медианное опоздание, мин",
        "Измерено интервалов", "Средний интервал, мин", "Наибольший интервал, мин"
    ];

    function median(values) {
        if (!values.length) return null;
        const sorted = [...values].sort((a, b) => a - b);
        return (sorted[Math.floor(sorted.length / 2)] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
    }

    function intervalsFor(entries) {
        const last = new Map();
        const intervals = [];
        for (const entry of [...entries].sort((a, b) => a.timestamp - b.timestamp)) {
            if (entry.kind !== "arrival" || entry.subrouteId == null || !Number.isFinite(entry.timestamp)) continue;
            const key = `${entry.date ?? localDate.format(entry.timestamp)}:${entry.routeId}:${entry.subrouteId}:${entry.stopId}`;
            const previous = last.get(key);
            last.set(key, entry.timestamp);
            if (previous !== undefined && entry.timestamp > previous) {
                intervals.push({ ...entry, previous, minutes: (entry.timestamp - previous) / 60000 });
            }
        }
        return intervals;
    }

    function summarize(entries) {
        const arrivals = entries.filter(entry => entry.kind === "arrival");
        const matched = arrivals.filter(entry => entry.status === "matched" && Number.isFinite(entry.delaySeconds));
        const scheduled = matched.filter(entry => entry.scheduleSource !== "estimated");
        const onTime = scheduled.filter(entry => Math.abs(entry.delaySeconds) <= 60).length;
        const early = scheduled.filter(entry => entry.delaySeconds < -60).length;
        const late = scheduled.filter(entry => entry.delaySeconds > 60);
        const noSchedule = arrivals.filter(entry => entry.status === "noSchedule").length;
        const intervals = intervalsFor(arrivals);
        const intervalSum = intervals.reduce((sum, item) => sum + item.minutes, 0);
        const longestInterval = intervals.reduce((max, item) => Math.max(max, item.minutes), 0);
        return [
            arrivals.length,
            matched.length,
            matched.filter(entry => entry.scheduleSource === "local").length,
            matched.length - scheduled.length,
            noSchedule,
            arrivals.length - matched.length - noSchedule,
            arrivals.length ? percent.format(matched.length / arrivals.length) : "—",
            onTime,
            early,
            late.length,
            scheduled.length ? percent.format(onTime / scheduled.length) : "—",
            late.length ? decimal.format(late.reduce((sum, entry) => sum + entry.delaySeconds, 0) / late.length / 60) : "—",
            late.length ? decimal.format(median(late.map(entry => entry.delaySeconds / 60))) : "—",
            intervals.length,
            intervals.length ? decimal.format(intervalSum / intervals.length) : "—",
            intervals.length ? decimal.format(longestInterval) : "—"
        ];
    }

    function drawReport(id, labels, rows) {
        const table = $(id);
        table.replaceChildren();
        const header = table.createTHead().insertRow();
        for (const label of labels) {
            const cell = document.createElement("th");
            cell.scope = "col";
            cell.textContent = label;
            header.append(cell);
        }
        const body = table.createTBody();
        for (const values of rows) {
            const row = body.insertRow();
            for (const value of values) row.insertCell().textContent = value;
        }
    }

    function showReport(report) {
        const routeRows = report.routes.map(route => [
            `№${route.number ?? catalog.get(route.id)?.number ?? route.id}`, ...summarize(route.observations)
        ]);
        drawReport("performanceByRoute", ["Маршрут", ...reportColumns], routeRows);
        reportExport.disabled = !routeRows.length;
        reportExport.onclick = () => {
            const csv = [
                ["Дата", "Маршрут", ...reportColumns],
                ...routeRows.map(row => [report.date, ...row])
            ].map(row => row.map(value => {
                const text = String(value);
                return '"' + (/^\s*[=+\-@]/.test(text) ? "'" : "") + text.replaceAll('"', '""') + '"';
            }).join(";")).join("\r\n");
            const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
            const link = document.createElement("a");
            link.href = url;
            link.download = `surgutbus-report-${report.date}.csv`;
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        };
    }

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

    function scheduleLabel(entry) {
        if (entry.scheduleSource === "local") return "локальный график";
        if (entry.scheduleSource === "estimated") return "оценка по контрольным остановкам";
        return "";
    }

    function formatScheduleTime(seconds) {
        return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60]
            .map(part => String(part).padStart(2, "0")).join(":");
    }

    function addCoverage(button, items) {
        const actual = items.filter(item => item.kind === "arrival");
        if (!actual.length) return;
        const covered = actual.filter(item => item.status === "matched").length;
        const caption = document.createElement("small");
        caption.className = "heat-coverage";
        caption.textContent = `${actual.length} приб. · ${percent.format(covered / actual.length)} с планом`;
        button.append(caption);
        const label = button.getAttribute("aria-label");
        if (label) button.setAttribute("aria-label", label + ". " + caption.textContent);
    }

    function drawMatrix(id, columns, entries, planned, intervals, key, filters) {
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
        const indexByCell = rows => {
            const cells = new Map();
            for (const row of rows) {
                const cell = row.hour + ":" + row[key];
                if (!cells.has(cell)) cells.set(cell, []);
                cells.get(cell).push(row);
            }
            return cells;
        };
        const cells = indexByCell(entries);
        const scheduled = indexByCell(planned);
        const gaps = indexByCell(intervals);
        const body = table.createTBody();
        for (let hour = filters.from; hour <= filters.to; hour++) {
            const label = String(hour).padStart(2, "0") + ":00";
            const row = body.insertRow();
            heading(row, label, "row");
            for (const column of columns) {
                const cellKey = hour + ":" + column.id;
                const items = cells.get(cellKey) ?? [];
                const td = row.insertCell();
                if (filters.mode === "intervals") {
                    const measured = (gaps.get(cellKey) ?? []).sort((a, b) => b.minutes - a.minutes);
                    if (!measured.length) {
                        const arrived = items.filter(item => item.kind === "arrival").length;
                        td.textContent = arrived ? `${arrived} приб. · интервал не измерен` : "—";
                        continue;
                    }
                    const button = document.createElement("button");
                    button.type = "button";
                    button.className = "heat-cell";
                    const longest = measured[0].minutes;
                    button.dataset.level = longest > 20 ? "high" : longest > 10 ? "late" : "early";
                    button.textContent = `Интервал до ${decimal.format(longest)} мин`;
                    button.setAttribute("aria-label", `${column.name}, ${label}. ${button.textContent}`);
                    addCoverage(button, items);
                    button.onclick = () => {
                        details.replaceChildren();
                        for (const gap of measured) {
                            const li = document.createElement("li");
                            li.textContent = [gap.date, `№${gap.routeNumber}`, gap.stopName,
                                formatTime.format(gap.previous) + " → " + formatTime.format(gap.timestamp),
                                decimal.format(gap.minutes) + " мин"].filter(Boolean).join(" · ");
                            details.append(li);
                        }
                    };
                    td.append(button);
                    continue;
                }
                if (!items.length) {
                    const times = scheduled.get(hour + ":" + column.id);
                    if (!times?.length) {
                        td.textContent = "—";
                        continue;
                    }
                    const sorted = [...times].sort((a, b) => a.seconds - b.seconds);
                    const labels = [...new Set(sorted.map(item => formatScheduleTime(item.seconds)))];
                    const preview = labels.slice(0, 3).join(", ");
                    const remaining = labels.length > 3 ? " +" + (labels.length - 3) : "";
                    const button = document.createElement("button");
                    button.type = "button";
                    button.className = "heat-cell";
                    button.dataset.level = "planned";
                    button.textContent = "План " + preview + remaining;
                    button.setAttribute("aria-label", [column.name, label, "Расписание", ...labels].join(". "));
                    button.onclick = () => {
                        details.replaceChildren();
                        for (const entry of sorted) {
                            const li = document.createElement("li");
                            const kind = entry.kind === "departure" ? "плановое отправление" :
                                entry.kind === "arrival" ? "плановое прибытие" : "время по расписанию";
                            li.textContent = [formatScheduleTime(entry.seconds), `№${entry.routeNumber}`, entry.stopName, kind].join(" · ");
                            details.append(li);
                        }
                    };
                    td.append(button);
                    continue;
                }
                const ranked = [...items].sort((a, b) =>
                    Number(b.kind === "arrival") - Number(a.kind === "arrival") ||
                    (b.delaySeconds ?? -Infinity) - (a.delaySeconds ?? -Infinity) ||
                    b.timestamp - a.timestamp);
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
                const source = scheduleLabel(worst);
                if (source) button.textContent += " · " + source;
                button.setAttribute("aria-label", [column.name, label, description(worst), source].filter(Boolean).join(". "));
                addCoverage(button, items);
                button.onclick = () => {
                    details.replaceChildren();
                    for (const entry of [...items].sort((a, b) => a.timestamp - b.timestamp)) {
                        const li = document.createElement("li");
                        const planned = Number.isFinite(entry.plannedSeconds) ?
                            "план " + formatScheduleTime(entry.plannedSeconds) : "";
                        li.textContent = [
                            entry.date, formatTime.format(entry.timestamp), `№${entry.routeNumber}`, entry.stopName, description(entry),
                            planned, scheduleLabel(entry), entry.scheduleAnchors?.join(" → ")
                        ].filter(Boolean).join(" · ");
                        details.append(li);
                    }
                };
                td.append(button);
            }
        }
    }

    function drawRanking(id, rows, key, name, mode) {
        const groups = new Map();
        for (const row of rows) {
            if (mode !== "intervals" && (row.kind !== "arrival" || row.scheduleSource === "estimated" ||
                row.status !== "matched" || row.delaySeconds <= 60)) continue;
            if (!groups.has(row[key])) groups.set(row[key], { label: name(row), values: [] });
            groups.get(row[key]).values.push(mode === "intervals" ? row.minutes : row.delaySeconds / 60);
        }
        const ranked = [...groups.values()].map(group => ({
            ...group, score: mode === "intervals" ? group.values.reduce((max, value) => Math.max(max, value), 0) : median(group.values)
        })).sort((a, b) => b.score - a.score || b.values.length - a.values.length).slice(0, 5);
        const list = $(id);
        list.replaceChildren();
        for (const { label, score, values } of ranked) {
            const row = document.createElement("li");
            const metric = mode === "intervals" ? "максимальный интервал" : "медианное опоздание";
            row.textContent = `${label} · ${metric} ${decimal.format(score)} мин · замеров: ${values.length}`;
            list.append(row);
        }
        if (!ranked.length) {
            const empty = document.createElement("li");
            empty.textContent = "Пока нет данных для рейтинга.";
            list.append(empty);
        }
    }

    function drawUnobservedTrips(entries, planned, date, monthMode) {
        const message = $("heatMissedStatus");
        const list = $("heatMissedTrips");
        list.replaceChildren();
        if (monthMode) {
            message.textContent = "Проверка доступна за сегодня, пока сервер получает расписание.";
            return;
        }
        const arrivalsByStop = new Map();
        for (const entry of entries) {
            if (entry.kind !== "arrival" || entry.subrouteId == null) continue;
            const key = [entry.routeId, entry.subrouteId, entry.stopId].join(":");
            if (!arrivalsByStop.has(key)) arrivalsByStop.set(key, []);
            arrivalsByStop.get(key).push(entry.timestamp);
        }
        const trips = new Map();
        for (const time of planned) {
            if (time.kind !== "arrival" || time.tripId == null || time.subrouteId == null) continue;
            const key = [time.routeId, time.subrouteId, time.tripId].join(":");
            if (!trips.has(key)) trips.set(key, []);
            trips.get(key).push(time);
        }
        const dayStart = Date.parse(date + "T00:00:00+05:00");
        const candidates = [];
        let checked = 0;
        for (const trip of trips.values()) {
            let found = false;
            const covered = new Set();
            for (const point of trip) {
                const expected = dayStart + point.seconds * 1000;
                const start = expected - 120000;
                const end = expected + 1200000;
                const key = [point.routeId, point.subrouteId, point.stopId].join(":");
                const timestamps = arrivalsByStop.get(key) ?? [];
                if (timestamps.some(time => time >= start && time <= end)) found = true;
                if (timestamps.some(time => time < start && time >= start - 2700000) &&
                    timestamps.some(time => time > end && time <= end + 2700000)) covered.add(point.stopId);
            }
            if (covered.size < 2) continue;
            checked++;
            if (!found) candidates.push([...trip].sort((a, b) => a.seconds - b.seconds)[0]);
        }
        message.textContent = checked ?
            `${candidates.length} из ${checked} проверяемых рейсов без подтверждения. Это кандидаты для проверки диспетчером.` :
            "Для проверки нужны GPS-наблюдения до и после планового окна как минимум на двух контрольных остановках.";
        for (const trip of candidates.sort((a, b) => a.seconds - b.seconds).slice(0, 10)) {
            const row = document.createElement("li");
            row.textContent = `№${trip.routeNumber} · рейс ${trip.tripId} · ${formatScheduleTime(trip.seconds)} · ${trip.stopName}`;
            list.append(row);
        }
    }

    function drawTrend(history) {
        const rows = (history?.months ?? []).map(month => [
            month.month, month.arrivals, month.matched, percent.format(month.matched / month.arrivals),
            month.matched ? percent.format(month.onTime / month.matched) : "—",
            month.medianLate == null ? "—" : decimal.format(month.medianLate)
        ]);
        $("heatHistoryStatus").textContent = !history ? "Не удалось загрузить историю." :
            rows.length ? "" : "История GPS-наблюдений пока пуста.";
        drawReport("heatMonthTrend", ["Месяц", "Прибытия", "Сопоставлены", "Покрытие", "Вовремя", "Медианное опоздание, мин"], rows);
    }

    async function refresh() {
        clearTimeout(timer);
        const current = ++revision;
        if (panel.hidden) return;
        const ids = [...select.selectedOptions].map(option => option.value);
        if (!ids.length || ids.length > 3 || Number(fromHour.value) > Number(toHour.value)) {
            status.textContent = !ids.length || ids.length > 3 ? "Выберите от одного до трёх маршрутов." :
                "Начальный час должен быть не позже конечного.";
            for (const id of ["stopHeatMatrix", "routeHeatMatrix", "performanceByRoute",
                "heatTopStops", "heatTopRoutes", "heatMonthTrend", "heatDetails", "heatMissedTrips", "heatMissedStatus"]) $(id).replaceChildren();
            reportExport.disabled = true;
            return;
        }
        const filters = { mode: modeSelect.value, from: Number(fromHour.value), to: Number(toHour.value) };
        const monthMode = periodSelect.value === "month";
        $("heatMonthField").hidden = !monthMode;
        let nextRefresh = refreshInterval;
        try {
            const idsQuery = ids.join(",");
            const live = await api("/api/analytics/punctuality?routes=" + idsQuery);
            if (revision !== current) return;
            const month = monthMode ? monthInput.value || live.date.slice(0, 7) : live.date.slice(0, 7);
            const days = dayFilter.value;
            const selectedStop = stopFilter.value;
            const query = new URLSearchParams({ routes: idsQuery, month, days, from: filters.from, to: filters.to });
            if (selectedStop) query.set("stop", selectedStop);
            const history = await api("/api/analytics/history?" + query).catch(() => null);
            if (revision !== current) return;

            const historicByRoute = new Map((history?.routes ?? []).map(route => [route.id, route.observations]));
            const stops = new Map();
            for (const route of live.routes) {
                for (const stop of route.stops) stops.set(stop.id, stop);
                for (const entry of historicByRoute.get(route.id) ?? []) {
                    if (!stops.has(entry.stopId)) stops.set(entry.stopId, { id: entry.stopId, name: entry.stopName ?? entry.stopId });
                }
                if (selectedStop) {
                    const previous = stopFilter.selectedOptions[0];
                    if (!stops.has(Number(selectedStop)) && previous) {
                        stops.set(Number(selectedStop), { id: Number(selectedStop), name: previous.textContent });
                    }
                }
            }
            const options = [...stops.values()].sort((a, b) => String(a.name).localeCompare(String(b.name), "ru"));
            stopFilter.replaceChildren(new Option("Все остановки", ""),
                ...options.map(stop => new Option(stop.name, stop.id)));
            stopFilter.value = selectedStop;

            const weekday = new Date(live.date + "T12:00:00Z").getUTCDay();
            const dayMatches = days === "all" || (days === "weekends" ? weekday === 0 || weekday === 6 : weekday > 0 && weekday < 6);
            const inView = entry => entry.hour >= filters.from && entry.hour <= filters.to &&
                (!selectedStop || String(entry.stopId) === selectedStop);
            const routeRows = live.routes.map(route => ({
                ...route,
                observations: monthMode ? (historicByRoute.get(route.id) ?? []) :
                    dayMatches ? route.observations.filter(inView) : []
            }));
            const entries = [];
            const planned = [];
            for (const route of routeRows) {
                const number = route.number ?? catalog.get(route.id)?.number ?? route.id;
                for (const item of route.observations) entries.push({
                    ...item, routeId: route.id, routeNumber: number,
                    stopName: item.stopName ?? stops.get(item.stopId)?.name ?? item.stopId
                });
                if (!monthMode && dayMatches) for (const time of route.planned ?? []) {
                    const hour = Math.floor(time.seconds / 3600);
                    if (inView({ ...time, hour })) planned.push({
                        ...time, hour, routeId: route.id, routeNumber: number, stopName: stops.get(time.stopId)?.name ?? time.stopId
                    });
                }
            }

            const gaps = filters.mode === "intervals" ? intervalsFor(entries) : [];
            const routeColumns = routeRows.map(route => ({ id: route.id, name: `№${route.number ?? catalog.get(route.id)?.number ?? route.id}` }));
            const stopColumns = selectedStop ? options.filter(stop => String(stop.id) === selectedStop) : options;
            const periodLabel = monthMode ? "Часы месяца" : "Сутки";
            $("heatStopsTitle").textContent = periodLabel + " × остановки";
            $("heatRoutesTitle").textContent = periodLabel + " × маршруты";
            $("performanceTitle").textContent = monthMode ? "Отчёт за месяц" : "Отчёт за сутки";
            $("heatLegend").textContent = filters.mode === "intervals"
                ? "Интервал между наблюдаемыми прибытиями на одной остановке и в одном направлении. Цвет: до 10 мин, 10–20 мин, больше 20 мин."
                : "Ячейка показывает наибольшее отклонение за час. Под значением указаны число прибытий и доля сопоставленных с расписанием.";
            drawMatrix("stopHeatMatrix", stopColumns, entries, planned, gaps, "stopId", filters);
            drawMatrix("routeHeatMatrix", routeColumns, entries, planned, gaps, "routeId", filters);
            const ranking = filters.mode === "intervals" ? gaps : entries;
            drawRanking("heatTopStops", ranking, "stopId", row => row.stopName, filters.mode);
            drawRanking("heatTopRoutes", ranking, "routeId", row => `№${row.routeNumber}`, filters.mode);
            drawTrend(history);
            drawUnobservedTrips(entries, planned, live.date, monthMode);
            showReport({ date: monthMode ? month : live.date, routes: routeRows });
            if (monthMode && !history) reportExport.disabled = true;
            const scanning = !monthMode && dayMatches && live.routes.some(route => route.scanningSchedule);
            if (scanning) nextRefresh = 10000;
            const arrivals = entries.filter(item => item.kind === "arrival").length;
            const notes = [
                monthMode ? month : live.date,
                "время Сургута",
                `прибытия по GPS: ${arrivals}`,
                !monthMode && !dayMatches ? "текущий день исключён фильтром" : "",
                scanning ? "загружаем расписание остановок" : "",
                !monthMode && live.routes.some(route => route.error) ? "GPS части маршрутов недоступен" : ""
            ];
            status.textContent = notes.filter(Boolean).join(" · ");
        } catch {
            if (revision === current) status.textContent = "Не удалось обновить данные. Повторим запрос автоматически.";
        } finally {
            if (revision === current) timer = setTimeout(refresh, nextRefresh);
        }
    }

    for (const control of [select, periodSelect, monthInput, dayFilter, stopFilter, fromHour, toHour, modeSelect]) {
        control.addEventListener("change", () => {
            if (control === select) stopFilter.value = "";
            $("heatMonthField").hidden = periodSelect.value !== "month";
            details.replaceChildren();
            reportExport.disabled = true;
            refresh();
        });
    }
    window.addEventListener("hashchange", refresh);
    refresh();
}
