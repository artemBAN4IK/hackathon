const fs = require("node:fs/promises");
const path = require("node:path");

function analyticsHistory(directory = process.env.ANALYTICS_HISTORY_DIR || path.join(__dirname, "data", "analytics-history")) {
    const filename = (date, routeId) => path.join(directory, `${date}-${routeId}.json`);

    async function read(date, routeId) {
        try {
            return JSON.parse(await fs.readFile(filename(date, routeId), "utf8"));
        } catch (error) {
            if (error.code === "ENOENT") return [];
            throw error;
        }
    }

    async function save(date, routeId, observations) {
        await fs.mkdir(directory, { recursive: true });
        const target = filename(date, routeId);
        const temporary = target + "." + process.pid + ".tmp";
        await fs.writeFile(temporary, JSON.stringify(observations), "utf8");
        await fs.rename(temporary, target);
    }

    async function report(routeIds, { month, days, stopId, firstHour, lastHour }) {
        const byRoute = new Map(routeIds.map(id => [id, []]));
        const byMonth = new Map();
        let names;
        try {
            names = await fs.readdir(directory);
        } catch (error) {
            if (error.code !== "ENOENT") throw error;
            names = [];
        }
        const files = names.map(name => /^(\d{4}-\d{2}-\d{2})-(\d+)\.json$/.exec(name))
            .filter(match => match && byRoute.has(Number(match[2])));
        for (let index = 0; index < files.length; index += 12) {
            const records = await Promise.all(files.slice(index, index + 12).map(async ([, date, routeId]) =>
                ({ date, routeId: Number(routeId), observations: await read(date, Number(routeId)) })));
            for (const { date, routeId, observations } of records) {
                const day = new Date(date + "T12:00:00Z").getUTCDay();
                if (days === "weekdays" && (day === 0 || day === 6)) continue;
                if (days === "weekends" && day !== 0 && day !== 6) continue;
                const period = date.slice(0, 7);
                for (const item of observations) {
                    if (stopId && item.stopId !== stopId) continue;
                    if (item.hour < firstHour || item.hour > lastHour) continue;
                    if (period === month) byRoute.get(routeId).push({ ...item, date });
                    if (!byMonth.has(period)) byMonth.set(period, { month: period, arrivals: 0, matched: 0, onTime: 0, lateMinutes: [] });
                    const metrics = byMonth.get(period);
                    metrics.arrivals++;
                    if (item.status !== "matched" || item.scheduleSource === "estimated" || !Number.isFinite(item.delaySeconds)) continue;
                    metrics.matched++;
                    if (Math.abs(item.delaySeconds) <= 60) metrics.onTime++;
                    if (item.delaySeconds > 60) metrics.lateMinutes.push(item.delaySeconds / 60);
                }
            }
        }
        const months = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month)).map(({ lateMinutes, ...row }) => {
            const sorted = lateMinutes.sort((a, b) => a - b);
            const middle = Math.floor(sorted.length / 2);
            const medianLate = sorted.length ? (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2 : null;
            return { ...row, medianLate };
        });
        return { routes: routeIds.map(id => ({ id, observations: byRoute.get(id) })), months };
    }

    return { read, save, report };
}

module.exports = analyticsHistory;
