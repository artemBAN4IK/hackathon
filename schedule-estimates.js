// Interpolate each trip independently between consecutive timetable control stops.
function estimateStopTimes(stations, pointsByStop, parseTime, metersBetween) {
    const counts = new Map();
    for (const stop of stations) counts.set(stop.id, (counts.get(stop.id) ?? 0) + 1);

    const estimates = new Map();
    let previous;
    for (let index = 0; index < stations.length; index++) {
        const stop = stations[index];
        const trips = new Map();
        for (const point of pointsByStop.get(stop.id) ?? []) {
            const first = Number(point.ord) === 1;
            if (first ? index !== 0 : counts.get(stop.id) !== 1) continue;
            const id = Number(point.scheduleElementId);
            const time = parseTime(point.time);
            if (!Number.isSafeInteger(id) || id <= 0 || time == null) continue;
            if (!trips.has(id)) trips.set(id, time);
            else if (trips.get(id) !== time) trips.set(id, null);
        }
        if (!trips.size) continue;
        if (previous && index - previous.index > 1) {
            const common = [];
            for (const [id, start] of previous.trips) {
                const end = trips.get(id);
                if (start != null && end != null && end > start) common.push([start, end]);
            }
            const offsets = [0];
            for (let step = previous.index + 1; step <= index; step++) {
                offsets.push(offsets.at(-1) + metersBetween(stations[step], stations[step - 1]));
            }
            const length = offsets.at(-1);
            if (common.length && Number.isFinite(length) && length > 0) {
                for (let step = previous.index + 1; step < index; step++) {
                    const middle = stations[step];
                    if (counts.get(middle.id) !== 1) continue;
                    const ratio = offsets[step - previous.index] / length;
                    if (ratio <= 0 || ratio >= 1) continue;
                    estimates.set(middle.id, {
                        times: common.map(([start, end]) => Math.round(start + (end - start) * ratio)),
                        anchors: [stations[previous.index].name, stop.name]
                    });
                }
            }
        }
        previous = { index, trips };
    }
    return estimates;
}

module.exports = estimateStopTimes;
