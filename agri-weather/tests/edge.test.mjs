import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEdge } from '../server/edge.mjs';
import { memoryBackend } from '../js/api/cache.js';
import { RAW, MODEL_IDS } from './helpers.mjs';
import { normalizeForecast, normalizeModels, normalizeEnsemble } from '../js/core/series.js';
import { normalizeDaily } from '../js/api/openmeteo.js';

async function boot(over = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'agrowx-'));
  const edge = await createEdge({
    port: 0, token: 'secret-token', dataDir: dir, backend: memoryBackend(), log: () => {}, autoRefresh: false, sample: true,
    loader: async () => ({ fc: normalizeForecast(RAW.forecast, { fetchedAt: RAW.capturedAt }), models: normalizeModels(RAW.models, MODEL_IDS), ens: { byModel: { ecmwf_ifs025: normalizeEnsemble(RAW.ens_ecmwf), gfs025: normalizeEnsemble(RAW.ens_gfs) } }, daily: normalizeDaily(RAW.daily), air: null, errors: [] }),
    ...over,
  });
  const base = `http://127.0.0.1:${edge.port}`;
  const call = (path, o = {}) => fetch(base + path, { ...o, headers: { authorization: 'Bearer secret-token', 'content-type': 'application/json', ...(o.headers ?? {}) } });
  return { edge, base, call, done: async () => { await edge.close(); await rm(dir, { recursive: true, force: true }); } };
}

test('edge refuses to bind publicly without a token', async () => {
  await assert.rejects(() => createEdge({ host: '0.0.0.0', port: 0, token: '', dataDir: join(tmpdir(), 'agrowx-x'), backend: memoryBackend(), autoRefresh: false, log: () => {} }), /TOKEN is required/);
});

test('edge: auth, telemetry ingest, validation and limits', async () => {
  const t = await boot();
  try {
    assert.equal((await fetch(`${t.base}/api/gate`)).status, 401, 'API needs the token');
    assert.equal((await fetch(`${t.base}/healthz`)).status, 200, 'health check is open');
    const ok = await t.call('/api/telemetry', { method: 'POST', body: JSON.stringify([{ ts: Date.now(), t: 30, rh: 40, wind: 3 }, { ts: Date.now() + 3600e3, t: 1 }, 'junk']) });
    assert.deepEqual(await ok.json(), { accepted: 1, rejected: 2 }); // future timestamp and junk are rejected
    assert.equal((await t.call('/api/telemetry', { method: 'POST', body: 'not json' })).status, 400);
    assert.equal((await t.call('/api/telemetry', { method: 'POST', body: JSON.stringify({ x: 'a'.repeat(70000) }) })).status, 413);
    const got = await (await t.call('/api/telemetry?since=0')).json();
    assert.equal(got.samples.length, 1);
    assert.equal(got.samples[0].t, 30);
  } finally { await t.done(); }
});

test('edge: gate is NO_GO for sample data, carries an expiry and rejects unknown missions', async () => {
  const t = await boot();
  try {
    const g = await (await t.call('/api/gate?mission=spray')).json();
    assert.equal(g.schema, 1);
    assert.equal(g.verdict, 'NO_GO'); // loader marked as sample: never fit for operation
    assert.ok(g.validUntil > g.issued && g.validUntil - g.issued <= 900);
    assert.equal((await t.call('/api/gate?mission=evil')).status, 400);
    const st = await (await t.call('/api/state')).json();
    assert.equal(st.ready, true);
  } finally { await t.done(); }
});

test('edge: gate is NO_GO with no forecast at all', async () => {
  const t = await boot({ loader: async () => { throw new Error('offline'); } });
  try {
    await t.edge.refresh();
    const g = await (await t.call('/api/gate?mission=scout')).json();
    assert.equal(g.verdict, 'NO_GO');
    assert.equal(g.reasons[0].id, 'no-data');
  } finally { await t.done(); }
});

test('edge: static files are allow-listed and traversal is blocked', async () => {
  const t = await boot();
  try {
    assert.equal((await fetch(`${t.base}/`)).status, 200);
    assert.equal((await fetch(`${t.base}/js/main.js`)).status, 200);
    assert.equal((await fetch(`${t.base}/server/edge.mjs`)).status, 404, 'server code is not served');
    assert.equal((await fetch(`${t.base}/package.json`)).status, 404);
    assert.equal((await fetch(`${t.base}/js/%2e%2e/package.json`)).status, 404);
    assert.equal((await fetch(`${t.base}/data/config.json`)).status, 404);
  } finally { await t.done(); }
});

test('edge: config PUT is sanitised and the token is never echoed', async () => {
  const t = await boot();
  try {
    const r = await t.call('/api/config', { method: 'PUT', body: JSON.stringify({ vehicle: { windCaution: 9999, windStop: 12 }, edge: { token: 'x', url: 'http://a.b' }, location: { lat: 12.5, lon: 77.5, name: '<b>X</b>' } }) });
    assert.equal(r.status, 200);
    const c = await (await t.call('/api/config')).json();
    assert.equal(c.vehicle.windCaution, 10, 'out-of-range value falls back to the default');
    assert.equal(c.edge.token, '');
    assert.ok(!c.location.name.includes('<'));
  } finally { await t.done(); }
});
