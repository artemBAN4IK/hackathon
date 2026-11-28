import test from 'node:test';
import assert from 'node:assert/strict';
import { expandSchedule } from './calendar.js';
const template = { id: 's1', tripId: 't1', routeId: '10', stopId: 'A', directionId: 'out', validFrom: '2026-11-01', validTo: '2026-11-30', time: '24:05:00', dayTypes: ['weekday', 'holiday'] };
test('праздничное исключение и время после полуночи', () => {
  const result = expandSchedule([template], { from: '2026-11-27', to: '2026-11-28', dayOverrides: { '2026-11-28': 'holiday' } });
  assert.equal(result.length, 2);
  assert.equal(result[1].dayType, 'holiday');
  assert.equal(result[1].serviceDate, '2026-11-28');
  assert.equal(result[1].plannedAt, '2026-11-28T19:05:00.000Z');
});
test('смена сезона, пересечения версий и неверные даты', () => {
  assert.equal(expandSchedule([template], { from: '2026-12-01', to: '2026-12-02' }).length, 0);
  assert.throws(() => expandSchedule([template, { ...template, id: 's2' }], { from: '2026-11-27', to: '2026-11-27' }), /Пересечение/);
  assert.throws(() => expandSchedule([template], { from: '2026-02-30', to: '2026-03-01' }));
});
