// Превращает повторяющееся расписание в конкретные остановочные события.
// Праздничные переносы задаются организаторами/участником 3, не угадываются.
const DAY = 86_400_000;
function parseDate(value) {
  const time = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN;
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) throw new Error(`Некорректная дата: ${value}`);
  return time;
}
export function expandSchedule(templates, { from, to, dayOverrides = {}, timezone = '+05:00' }) {
  const start = parseDate(from), end = parseDate(to);
  if (end < start || end - start > DAY * 366) throw new Error('Диапазон расписания: от 1 до 367 дней');
  if (!/^[+-](?:0\d|1[0-3]):[0-5]\d$/.test(timezone) && !/^[+-]14:00$/.test(timezone)) throw new Error('Некорректный часовой пояс');
  for (const [date, dayType] of Object.entries(dayOverrides)) {
    parseDate(date);
    if (!['weekday', 'weekend', 'holiday'].includes(dayType)) throw new Error(`Некорректный тип дня: ${dayType}`);
  }
  const ids = new Set();
  const prepared = templates.map(t => {
    if (![t.id, t.routeId, t.stopId, t.directionId, t.tripId].every(v => typeof v === 'string' && v.trim()) || ids.has(t.id)) throw new Error('Шаблону нужны уникальный id и строковые tripId, routeId, stopId, directionId');
    ids.add(t.id);
    const validFrom = parseDate(t.validFrom), validTo = parseDate(t.validTo);
    if (validFrom > validTo || !Array.isArray(t.dayTypes) || !t.dayTypes.length || t.dayTypes.some(d => !['weekday', 'weekend', 'holiday'].includes(d))) throw new Error(`Некорректный сезон/календарь: ${t.id}`);
    // 24:xx и 25:xx означают продолжение того же эксплуатационного дня.
    if (typeof t.time !== 'string' || !/^(?:[01]\d|2[0-9]):[0-5]\d:[0-5]\d$/.test(t.time)) throw new Error(`Некорректное время: ${t.id}`);
    return { t, validFrom, validTo };
  });
  const events = [], unique = new Set();
  for (let day = start; day <= end; day += DAY) {
    const date = new Date(day).toISOString().slice(0, 10), weekday = new Date(day).getUTCDay();
    const dayType = dayOverrides[date] ?? ([0, 6].includes(weekday) ? 'weekend' : 'weekday');
    for (const { t, validFrom, validTo } of prepared) {
      if (day < validFrom || day > validTo || !t.dayTypes.includes(dayType)) continue;
      const eventKey = JSON.stringify([date, t.tripId, t.routeId, t.directionId, t.stopId]);
      if (unique.has(eventKey)) throw new Error(`Пересечение версий расписания: ${eventKey}`);
      unique.add(eventKey);
      const [h, m, s] = t.time.split(':').map(Number);
      const offset = (timezone[0] === '-' ? -1 : 1) * (Number(timezone.slice(1, 3)) * 60 + Number(timezone.slice(4)));
      const plannedAt = new Date(day + (h * 60 + m - offset) * 60_000 + s * 1000).toISOString();
      events.push({ id: `${date}:${t.id}`, tripId: `${date}:${t.tripId}`, routeId: t.routeId, directionId: t.directionId, stopId: t.stopId, plannedAt, serviceDate: date, dayType, cancelled: t.cancelled ?? false });
    }
  }
  return events.sort((a, b) => Date.parse(a.plannedAt) - Date.parse(b.plannedAt));
}
