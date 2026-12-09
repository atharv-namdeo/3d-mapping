import test from 'node:test';
import assert from 'node:assert/strict';
import * as ba from '../js/core/baro.js';
import { BiasEMA, RLS, rlsFeatures, Verifier } from '../js/core/bias.js';
import { normalizeTelemetry, qualityFlags, TelemetryBuffer, isSpike } from '../js/core/sensors.js';
import { consensus, overallConfidence, hourConfidence } from '../js/core/consensus.js';
import { makeEnsemble } from '../js/core/ensemble.js';
import { rainEta } from '../js/core/nowcast.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b} ±${tol}, got ${a}`);

test('pressure tide: peaks at 10:00 / 22:00, troughs at 04:00 / 16:00, shrinks with latitude', () => {
  near(ba.pressureTide(10, 0), 1.2, 1e-9); near(ba.pressureTide(22, 0), 1.2, 1e-9);
  near(ba.pressureTide(16, 0), -1.2, 1e-9); near(ba.pressureTide(4, 0), -1.2, 1e-9);
  near(ba.pressureTide(10, 60), 0.3, 1e-9);
});
test('tendency removes the tide: a flat true pressure reads ~0 even though the raw readings fall', () => {
  const now = Date.UTC(2026, 0, 10, 13, 0);
  const samples = [];
  for (let t = now - 4 * 3600e3; t <= now; t += 5 * 60e3) samples.push({ ts: t, p: 1010 + ba.pressureTide(ba.solarHour(t, 0), 0) });
  const raw = samples.at(-1).p - samples.find((s) => s.ts >= now - 3 * 3600e3).p;
  assert.ok(raw < -1.0, 'raw difference would look like a fall');
  near(ba.tendency3h(samples, now, 0, 0), 0, 0.05);
});
test('tendency detects a real fall of 3 hPa in 3 h and needs enough history', () => {
  const now = Date.UTC(2026, 0, 10, 13, 0);
  const s = [];
  for (let t = now - 4 * 3600e3; t <= now; t += 5 * 60e3) s.push({ ts: t, p: 1010 - (3 * (t - (now - 3 * 3600e3))) / (3 * 3600e3) + ba.pressureTide(ba.solarHour(t, 0), 0) });
  near(ba.tendency3h(s, now, 0, 0), -3, 0.1);
  assert.equal(ba.tendency3h(s.slice(-10), now, 0, 0), null);
});
test('tendency classes follow the Met Office bands', () => {
  assert.equal(ba.tendencyClass(0.2).label, 'Steady');
  assert.equal(ba.tendencyClass(-1).label, 'Falling slowly');
  assert.equal(ba.tendencyClass(-2).label, 'Falling');
  assert.equal(ba.tendencyClass(-4).label, 'Falling quickly');
  assert.equal(ba.tendencyClass(-7).label, 'Falling very rapidly');
  assert.equal(ba.tendencyClass(2).label, 'Rising');
  assert.equal(ba.tendencyClass(null).id, 'unknown');
});
test('outlook: rapid fall warns, high steady is fair, no history says so', () => {
  assert.match(ba.outlook(-7, 1000).text, /storm/i);
  assert.equal(ba.outlook(-4, 1000).rain, 'high');
  assert.match(ba.outlook(0, 1025).text, /fair/i);
  assert.match(ba.outlook(null, 1010).text, /collecting/i);
});
test('front detector: two simultaneous signals = critical', () => {
  const now = 1_000_000_000;
  const s = [
    { ts: now - 14 * 60e3, p: 1008, temp: 31, wind: 2, gust: 3, wdir: 90 },
    { ts: now - 5 * 60e3, p: 1009, temp: 30, wind: 4, gust: 7, wdir: 120 },
    { ts: now, p: 1010.5, temp: 26, wind: 6, gust: 12, wdir: 200 },
  ];
  const r = ba.frontSignals(s, now);
  const ids = r.signals.map((x) => x.id).sort();
  assert.deepEqual(ids, ['cooling', 'gusty', 'pressure', 'shift']);
  assert.equal(r.level, 2);
  assert.equal(ba.frontSignals([{ ts: now, p: 1010, temp: 30, wind: 2, gust: 3, wdir: 90 }], now).level, 0);
});

test('bias EMA learns a constant error per hour bin and only corrects after enough samples', () => {
  const b = new BiasEMA({ alpha: 0.2 });
  for (let i = 0; i < 10; i++) b.update(12.3, 30, 28); // forecast 2 K too warm at noon
  near(b.bias(12), 2, 1e-9);
  near(b.correct(12, 30), 28, 1e-9);
  assert.equal(b.correct(3, 30), 30); // untouched hour
  const c = new BiasEMA(); c.update(5, 20, 18);
  assert.equal(c.correct(5, 20), 20); // only 1 sample
  const r = BiasEMA.from(JSON.parse(JSON.stringify(b)));
  near(r.bias(12), 2, 1e-9);
});
test('RLS recovers obs = 0.9·f + 1.5 and tracks a change of regime', () => {
  const rls = new RLS(4, { lambda: 0.98 });
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 400; i++) { const f = 15 + 20 * rnd(); const h = (i * 3) % 24; rls.update(rlsFeatures(f, h), 0.9 * f + 1.5); }
  near(rls.predict(rlsFeatures(25, 6)), 0.9 * 25 + 1.5, 0.05);
  for (let i = 0; i < 400; i++) { const f = 15 + 20 * rnd(); const h = (i * 3) % 24; rls.update(rlsFeatures(f, h), f - 2); }
  near(rls.predict(rlsFeatures(25, 6)), 23, 0.2);
  assert.equal(rls.update([1, NaN, 0, 0], 3), null);
});
test('verifier stats', () => {
  const v = new Verifier(3);
  [[10, 9], [12, 12], [20, 18], [30, 33]].forEach(([f, o], i) => v.add(i, f, o));
  const s = v.stats(); // keeps the last 3: errors 0, 2, −3
  assert.equal(s.n, 3); near(s.bias, -1 / 3, 1e-9); near(s.mae, 5 / 3, 1e-9); near(s.rmse, Math.sqrt(13 / 3), 1e-9);
});

test('telemetry normalisation: seconds→ms, drops junk, rejects future clocks, lux estimate', () => {
  const now = 1_800_000_000_000;
  const a = normalizeTelemetry({ ts: now / 1000, t: 30, rh: 'x', bogus: 1, lat: 20, lon: 73, source: 'r1' }, now);
  assert.equal(a.ts, now); assert.equal(a.t, 30); assert.ok(!('rh' in a)); assert.ok(!('bogus' in a)); assert.equal(a.lat, 20);
  assert.equal(normalizeTelemetry({ ts: now + 3_600_000, t: 20 }, now), null);
  assert.equal(normalizeTelemetry('nope', now), null);
  assert.equal(normalizeTelemetry({ ts: new Date(now).toISOString(), lux: 120000 }, now).ghi, 1000);
  assert.equal(normalizeTelemetry({ t: 25 }, now).ts, now);
});
const hist = (field, vals, step = 10000, t0 = 1_800_000_000_000) => vals.map((v, i) => ({ ts: t0 + i * step, [field]: v }));
test('quality flags: range, stale, step, flat-line', () => {
  const now = 1_800_000_000_000 + 100000;
  assert.equal(qualityFlags(hist('t', [25, 25.1, 25.2]), now - 80000).t, 'good');
  assert.equal(qualityFlags(hist('t', [25, 140]), now - 90000).t, 'bad');
  assert.equal(qualityFlags(hist('t', [25, 26]), now + 500000).t, 'stale');
  assert.equal(qualityFlags(hist('t', [25, 45]), now - 90000).t, 'suspect'); // 20 °C in 10 s
  const flat = hist('t', new Array(30).fill(24.0));
  assert.equal(qualityFlags(flat, flat[29].ts + 1000).t, 'suspect'); // 30 identical readings: stuck sensor
  assert.equal(qualityFlags(hist('wind', new Array(30).fill(0)), 1_800_000_000_000 + 290000).wind, 'good'); // calm is legitimate
});
test('quality flags: 2-second sensor noise is not mistaken for a step', () => {
  const h = Array.from({ length: 40 }, (_, i) => ({ ts: 1_800_000_000_000 + i * 2000, t: 25 + (i % 2 ? 0.25 : -0.25) }));
  assert.equal(qualityFlags(h, h[39].ts + 1000).t, 'good');
});
test('quality flags: model cross-check', () => {
  const h = hist('t', [41, 41.1], 10000);
  assert.equal(qualityFlags(h, h[1].ts + 1000, { model: { t: 30 } }).t, 'suspect');
  assert.equal(qualityFlags(h, h[1].ts + 1000, { model: { t: 38 } }).t, 'good');
});
test('spike detector (MAD)', () => {
  const w = [20, 20.1, 19.9, 20.2, 20, 19.8, 20.1, 20.05, 19.95, 20];
  assert.equal(isSpike(20.1, w), false);
  assert.equal(isSpike(35, w), true);
  assert.equal(isSpike(20, w.slice(0, 3)), false);
});
test('telemetry buffer keeps order, caps size, merges the freshest value of each field', () => {
  const b = new TelemetryBuffer(3);
  b.push({ ts: 3000, t: 1 }); b.push({ ts: 1000, t: 0, rh: 50 }); b.push({ ts: 2000, p: 1000 });
  assert.deepEqual(b.items.map((s) => s.ts), [1000, 2000, 3000]);
  assert.deepEqual(b.snapshot(3500, 5000), { ts: 3000, t: 1, p: 1000, rh: 50 });
  b.push({ ts: 4000, t: 2 });
  assert.equal(b.items.length, 3);
  assert.equal(b.snapshot(900000, 1000), null);
});

// ---------- consensus & ensemble ----------
const mk = (w10, t2 = 25, precip = 0) => ({ t: [0, 3600], t2: [t2, t2], w10: [w10, w10], precip: [precip, precip], gust: [w10 + 2, w10 + 2], cloud: [10, 10] });
test('consensus: median is robust to an outlier model; spread is reported', () => {
  const m = { a: mk(3), b: mk(3.2), c: mk(20) };
  const c = consensus(m);
  near(c.vars.w10.med[0], 3.2, 1e-9);
  assert.ok(c.vars.w10.sd[0] > 9);
  assert.equal(c.vars.w10.lo[0], 3); assert.equal(c.vars.w10.hi[0], 20);
});
test('consensus confidence: agreement high, wind disagreement low, rain split low, <3 models n/a', () => {
  const agree = { a: mk(3), b: mk(3.5), c: mk(2.8) };
  assert.equal(hourConfidence(agree, consensus(agree), 0), 'high');
  const wind = { a: mk(2), b: mk(8), c: mk(14) };
  assert.equal(hourConfidence(wind, consensus(wind), 0), 'low');
  const rain = { a: mk(3, 25, 1), b: mk(3, 25, 0), c: mk(3, 25, 0.5), d: mk(3, 25, 0) };
  assert.equal(hourConfidence(rain, consensus(rain), 0), 'low');
  const two = { a: mk(3), b: mk(9) };
  assert.equal(hourConfidence(two, consensus(two), 0), 'n/a');
  assert.equal(overallConfidence(wind, consensus(wind), 0, 2).grade, 'low');
  assert.equal(overallConfidence(agree, consensus(agree), 0, 2).grade, 'high');
});
test('consensus tolerates models with missing values', () => {
  const m = { a: { t: [0], t2: [20], w10: [null], precip: [0], gust: [null], cloud: [null] }, b: { t: [0], t2: [22], w10: [4], precip: [0], gust: [5], cloud: [1] } };
  const c = consensus(m);
  assert.equal(c.vars.w10.med[0], 4); near(c.vars.t2.med[0], 21, 1e-9);
});
test('ensemble: probabilities, precipitation uses the following hour, fan percentiles', () => {
  const t = [0, 3600, 7200];
  const members = { gust: Array.from({ length: 20 }, (_, i) => [i, i, i]), precip: Array.from({ length: 20 }, () => [0, 0.5, 0]) };
  const e = makeEnsemble({ m1: { t, members } });
  near(e.prob('gust', 9.5, 0), (10 + 0.5) / 21, 1e-9); // 10 of 20 members exceed
  near(e.prob('precip', 0.2, 0), (20 + 0.5) / 21, 1e-9); // hour starting at 0 reads t = 3600
  assert.ok(e.prob('precip', 0.2, 3600) < 0.05);
  assert.ok(Number.isNaN(e.prob('gust', 5, 999999)));
  assert.equal(e.nMembers('gust'), 20);
  const f = e.fan('gust');
  near(f.series[1][0], 9.5, 1e-9); near(f.series[0][0], 1.9, 1e-9); near(f.series[2][0], 17.1, 1e-9);
});
test('ensemble pools members from several models', () => {
  const t = [0, 3600];
  const a = { t, members: { gust: [[1, 1], [2, 2]] } }, b = { t, members: { gust: [[10, 10], [11, 11], [12, 12]] } };
  assert.equal(makeEnsemble({ a, b }).nMembers('gust'), 5);
  assert.equal(makeEnsemble({}), null);
});

// ---------- nowcast ----------
test('rain ETA: rain starting in 30 min', () => {
  const now = 100000;
  const m15 = [1, 2, 3, 4, 5, 6].map((i) => ({ t: now + i * 900, precip: i >= 3 ? 0.4 : 0 }));
  const r = rainEta(m15, now);
  assert.equal(r.raining, false); assert.equal(r.etaMin, 30); assert.equal(r.nextRainT, now + 1800);
  near(r.peakRate, 1.6, 1e-9); near(r.next1h, 0.4 * 2, 1e-9);
});
test('rain ETA: raining now, clears later; dry horizon; no data', () => {
  const now = 100000;
  const wet = [0, 1, 2, 3].map((i) => ({ t: now + i * 900 + 300, precip: i < 2 ? 0.5 : 0 }));
  const r = rainEta(wet, now);
  assert.equal(r.raining, true); assert.ok(r.clearAtT > now);
  const dry = [1, 2, 3].map((i) => ({ t: now + i * 900, precip: 0 }));
  assert.equal(rainEta(dry, now).dryThroughHorizon, true);
  assert.equal(rainEta([], now).available, false);
  assert.equal(rainEta([{ t: 1, precip: null }], now).available, false);
});
