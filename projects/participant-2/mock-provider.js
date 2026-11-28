// Заглушка вместо API. Участник 3 заменяет этот адаптер на реальный источник.
// Все примеры синтетические, это не статистика транспорта Сургута.
export async function loadTransportData() {
  const schedule = [], arrivals = [], coverage = [];
  for (const date of ['2026-10-30', '2026-11-27', '2026-11-28']) {
    const dayType = date === '2026-11-28' ? 'weekend' : 'weekday';
    for (const routeId of ['10', '25']) {
      for (const stopId of ['central', 'university']) {
        for (let i = 0; i < 6; i++) {
          const planned = `${date}T08:${String(i * 10).padStart(2, '0')}:00+05:00`;
          const recordId = `${date}-${routeId}-${stopId}-${i}`;
          schedule.push({ id: recordId, tripId: `${date}-${routeId}-${i}`, routeId, directionId: 'outbound', stopId, dayType, plannedAt: planned, cancelled: i === 5 });
          if (i === 3 || i === 4 || i === 5) continue;
          const delay = routeId === '25' ? [-2, 7, 12][i] : [0, 2, 5][i];
          arrivals.push({ id: `fact-${recordId}`, tripId: `${date}-${routeId}-${i}`, routeId, directionId: 'outbound', stopId, arrivedAt: new Date(Date.parse(planned) + delay * 60_000).toISOString(), vehicleId: `bus-${routeId}-${i}`, source: 'observed' });
        }
        // Наблюдения надёжны до 09:00: окно рейса 08:30 покрыто,
        // окно 08:40 уже нет. Поэтому первый пропущен, второй — unknown.
        coverage.push({ routeId, directionId: 'outbound', stopId, start: `${date}T07:00:00+05:00`, end: `${date}T09:00:00+05:00`, reliable: true });
      }
    }
  }
  arrivals.push({ id: 'bad-time', routeId: '10', directionId: 'outbound', stopId: 'central', arrivedAt: 'not-a-date', source: 'gps' });
  arrivals.push({ ...arrivals[0], id: 'prediction-only', source: 'prediction' });
  arrivals.push({ ...arrivals[0], id: 'duplicate-ping' });
  return { asOf: '2026-11-28T12:00:00+05:00', schedule, arrivals, coverage };
}
