import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, buildDashboard, toCsv } from './analytics.js';

const time = minute => new Date(Date.parse('2026-11-28T08:00:00+05:00') + minute * 60000).toISOString();
const plan = (id, minute, extra = {}) => ({ id, routeId: '10', stopId: 'A', directionId: 'out', plannedAt: time(minute), dayType: 'weekend', ...extra });
const fact = (id, minute, extra = {}) => ({ id, routeId: '10', stopId: 'A', directionId: 'out', arrivedAt: time(minute), source: 'observed', ...extra });
const coverage = [{ routeId: '10', stopId: 'A', directionId: 'out', start: time(-60), end: time(120), reliable: true }];
const run = (schedule, arrivals = [], extra = {}, options = {}) => analyze({ asOf: time(180), schedule, arrivals, coverage, ...extra }, options);

test('знак дельты, точные границы допуска и локальный час', () => {
  const r = run([plan('a', 0), plan('b', 20), plan('c', 40), plan('d', 60)], [fact('a', -1), fact('b', 23), fact('c', 38), fact('d', 64)]);
  assert.deepEqual(r.rows.map(r => r.status), ['on_time', 'on_time', 'early', 'late']);
  assert.deepEqual(r.rows.map(r => r.deltaMinutes), [-1, 3, -2, 4]);
  assert.equal(r.rows[0].hour, 8);
  assert.equal(r.summary.onTimeObservedPercent, 50);
  assert.equal(r.summary.meanDelayMinutes, 1.75);
  assert.equal(r.summary.medianDelayMinutes, 1.5);
});
test('пропуск требует завершённого окна и надёжного покрытия', () => {
  assert.equal(run([plan('a', 0)]).rows[0].status, 'missed');
  assert.equal(run([plan('a', 0)], [], { coverage: [] }).rows[0].status, 'unknown');
  assert.equal(run([plan('a', 0)], [], { asOf: time(30) }).rows[0].status, 'pending');
  assert.equal(run([plan('a', 0, { cancelled: true })]).rows[0].status, 'cancelled');
});
test('пробел в телеметрии не позволяет объявить пропуск', () => {
  const segments = [{ ...coverage[0], end: time(0) }, { ...coverage[0], start: time(1) }];
  assert.equal(run([plan('a', 0)], [], { coverage: segments }).rows[0].status, 'unknown');
  segments[1].start = time(0);
  assert.equal(run([plan('a', 0)], [], { coverage: segments }).rows[0].status, 'missed');
});
test('глобальное сопоставление сохраняет две пары вместо жадного выбора', () => {
  const r = run([plan('a', 0), plan('b', 10)], [fact('x', 9), fact('y', 20)], {}, { matchEarlyMinutes: 1, matchLateMinutes: 10 });
  assert.deepEqual(r.rows.map(r => r.arrivalId), ['x', 'y']);
});
test('tripId имеет приоритет, в том числе при обгоне; чужой рейс не подменяется', () => {
  const r = run([plan('a', 0, { tripId: 'a' }), plan('b', 10, { tripId: 'b' })], [fact('b', 9, { tripId: 'b' }), fact('a', 12, { tripId: 'a' })]);
  assert.deepEqual(r.rows.map(r => r.arrivalId), ['a', 'b']);
  assert.equal(run([plan('a', 0, { tripId: 'a' })], [fact('b', 0, { tripId: 'b' })]).unmatchedArrivals.length, 1);
});
test('направления и остановки изолированы; мост ID поддерживается', () => {
  assert.equal(run([plan('a', 0)], [fact('b', 0, { directionId: 'back' })]).rows[0].status, 'missed');
  const r = run([plan('a', 0)], [fact('b', 0, { stopId: 'external' })], { bridge: { arrivals: { stopId: { external: 'A' } } } });
  assert.equal(r.rows[0].status, 'on_time');
});
test('дубликаты, прогнозы, будущие факты и некорректные даты исключаются', () => {
  const r = run([plan('a', 0)], [fact('a', 0, { vehicleId: 'bus' }), fact('b', 0, { vehicleId: 'bus' }), fact('c', 0, { source: 'prediction' }), fact('d', 181), fact('e', 0, { arrivedAt: '2026-02-30T08:00:00+05:00' })]);
  assert.equal(r.issues.length, 4);
  assert.equal(r.summary.observed, 1);
  assert.equal(r.unmatchedArrivals.length, 0);
});
test('сдвоенное прибытие разных машин не удаляется как дубль', () => {
  const r = run([plan('a', 0), plan('b', 10)], [fact('a', 0, { vehicleId: 'bus1' }), fact('b', 1, { vehicleId: 'bus2' })]);
  assert.equal(r.summary.observed, 2);
  assert.equal(r.bunching.length, 1);
});
test('полночь, пустые группы, знаменатели и фильтры', () => {
  const r = run([plan('a', 0), plan('b', 10), plan('c', 20, { cancelled: true })], [fact('x', 0)]);
  assert.equal(r.summary.onTimeAssessedPercent, 50);
  assert.equal(r.summary.onTimeObservedPercent, 100);
  assert.equal(buildDashboard(r.rows, { routeId: 'absent' }).summary.meanDelayMinutes, null);
  assert.equal(buildDashboard(r.rows, { hourFrom: 8, hourTo: 9 }).rows.length, 3);
  const midnight = analyze({ asOf: '2026-11-29T01:00:00+05:00', schedule: [plan('night', 0, { plannedAt: '2026-11-28T23:59:00+05:00' })], arrivals: [fact('night', 0, { arrivedAt: '2026-11-29T00:02:00+05:00' })] });
  assert.equal(midnight.rows[0].deltaMinutes, 3);
  assert.equal(midnight.rows[0].date, '2026-11-28');
});
test('CSV экранирует кавычки и формулы, отрицательная дельта остаётся числом', () => {
  const csv = toCsv([{ id: '=HYPERLINK("x")', deltaMinutes: -2 }]);
  assert.ok(csv.includes("'=HYPERLINK"));
  assert.ok(csv.includes('"-2"'));
});
test('вход и настройки проверяются, порядок входных данных не влияет на пары', () => {
  assert.throws(() => analyze({ schedule: [], arrivals: [], asOf: 'yesterday' }));
  assert.throws(() => run([], [], {}, { matchLateMinutes: -1 }));
  const ps = [plan('b', 10), plan('a', 0)], fs = [fact('y', 11), fact('x', 1)];
  assert.deepEqual(run(ps, fs).rows, run([...ps].reverse(), [...fs].reverse()).rows);
});
test('дефектные наблюдения и интервалы покрытия дают диагностику', () => {
  const r = run([plan('a', 0)], [fact('stuck', 0, { quality: 'stuck' })], { coverage: [null, { ...coverage[0], reliable: false }] });
  assert.equal(r.rows[0].status, 'unknown');
  assert.equal(r.issues.length, 2);
  assert.throws(() => run([], [], { coverage: {} }), /массивом/);
});
