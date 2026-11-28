// SmartTransport API v10, раздел 3 документации организаторов.
// Только чтение. Использовать на сервере: токен передаётся в теле запроса.
const integer = (v, name) => {
  if (!Number.isSafeInteger(v) || v < 0) throw new Error(`${name}: нужно неотрицательное целое число`);
  return v;
};
const COMMANDS = new Set([
  'getRoutes.php', 'getRouteById.php', 'getStationRoutes.php',
  'getStationSchedules.php', 'getVehiclesAnimation.php',
  'getStationForecasts.php', 'getVehicleForecasts.php',
]);
export class SmartTransportError extends Error {
  constructor(code) {
    super(`SmartTransport: ${code}`);
    this.name = 'SmartTransportError';
    this.code = code;
  }
}
function dateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('date: нужна дата YYYY-MM-DD');
  const t = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== value) throw new Error('date: несуществующая дата');
  return value;
}
function paging({ skip = 0, take = 100 } = {}) {
  integer(skip, 'skip'); integer(take, 'take');
  if (take < 1 || take > 1000) throw new Error('take: от 1 до 1000 (локальный лимит клиента)');
  return { skip, take };
}
function endpoint(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Нужен абсолютный URL API'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Нужен HTTPS URL без пароля, query и фрагмента');
  return url;
}

export class SmartTransportClient {
  #token;
  #region;
  #fetch;
  #base;
  #gateway;
  #timeout;
  constructor({ baseUrl, gatewayUrl, regionId, token, timeoutMs = 15000, fetchImpl = globalThis.fetch } = {}) {
    // PDF перечисляет пути, но не сообщает сервер. Если у поставщика единая
    // точка входа, её точный URL явно передаётся как gatewayUrl.
    if (Boolean(baseUrl) === Boolean(gatewayUrl)) throw new Error('Укажите либо baseUrl, либо gatewayUrl');
    this.#base = baseUrl ? endpoint(baseUrl) : null;
    if (this.#base && !this.#base.pathname.endsWith('/')) this.#base.pathname += '/';
    this.#gateway = gatewayUrl ? endpoint(gatewayUrl) : null;
    this.#region = integer(regionId, 'regionId');
    if (typeof token !== 'string' || !token.trim()) throw new Error('Нужен токен API');
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) throw new Error('timeoutMs: от 1 до 120000');
    if (typeof fetchImpl !== 'function') throw new Error('Нужен fetch');
    this.#token = token; this.#fetch = fetchImpl; this.#timeout = timeoutMs;
  }
  async #request(command, data) {
    if (!COMMANDS.has(command)) throw new Error('Команда не поддерживается');
    const url = this.#gateway ?? new URL(command, this.#base);
    let response;
    try {
      response = await this.#fetch(url, {
        method: 'POST', redirect: 'error',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ t: this.#token, ct: 26, cd: command, reg: this.#region, data }),
        signal: AbortSignal.timeout(this.#timeout),
      });
    } catch (error) {
      // Не включаем request body, URL, токен и текст ответа сервера в ошибку.
      throw new SmartTransportError(['TimeoutError', 'AbortError'].includes(error?.name) ? 'timeout' : 'network_error');
    }
    if (!response.ok) throw new SmartTransportError(`http_${response.status}`);
    let result;
    try { result = await response.json(); } catch { throw new SmartTransportError('invalid_json'); }
    if (!result || typeof result !== 'object') throw new SmartTransportError('invalid_response');
    if (result.r !== 'ok') throw new SmartTransportError(['fail', 'denied', 'no auth'].includes(result.r) ? result.r : 'invalid_response');
    if (!Array.isArray(result.data)) throw new SmartTransportError('invalid_data');
    return result.data;
  }
  getRoutes({ q = '', skip, take } = {}) {
    if (typeof q !== 'string') throw new Error('q: нужна строка');
    return this.#request('getRoutes.php', { q, ...paging({ skip, take }) });
  }
  getRouteById(id) { return this.#request('getRouteById.php', { id: integer(id, 'id') }); }
  getStationRoutes(sid) { return this.#request('getStationRoutes.php', { sid: integer(sid, 'sid') }); }
  getStationSchedules({ sid, rid, date }) {
    return this.#request('getStationSchedules.php', { sid: integer(sid, 'sid'), rid: integer(rid, 'rid'), date: dateOnly(date) });
  }
  getVehiclesAnimation({ routeIds = [], curk = 0, skip, take } = {}) {
    if (!Array.isArray(routeIds)) throw new Error('routeIds: нужен массив');
    return this.#request('getVehiclesAnimation.php', { rids: routeIds.map(id => integer(id, 'routeId')).join(','), curk: integer(curk, 'curk'), ...paging({ skip, take }) });
  }
  getStationForecasts(sid) { return this.#request('getStationForecasts.php', { sid: integer(sid, 'sid') }); }
  getVehicleForecasts(deviceCode) {
    if (typeof deviceCode !== 'string' || !deviceCode.trim()) throw new Error('deviceCode: нужна непустая строка');
    return this.#request('getVehicleForecasts.php', { deviceCode });
  }
}

// Преобразование плана намеренно требует функцию декодирования time:
// в PDF поле time описано пустым объектом, его фактическая структура неизвестна.
export function normalizeStationSchedule(records, { routeId, directionId, serviceDate, dayType, parseTime } = {}) {
  if (!Array.isArray(records) || typeof parseTime !== 'function') throw new Error('Нужны records и функция parseTime(time, record)');
  dateOnly(serviceDate);
  if (!['weekday', 'weekend', 'holiday'].includes(dayType)) throw new Error('Нужен dayType');
  if (![routeId, directionId].every(v => typeof v === 'string' && v.trim())) throw new Error('Нужны канонические routeId и directionId');
  const issues = [], schedule = [];
  for (const [index, r] of records.entries()) {
    try {
      if (!r || !Number.isSafeInteger(r.id) || !Number.isSafeInteger(r.stationId)) throw new Error();
      const plannedAt = parseTime(r.time, r);
      if (typeof plannedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(plannedAt) || !Number.isFinite(Date.parse(plannedAt)) || new Date(`${plannedAt.slice(0,10)}T00:00:00Z`).toISOString().slice(0,10) !== plannedAt.slice(0,10)) throw new Error();
      schedule.push({ id: JSON.stringify([serviceDate, routeId, directionId, r.id]), routeId, directionId, stopId: String(r.stationId), serviceDate, dayType, plannedAt });
    } catch { issues.push({ type: 'api_schedule', index, reason: 'invalid_record_or_time' }); }
  }
  // scheduleElementId и ord не объявляются tripId: документация этого не обещает.
  return { schedule, issues };
}
