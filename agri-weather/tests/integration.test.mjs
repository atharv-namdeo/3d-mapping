// End-to-end checks on REAL Open-Meteo payloads captured into assets/sample/nashik.json
// (Nashik, 9 Dec 2026, ~16:08 local). "now" is frozen at the capture time so results are deterministic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { run, inputs, RAW } from './helpers.mjs';
import { analyze, buildGate } from '../js/core/analysis.js';
import { MISSIONS } from '../js/core/gates.js';
import { normalizeForecast, normalizeModels, normalizeEnsemble, indexAt } from '../js/core/series.js';
import { TelemetryBuffer } from '../js/core/sensors.js';

const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `expected ${b} ±${tol}, got ${a}`);

test('real payload normalises: hourly rows, 15-min series, daily, current', () => {
  const fc = normalizeForecast(RAW.forecast, { fetchedAt: RAW.capturedAt });
  assert.equal(fc.rows.length, 216);
  assert.equal(fc.rows[1].t - fc.rows[0].t, 3600);
  assert.ok(fc.m15.length >= 90);
  assert.equal(fc.daily.length, 9);
  assert.ok(fc.current && Number.isFinite(fc.current.t2));
  assert.equal(fc.meta.utcOffset, 19800);
  const nulls = fc.rows.filter((r) => r.t2 === null || r.w10 === null || r.gust === null).length;
  assert.equal(nulls, 0);
});
test('real payload: multi-model and ensemble normalisation, empty models skipped', () => {
  const ids = ['ecmwf_ifs025', 'ecmwf_aifs025_single', 'gfs_seamless', 'icon_seamless', 'gem_seamless', 'ukmo_seamless', 'meteofrance_seamless', 'jma_seamless', 'cma_grapes_global', 'gfs_graphcast025'];
  const m = normalizeModels(RAW.models, ids);
  assert.ok(Object.keys(m.models).length >= 8);
  for (const id of m.skipped) assert.ok(!(id in m.models));
  assert.ok('ecmwf_aifs025_single' in m.models, 'AI model present');
  assert.ok(m.models.ecmwf_aifs025_single.gust.every((v) => v === null), 'AIFS has no gust output (known); handled as missing');
  const e = normalizeEnsemble(RAW.ens_ecmwf);
  assert.equal(e.members.gust.length, 51);
  assert.equal(normalizeEnsemble(RAW.ens_gfs).members.gust.length, 31);
});
test('bad payloads throw rather than yield silent GO', () => {
  assert.throws(() => normalizeForecast({ error: true, reason: 'nope' }), /nope/);
  assert.throws(() => normalizeForecast(null));
  assert.throws(() => normalizeModels({}, ['a']));
  assert.throws(() => normalizeEnsemble(null));
});

const A = run({}, { crop: { id: 'maize', sowDate: '2026-11-01' } });
test('analysis: structure and invariants', () => {
  assert.ok(A.i0 >= 0 && A.rows[A.i0].t <= A.nowT && A.nowT < A.rows[A.i0].t + 3600);
  for (const m of MISSIONS) {
    const x = A.missions[m.id];
    assert.equal(x.hourly.length, A.rows.length);
    assert.ok(x.hourly.every((h) => [0, 1, 2].includes(h.level)));
    assert.ok([0, 1, 2].includes(x.level));
    for (const w of x.windows) { assert.ok(w.endT > w.startT); assert.ok(w.hours >= Math.ceil(x.durationH * 1.2)); assert.ok(x.hourly.slice(w.startIdx, w.endIdx + 1).every((h) => h.level === 0)); }
  }
  assert.equal(A.fresh.grade, 'fresh');
});
test('analysis: derived values are physically consistent', () => {
  for (const r of A.rows) {
    assert.ok(r.td <= r.t2 + 0.01, 'dew point never exceeds air temperature');
    assert.ok(r.tw <= r.t2 + 0.01 && r.tw >= r.td - 1, 'wet bulb between dew point and air temperature (±1)');
    assert.ok(r.dT >= -0.01);
    assert.ok(r.w2 <= r.w10 + 1e-9, '2 m wind is no stronger than 10 m wind');
    assert.ok(r.traf >= 0 && r.traf <= 100);
    assert.ok(r.dryAhead >= 0 && r.dryAhead <= 48);
    assert.ok([0, 1, 2].includes(r.light));
  }
});
test('analysis: at the frozen moment (hot, dry, 16:08) spraying is NO-GO because of Delta-T / humidity', () => {
  const s = A.missions.spray;
  assert.equal(s.level, 2);
  const ids = s.reasons.filter((r) => r.level === 2).map((r) => r.id);
  assert.ok(ids.includes('dT'), `reasons: ${ids}`);
  assert.ok(A.now.dT > 10);
});
test('analysis: night hours are CAUTION for a camera-navigated rover unless night operations are enabled', () => {
  const night = A.rows.findIndex((r, i) => i > A.i0 && r.sunElev < -10);
  assert.ok(night > 0);
  assert.equal(A.missions.scout.hourly[night].level, 1);
  const B = run({}, { vehicle: { nightOps: true } });
  assert.equal(B.missions.scout.hourly[night].level, 0);
});
test('analysis: GDD, stage, water balance and planting are populated and plausible', () => {
  const g = A.agro.gdd;
  assert.ok(g.cumToDate > 300 && g.cumToDate < 800, `GDD ${g.cumToDate}`);
  assert.equal(g.stage.name, 'Vegetative');
  const w = A.agro.water;
  near(w.TAW, 150, 0.01); near(w.RAW, 82.5, 0.01);
  assert.ok(w.today.dr >= 0 && w.today.dr <= w.TAW);
  assert.equal(A.agro.planting.need, 10);
});
test('analysis: without a sowing date there is no GDD and Kc_mid is assumed', () => {
  const C = run({}, {});
  assert.equal(C.agro.gdd, null);
  assert.equal(C.agro.water.assumedKcMid, true);
});
test('analysis: sample data can never produce a GO', () => {
  const S = run({ sample: true });
  for (const m of MISSIONS) assert.equal(S.missions[m.id].level, 2);
  assert.equal(S.fresh.grade, 'sample');
  assert.equal(buildGate(S, 'scout').verdict, 'NO_GO');
  assert.equal(buildGate(S, 'scout').sample, true);
});
test('analysis: stale data degrades to CAUTION, dead data to NO-GO', () => {
  const base = inputs();
  const stale = analyze({ ...base, fc: { ...base.fc, meta: { ...base.fc.meta, fetchedAt: RAW.capturedAt - 7 * 3600e3 } } });
  assert.equal(stale.fresh.grade, 'stale');
  for (const m of MISSIONS) assert.ok(stale.missions[m.id].level >= 1);
  assert.ok(stale.missions.scout.reasons.some((r) => r.id === 'data'));
  const dead = analyze({ ...base, fc: { ...base.fc, meta: { ...base.fc.meta, fetchedAt: RAW.capturedAt - 30 * 3600e3 } } });
  assert.equal(dead.fresh.grade, 'dead');
  for (const m of MISSIONS) assert.equal(dead.missions[m.id].level, 2);
});
test('analysis: a forecast that does not cover "now" is NO-GO, never GO', () => {
  const far = analyze({ ...inputs(), nowMs: RAW.capturedAt + 20 * 86400e3 });
  assert.equal(far.i0, -1);
  for (const m of MISSIONS) assert.equal(far.missions[m.id].level, 2);
});
test('analysis: lower thresholds change the verdict (config is honoured)', () => {
  const calm = run({}, { vehicle: { windCaution: 0.5, windStop: 1.0, gustCaution: 2, gustStop: 3 }, mission: 'scout' });
  assert.equal(calm.missions.scout.level, 2);
  assert.ok(calm.missions.scout.reasons.some((r) => r.id === 'wind' || r.id === 'gust'));
});
test('analysis: low model agreement widens the margin and raises a hazard', () => {
  const b = inputs();
  const t = b.models.t;
  const mk = (w) => ({ t, t2: t.map(() => 25), w10: t.map(() => w), precip: t.map(() => 0), gust: t.map(() => w + 2), cloud: t.map(() => 10) });
  const X = analyze({ ...b, models: { models: { a: mk(1), b: mk(8), c: mk(15) }, skipped: [] } });
  assert.equal(X.confidence.grade, 'low');
  assert.equal(X.margin, 1.25);
  assert.ok(X.hazards.some((h) => h.key === 'lowconf'));
});

function tel(over, n = 6, now = RAW.capturedAt) {
  return Array.from({ length: n }, (_, i) => ({ ts: now - (n - 1 - i) * 10000, source: 'test', t: 31, rh: 30, p: 950, wind: 2, gust: 3, wdir: 180, ...over }));
}
test('live sensors override the model for "now" and are reported', () => {
  const S = run({ telemetry: tel({ wind: 16, gust: 22 }) });
  assert.ok(S.live.fields.includes('wind') && S.live.fields.includes('gust'));
  near(S.now.w10, 16, 1e-9);
  assert.equal(S.missions.scout.level, 2);
  assert.ok(S.hazards.some((h) => h.key === 'gust'));
});
test('a faulty sensor (out of range) is NOT used and raises a fault hazard', () => {
  const S = run({ telemetry: tel({ wind: 200 }) });
  assert.ok(!S.live.fields.includes('wind'));
  assert.ok(S.now.w10 < 10);
  assert.ok(S.hazards.some((h) => h.key === 'sensor-wind'));
});
test('stale telemetry is ignored', () => {
  const S = run({ telemetry: tel({ wind: 16 }, 3, RAW.capturedAt - 600000) });
  assert.equal(S.live.fields.length, 0);
});
test('rover rain gauge forces a rain verdict even when the model is dry', () => {
  const S = run({ telemetry: tel({ rain: 6 }) });
  assert.ok(S.now.pr >= 6);
  assert.ok(S.missions.spray.level === 2 && S.missions.spray.reasons.some((r) => r.id === 'rain' && r.level === 2));
});
test('telemetry SoC is used for the energy plan; otherwise 80 % is assumed and flagged', () => {
  assert.equal(A.rover.energy.socAssumed, true);
  const S = run({ telemetry: tel({ soc: 35 }) });
  assert.equal(S.rover.energy.socAssumed, false); assert.equal(S.rover.energy.soc0, 35);
});

test('gate JSON schema: verdict, validity window, reasons, next window', () => {
  const g = buildGate(A, 'scout');
  assert.equal(g.schema, 1);
  assert.ok(['GO', 'CAUTION', 'NO_GO'].includes(g.verdict));
  assert.equal(g.validUntil - g.issued, 900);
  assert.equal(g.mission, 'scout');
  assert.ok(Array.isArray(g.reasons));
  assert.match(g.note, /NO_GO/);
  assert.doesNotThrow(() => JSON.stringify(g));
  const nw = buildGate(A, 'scout').nextWindow;
  if (nw) assert.ok(nw.end > nw.start && nw.latestStart <= nw.end);
});
test('analysis never emits NaN/undefined in verdict-bearing fields', () => {
  for (const m of MISSIONS) {
    const x = A.missions[m.id];
    for (const h of x.hourly) { assert.ok(Number.isFinite(h.level) && Number.isFinite(h.fill)); }
    for (const r of x.reasons) assert.ok(typeof r.label === 'string' && Number.isFinite(r.level));
  }
});
test('indexAt handles edges', () => {
  const rows = [{ t: 0 }, { t: 3600 }, { t: 7200 }];
  assert.equal(indexAt(rows, 3599), 0); assert.equal(indexAt(rows, 3600), 1); assert.equal(indexAt(rows, 10800), -1); assert.equal(indexAt(rows, -1), -1);
});
