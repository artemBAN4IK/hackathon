import test from 'node:test';
import assert from 'node:assert/strict';
import { SmartTransportClient, normalizeStationSchedule } from './smarttransport.js';

const setup = (fetchImpl, extra = {}) => new SmartTransportClient({ baseUrl: 'https://transport.example/api/', regionId: 42, token: 'fixture-secret', fetchImpl, ...extra });
test('v10: POST, ct=26, cd, reg, токен и пути методов', async () => {
  const requests = [];
  const client = setup(async (url, options) => { requests.push([String(url), options]); return { ok: true, json: async () => ({ r: 'ok', data: [] }) }; });
  await client.getRoutes({ q: '10', take: 10 });
  await client.getRouteById(1);
  await client.getStationRoutes(2);
  await client.getStationSchedules({ sid: 2, rid: 1, date: '2026-11-28' });
  await client.getVehiclesAnimation({ routeIds: [1, 3], curk: 17 });
  await client.getStationForecasts(2);
  await client.getVehicleForecasts('bus-7');
  assert.equal(requests.length, 7);
  assert.equal(requests[0][0], 'https://transport.example/api/getRoutes.php');
  assert.equal(requests[0][1].method, 'POST');
  assert.equal(requests[0][1].redirect, 'error');
  assert.deepEqual(JSON.parse(requests[0][1].body), { t: 'fixture-secret', ct: 26, cd: 'getRoutes.php', reg: 42, data: { q: '10', skip: 0, take: 10 } });
  assert.equal(JSON.parse(requests[4][1].body).data.rids, '1,3');
  assert.equal(JSON.parse(requests[4][1].body).data.curk, 17);
});
test('единая точка входа задаётся явно; тело запроса сохраняет cd', async () => {
  let target, body;
  const client = setup(async (url, options) => { target = String(url); body = JSON.parse(options.body); return { ok: true, json: async () => ({ r: 'ok', data: [] }) }; }, { baseUrl: undefined, gatewayUrl: 'https://transport.example/gateway' });
  await client.getRouteById(1);
  assert.equal(target, 'https://transport.example/gateway');
  assert.equal(body.cd, 'getRouteById.php');
  assert.ok(!JSON.stringify(client).includes('fixture-secret'));
});
test('ошибки доступа, HTTP, JSON, таймаут и сеть не раскрывают секрет', async () => {
  for (const r of ['fail', 'denied', 'no auth', 'unexpected']) {
    const client = setup(async () => ({ ok: true, json: async () => ({ r, message: 'fixture-secret', data: [] }) }));
    await assert.rejects(client.getRoutes(), e => !e.message.includes('fixture-secret') && e.name === 'SmartTransportError');
  }
  await assert.rejects(setup(async () => ({ ok: false, status: 503 })).getRoutes(), /http_503/);
  await assert.rejects(setup(async () => ({ ok: true, json: async () => { throw Error(); } })).getRoutes(), /invalid_json/);
  await assert.rejects(setup(async () => ({ ok: true, json: async () => ({ r: 'ok', data: {} }) })).getRoutes(), /invalid_data/);
  await assert.rejects(setup(async () => { throw new DOMException('fixture-secret', 'TimeoutError'); }).getRoutes(), /timeout/);
  await assert.rejects(setup(async () => { throw Error('fixture-secret'); }).getRoutes(), /network_error/);
});
test('валидация конфигурации и аргументов до сетевого запроса', () => {
  assert.throws(() => setup(() => {}, { token: '' }), /токен/);
  assert.throws(() => setup(() => {}, { baseUrl: 'http://transport.example' }), /HTTPS/);
  const client = setup(() => { throw Error('Не должен вызываться'); });
  assert.throws(() => client.getRouteById('1'), /целое/);
  assert.throws(() => client.getRoutes({ take: 0 }), /take/);
  assert.throws(() => client.getStationSchedules({ sid: 1, rid: 2, date: '2026-02-30' }), /дата/);
});
test('нормализация плана требует явного разбора time и сохраняет диагностику', () => {
  const context = { routeId: '10', directionId: 'subroute-1', serviceDate: '2026-11-28', dayType: 'weekend' };
  assert.throws(() => normalizeStationSchedule([], context), /parseTime/);
  const result = normalizeStationSchedule([{ id: 1, stationId: 2, time: { fixtureTime: '08:00:00' }, scheduleElementId: 3 }, null], { ...context, parseTime: t => `${context.serviceDate}T${t.fixtureTime}+05:00` });
  assert.equal(result.schedule[0].plannedAt, '2026-11-28T08:00:00+05:00');
  assert.equal(result.schedule[0].stopId, '2');
  assert.equal(result.schedule[0].tripId, undefined);
  assert.equal(result.issues.length, 1);
});
