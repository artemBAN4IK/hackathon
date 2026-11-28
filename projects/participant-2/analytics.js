// Независимое ядро: вход и выход — обычные JSON-объекты, сетевых запросов нет.
const MINUTE = 60_000;
const DEFAULTS = {
  earlyToleranceMinutes: 1, lateToleranceMinutes: 3,
  matchEarlyMinutes: 10, matchLateMinutes: 30,
  duplicateSeconds: 90, bunchingSeconds: 120,
  utcOffsetMinutes: 300, // Сургут: UTC+5, локальный час для группировок.
};
const key = (r) => JSON.stringify([r.routeId, r.directionId, r.stopId]);
const id = (v) => typeof v === 'string' && v.trim().length > 0;
function timestamp(value) {
  // Запрещаем неоднозначные даты без зоны и несуществующие даты вроде 30 февраля.
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return NaN;
  const day = value.slice(0, 10);
  if (new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) return NaN;
  return Date.parse(value);
}
function localParts(time, offset) {
  const iso = new Date(time + offset * MINUTE).toISOString();
  return { date: iso.slice(0, 10), month: iso.slice(0, 7), hour: Number(iso.slice(11, 13)) };
}
const round = (n) => n == null ? null : Math.round(n * 100) / 100;
const mean = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
function median(a) {
  if (!a.length) return null;
  const sorted = [...a].sort((a, b) => a - b), i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
}
function group(rows, getKey) {
  const groups = new Map();
  for (const row of rows) {
    const k = getKey(row);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(row);
  }
  return groups;
}
function settings(options) {
  const config = { ...DEFAULTS, ...options };
  for (const [name, value] of Object.entries(config)) {
    if (!Number.isFinite(value) || (name !== 'utcOffsetMinutes' && value < 0)) throw new Error(`Некорректная настройка: ${name}`);
  }
  if (Math.abs(config.utcOffsetMinutes) > 840 || config.matchEarlyMinutes < config.earlyToleranceMinutes || config.matchLateMinutes < config.lateToleranceMinutes) throw new Error('Окно сопоставления должно включать допуск; смещение зоны — в пределах ±14 часов');
  return config;
}
function normalize(rows, type, bridge, issues) {
  const seen = new Set();
  return rows.flatMap((raw, index) => {
    const r = raw && typeof raw === 'object' ? { ...raw } : {};
    // Мост задаёт канонические ID. Неизвестные ID сохраняются и видны как unmatched.
    for (const field of ['routeId', 'stopId', 'directionId']) r[field] = bridge?.[field]?.[r[field]] ?? r[field];
    const timeField = type === 'schedule' ? 'plannedAt' : 'arrivedAt';
    let time;
    try { time = timestamp(r[timeField]); } catch { time = NaN; }
    let reason;
    if (![r.id, r.routeId, r.stopId, r.directionId].every(id) || !Number.isFinite(time)) reason = 'invalid_fields_or_time';
    else if (r.tripId != null && !id(r.tripId)) reason = 'invalid_trip_id';
    else if (r.cancelled != null && typeof r.cancelled !== 'boolean') reason = 'invalid_cancelled';
    else if (type === 'schedule' && !['weekday', 'weekend', 'holiday'].includes(r.dayType)) reason = 'invalid_day_type';
    else if (type === 'arrival' && !['gps', 'observed'].includes(r.source)) reason = r.source === 'prediction' ? 'prediction_is_not_observation' : 'invalid_source';
    else if (type === 'arrival' && r.quality != null && r.quality !== 'reliable') reason = 'unreliable_observation';
    else if (seen.has(r.id)) reason = 'duplicate_id';
    if (reason) { issues.push({ type, index, id: r.id ?? null, reason }); return []; }
    seen.add(r.id);
    return [{ ...r, _time: time }];
  });
}
// Для событий без tripId: сохраняем порядок, максимизируем число пар,
// затем минимизируем суммарное абсолютное отклонение. Каждое событие используется один раз.
function align(plans, facts, config) {
  const n = plans.length, m = facts.length;
  if ((n + 1) * (m + 1) > 4_000_000) throw new Error('Слишком большая группа: разбейте расчёт на дни с перекрытием окна сопоставления');
  const width = m + 1, path = new Uint8Array((n + 1) * width);
  let counts = new Int32Array(width), costs = new Float64Array(width);
  for (let i = 1; i <= n; i++) {
    const nextCounts = new Int32Array(width), nextCosts = new Float64Array(width);
    for (let j = 1; j <= m; j++) {
      let count = counts[j], cost = costs[j], move = 1;
      if (nextCounts[j - 1] > count || (nextCounts[j - 1] === count && nextCosts[j - 1] < cost)) {
        count = nextCounts[j - 1]; cost = nextCosts[j - 1]; move = 2;
      }
      const delta = (facts[j - 1]._time - plans[i - 1]._time) / MINUTE;
      const compatible = facts[j - 1].tripId == null || facts[j - 1].tripId === plans[i - 1].tripId;
      if (compatible && delta >= -config.matchEarlyMinutes && delta <= config.matchLateMinutes) {
        const c = counts[j - 1] + 1, d = costs[j - 1] + Math.abs(delta);
        if (c > count || (c === count && d <= cost)) { count = c; cost = d; move = 3; }
      }
      nextCounts[j] = count; nextCosts[j] = cost; path[i * width + j] = move;
    }
    counts = nextCounts; costs = nextCosts;
  }
  const pairs = [];
  let i = n, j = m;
  while (i && j) {
    const move = path[i * width + j];
    if (move === 3) { pairs.push([plans[--i], facts[--j]]); }
    else if (move === 1) i--; else j--;
  }
  return pairs;
}
export function summarize(rows) {
  const counts = Object.fromEntries(['on_time', 'early', 'late', 'missed', 'unknown', 'pending', 'cancelled'].map(s => [s, rows.filter(r => r.status === s).length]));
  const observed = rows.filter(r => r.deltaMinutes != null);
  const deltas = observed.map(r => r.deltaMinutes);
  const assessed = observed.length + counts.missed;
  return {
    scheduled: rows.length, ...counts, observed: observed.length, assessed,
    // Два явных знаменателя: только наблюдённые и наблюдённые + пропущенные.
    onTimeObservedPercent: round(observed.length ? counts.on_time / observed.length * 100 : null),
    onTimeAssessedPercent: round(assessed ? counts.on_time / assessed * 100 : null),
    observationCoveragePercent: round(rows.length - counts.cancelled ? observed.length / (rows.length - counts.cancelled) * 100 : null),
    meanDeltaMinutes: round(mean(deltas)), medianDeltaMinutes: round(median(deltas)),
    meanDelayMinutes: round(mean(deltas.map(d => Math.max(0, d)))),
    medianDelayMinutes: round(median(deltas.map(d => Math.max(0, d)))),
    maxDelayMinutes: deltas.length ? round(deltas.reduce((max, d) => Math.max(max, d), 0)) : null,
  };
}
export function buildDashboard(rows, filters = {}) {
  const selected = rows.filter(r => ['routeId', 'stopId', 'directionId', 'month', 'dayType', 'status'].every(k => filters[k] == null || r[k] === filters[k]) && (filters.hourFrom == null || r.hour >= filters.hourFrom) && (filters.hourTo == null || r.hour < filters.hourTo));
  const aggregate = (fields) => [...group(selected, r => JSON.stringify(fields.map(f => r[f]))).values()].map(rs => ({ ...Object.fromEntries(fields.map(f => [f, rs[0][f]])), ...summarize(rs) }));
  const byRoute = aggregate(['routeId', 'directionId']), byStop = aggregate(['stopId']);
  const worst = items => items.filter(r => r.assessed > 0).sort((a, b) => a.onTimeAssessedPercent - b.onTimeAssessedPercent || b.meanDelayMinutes - a.meanDelayMinutes).slice(0, filters.topN ?? 10);
  return {
    summary: summarize(selected), rows: selected,
    byRoute, byStop, byHour: aggregate(['hour']), byMonth: aggregate(['month']),
    heatmapStops: aggregate(['date', 'stopId']), heatmapRoutes: aggregate(['date', 'routeId', 'directionId']),
    heatmapStopHours: aggregate(['hour', 'stopId']), heatmapRouteHours: aggregate(['hour', 'routeId', 'directionId']),
    worstRoutes: worst(byRoute), worstStops: worst(byStop),
  };
}
export function analyze(input, options = {}) {
  if (!input || !Array.isArray(input.schedule) || !Array.isArray(input.arrivals)) throw new Error('Нужны массивы schedule и arrivals');
  if (input.coverage != null && !Array.isArray(input.coverage)) throw new Error('coverage должен быть массивом');
  const config = settings(options), issues = [];
  let now;
  try { now = timestamp(input.asOf); } catch { now = NaN; }
  if (!Number.isFinite(now)) throw new Error('asOf должен быть ISO-временем с часовым поясом');
  const plans = normalize(input.schedule, 'schedule', input.bridge?.schedule, issues);
  const rawFacts = normalize(input.arrivals, 'arrival', input.bridge?.arrivals, issues).sort((a, b) => a._time - b._time);
  const facts = [], last = new Map();
  for (const fact of rawFacts) {
    if (fact._time > now) { issues.push({ type: 'arrival', id: fact.id, reason: 'future_observation' }); continue; }
    const k = JSON.stringify([key(fact), fact.vehicleId ?? fact.id, fact.tripId ?? null]);
    const previous = last.get(k);
    if (previous && fact._time - previous._time <= config.duplicateSeconds * 1000) { issues.push({ type: 'arrival', id: fact.id, reason: 'duplicate_vehicle_event' }); continue; }
    facts.push(fact); last.set(k, fact);
  }
  const coverage = [];
  for (const [index, raw] of (input.coverage ?? []).entries()) {
    const r = raw && typeof raw === 'object' ? raw : {};
    let start, end;
    try { start = timestamp(r.start); end = timestamp(r.end); } catch { /* invalid record */ }
    if (![r.routeId, r.directionId, r.stopId].every(id) || !Number.isFinite(start) || !Number.isFinite(end) || start > end || typeof r.reliable !== 'boolean') issues.push({ type: 'coverage', index, reason: 'invalid_coverage' });
    else if (r.reliable) coverage.push({ ...r, start, end: Math.min(end, now) });
  }
  const matches = new Map(), used = new Set();
  const active = plans.filter(r => !r.cancelled);
  const factGroups = group(facts, key);
  for (const [k, ps] of group(active, key)) {
    const fs = factGroups.get(k) ?? [];
    const sort = (a, b) => a._time - b._time || a.id.localeCompare(b.id);
    ps.sort(sort); fs.sort(sort);
    // Достоверный tripId имеет приоритет перед эвристикой времени.
    for (const [trip, ts] of group(ps.filter(p => p.tripId != null), r => r.tripId)) {
      for (const [p, f] of align(ts, fs.filter(f => f.tripId === trip), config)) { matches.set(p.id, f); used.add(f.id); }
    }
    for (const [p, f] of align(ps.filter(p => !matches.has(p.id)), fs.filter(f => !used.has(f.id)), config)) { matches.set(p.id, f); used.add(f.id); }
  }
  function fullyCovered(p) {
    let cursor = p._time - config.matchEarlyMinutes * MINUTE;
    const end = p._time + config.matchLateMinutes * MINUTE;
    for (const c of coverage.filter(c => key(c) === key(p)).sort((a, b) => a.start - b.start)) {
      if (c.start > cursor) break;
      cursor = Math.max(cursor, c.end);
      if (cursor >= end) return true;
    }
    return false;
  }
  const rows = plans.sort((a, b) => a._time - b._time).map(p => {
    const f = matches.get(p.id), delta = f ? (f._time - p._time) / MINUTE : null;
    const status = p.cancelled ? 'cancelled' : f ? (delta < -config.earlyToleranceMinutes ? 'early' : delta > config.lateToleranceMinutes ? 'late' : 'on_time') : now <= p._time + config.matchLateMinutes * MINUTE ? 'pending' : fullyCovered(p) ? 'missed' : 'unknown';
    return { id: p.id, tripId: p.tripId ?? null, routeId: p.routeId, directionId: p.directionId, stopId: p.stopId,
      ...localParts(p._time, config.utcOffsetMinutes), serviceDate: p.serviceDate ?? null, dayType: p.dayType,
      plannedAt: p.plannedAt, arrivedAt: f?.arrivedAt ?? null, arrivalId: f?.id ?? null,
      vehicleId: f?.vehicleId ?? null, deltaMinutes: delta, status,
      matchMethod: f ? (f.tripId != null ? 'trip_id' : 'time_window') : null,
      reason: status === 'unknown' ? 'insufficient_observation_coverage' : null,
    };
  });
  const bunching = [];
  for (const fs of factGroups.values()) {
    for (let i = 1; i < fs.length; i++) {
      const a = fs[i - 1], b = fs[i], seconds = (b._time - a._time) / 1000;
      if (a.vehicleId && b.vehicleId && a.vehicleId !== b.vehicleId && seconds <= config.bunchingSeconds) bunching.push({ routeId: b.routeId, stopId: b.stopId, directionId: b.directionId, arrivalIds: [a.id, b.id], intervalSeconds: seconds });
    }
  }
  return { asOf: input.asOf, config, ...buildDashboard(rows), bunching, issues,
    unmatchedArrivals: facts.filter(f => !used.has(f.id)).map(({ _time, ...f }) => f),
  };
}
export function toCsv(rows) {
  const fields = ['id', 'routeId', 'directionId', 'stopId', 'plannedAt', 'arrivedAt', 'deltaMinutes', 'status'];
  const cell = value => {
    let text = String(value ?? '');
    if (/^[=+@\t\r]/.test(text) || (/^-/.test(text) && !/^-\d+(\.\d+)?$/.test(text))) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  return '\uFEFF' + [fields, ...rows.map(r => fields.map(f => r[f]))].map(row => row.map(cell).join(';')).join('\r\n');
}
