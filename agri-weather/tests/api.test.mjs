import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchJSON, resetBreakers, HttpError } from '../js/api/http.js';
import { cached, memoryBackend } from '../js/api/cache.js';
import * as om from '../js/api/openmeteo.js';
import { HOURLY_VARS } from '../js/core/series.js';

const sleep = async () => {};
const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test('fetchJSON retries 5xx and network errors then succeeds', async () => {
  resetBreakers();
  let n = 0;
  const f = async () => { n++; if (n === 1) throw new Error('boom'); if (n === 2) return resp(503, {}); return resp(200, { ok: 1 }); };
  assert.deepEqual(await fetchJSON('https://a.test/x', { fetchImpl: f, sleep }), { ok: 1 });
  assert.equal(n, 3);
});
test('fetchJSON does not retry client errors and surfaces the server reason', async () => {
  resetBreakers();
  let n = 0;
  const f = async () => { n++; return resp(400, { reason: 'Cannot initialize WeatherVariable' }); };
  await assert.rejects(fetchJSON('https://b.test/x', { fetchImpl: f, sleep }), /Cannot initialize/);
  assert.equal(n, 1);
});
test('fetchJSON retries 429 and gives up after the retry budget', async () => {
  resetBreakers();
  let n = 0;
  await assert.rejects(fetchJSON('https://c.test/x', { fetchImpl: async () => { n++; return resp(429, {}); }, sleep, retries: 2 }), HttpError);
  assert.equal(n, 3);
});
test('circuit breaker opens after repeated failures and stops hammering the origin', async () => {
  resetBreakers();
  let n = 0;
  let clock = 0;
  const f = async () => { n++; throw new Error('down'); };
  for (let i = 0; i < 4; i++) await assert.rejects(fetchJSON('https://d.test/x', { fetchImpl: f, sleep, retries: 0, now: () => clock }));
  const before = n;
  await assert.rejects(fetchJSON('https://d.test/x', { fetchImpl: f, sleep, retries: 0, now: () => clock }), /temporarily unavailable/);
  assert.equal(n, before);
  clock += 31000; // breaker closes
  await assert.rejects(fetchJSON('https://d.test/x', { fetchImpl: f, sleep, retries: 0, now: () => clock }), /Network error/);
  assert.equal(n, before + 1);
});
test('fetchJSON times out a hung request', async () => {
  resetBreakers();
  const f = (url, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  await assert.rejects(fetchJSON('https://e.test/x', { fetchImpl: f, sleep, retries: 0, timeoutMs: 20 }), /timed out/);
});

test('cache: fresh hit does not call the loader; expired entry reloads', async () => {
  const b = memoryBackend();
  let n = 0; let clock = 1000;
  const load = async () => ++n;
  const o = { backend: b, now: () => clock };
  assert.equal((await cached('k', 100, load, o)).value, 1);
  clock += 50; const hit = await cached('k', 100, load, o);
  assert.equal(hit.value, 1); assert.equal(hit.source, 'cache'); assert.equal(n, 1);
  clock += 100; assert.equal((await cached('k', 100, load, o)).value, 2);
});
test('cache: loader failure returns the stale entry, flagged; no entry → throws', async () => {
  const b = memoryBackend();
  let clock = 0;
  const o = { backend: b, now: () => clock };
  await cached('k', 10, async () => 'v1', o);
  clock = 5000;
  const r = await cached('k', 10, async () => { throw new Error('offline'); }, o);
  assert.equal(r.value, 'v1'); assert.equal(r.stale, true); assert.match(r.error, /offline/); assert.equal(r.fetchedAt, 0);
  await assert.rejects(cached('other', 10, async () => { throw new Error('offline'); }, o), /offline/);
  clock = 1e12; // older than staleMax
  await assert.rejects(cached('k', 10, async () => { throw new Error('offline'); }, { ...o, staleMaxMs: 1000 }), /offline/);
});
test('cache: a failing storage backend never breaks a live fetch', async () => {
  const bad = { get: async () => { throw new Error('x'); }, set: async () => { throw new Error('y'); } };
  assert.equal((await cached('k', 10, async () => 42, { backend: bad })).value, 42);
});

test('URL builders request what the normalisers expect', () => {
  const u = new URL(om.forecastURL(19.9975, 73.7898, { tiltDeg: 20, azDeg: 0 }));
  const q = u.searchParams;
  assert.equal(u.origin, 'https://api.open-meteo.com');
  assert.equal(q.get('timeformat'), 'unixtime'); assert.equal(q.get('wind_speed_unit'), 'ms'); assert.equal(q.get('timezone'), 'auto');
  assert.deepEqual(q.get('hourly').split(','), HOURLY_VARS);
  assert.equal(q.get('tilt'), '20'); assert.equal(q.get('past_days'), '2');
  assert.equal(q.get('latitude'), '19.9975');
  const m = new URL(om.modelsURL(1, 2, ['a', 'b'])).searchParams;
  assert.equal(m.get('models'), 'a,b');
  assert.equal(new URL(om.ensembleURL(1, 2, 'gfs025')).origin, 'https://ensemble-api.open-meteo.com');
  assert.equal(new URL(om.geocodeURL('São Paulo & co')).searchParams.get('name'), 'São Paulo & co');
  assert.match(om.archiveURL(1, 2, '2026-01-01', '2026-02-01'), /start_date=2026-01-01&end_date=2026-02-01/);
});
test('getForecast uses the cache and falls back to stale data when the API is down', async () => {
  const { RAW } = await import('./helpers.mjs');
  const b = memoryBackend();
  let clock = 1_000_000;
  let up = true;
  const http = { fetchImpl: async () => { if (!up) throw new Error('offline'); return resp(200, RAW.forecast); }, sleep, retries: 0 };
  const panel = { tiltDeg: 20, azDeg: 0 };
  const a = await om.getForecast(19.9975, 73.7898, panel, { backend: b, now: () => clock, http });
  assert.equal(a.source, 'live'); assert.equal(a.data.rows.length, 216);
  clock += 5 * 60e3;
  assert.equal((await om.getForecast(19.9975, 73.7898, panel, { backend: b, now: () => clock, http })).source, 'cache');
  clock += 30 * 60e3; up = false;
  const s = await om.getForecast(19.9975, 73.7898, panel, { backend: b, now: () => clock, http });
  assert.equal(s.stale, true); assert.equal(s.data.rows.length, 216);
  assert.equal(s.data.meta.fetchedAt, 1_000_000); // data age reflects the original fetch, not "now"
});
test('getModels tolerates one failing batch', async () => {
  const { RAW } = await import('./helpers.mjs');
  let calls = 0;
  const http = { fetchImpl: async (url) => { calls++; if (calls === 1) throw new Error('flaky'); return resp(200, RAW.models); }, sleep, retries: 0 };
  resetBreakers();
  const r = await om.getModels(19.9975, 73.7898, ['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'gem_seamless'], { backend: memoryBackend(), http });
  assert.ok(r.data.errors.length >= 1);
  assert.ok(Object.keys(r.data.models).length >= 1);
});
