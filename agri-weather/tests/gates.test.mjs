import test from 'node:test';
import assert from 'node:assert/strict';
import { evalRule, evalRules, rulesFor, probLevel, ensembleChecks } from '../js/core/gates.js';
import { findWindows, lookahead, hourlyVerdicts } from '../js/core/planner.js';
import { VerdictHysteresis } from '../js/core/hysteresis.js';
import { AlertManager } from '../js/core/alerts.js';
import { sanitize, defaults } from '../js/core/config.js';

const MAX = { id: 'w', label: 'Wind', field: 'w10', type: 'max', caution: 10, stop: 14, critical: true, widen: true };
const MIN = { id: 'v', label: 'Vis', field: 'vis', type: 'min', caution: 500, stop: 200, ref: 10000 };
const BAND = { id: 'b', label: 'Wind2', field: 'w2', type: 'band', goLo: 0.83, goHi: 4.17, stopLo: 0.5, stopHi: 5.56 };
const lvl = (rule, v, o) => evalRule(rule, { [rule.field]: v }, o).level;

test('max rule boundaries: caution at 10, stop at 14', () => {
  assert.equal(lvl(MAX, 9.9), 0);
  assert.equal(lvl(MAX, 10), 1);
  assert.equal(lvl(MAX, 13.9), 1);
  assert.equal(lvl(MAX, 14), 2);
  assert.equal(lvl(MAX, 30), 2);
});
test('min rule boundaries', () => {
  assert.equal(lvl(MIN, 600), 0);
  assert.equal(lvl(MIN, 500), 1);
  assert.equal(lvl(MIN, 201), 1);
  assert.equal(lvl(MIN, 200), 2);
});
test('band rule: go inside, caution near, stop outside', () => {
  assert.equal(lvl(BAND, 2), 0);
  assert.equal(lvl(BAND, 0.6), 1);
  assert.equal(lvl(BAND, 0.4), 2);
  assert.equal(lvl(BAND, 5), 1);
  assert.equal(lvl(BAND, 6), 2);
});
test('fail-safe: a missing CRITICAL input is CAUTION, a missing optional one is ignored', () => {
  const a = evalRule(MAX, {});
  assert.equal(a.level, 1); assert.equal(a.unknown, true);
  const b = evalRule(MIN, {});
  assert.equal(b.level, 0); assert.equal(b.unknown, true);
  assert.equal(evalRule(MAX, { w10: NaN }).level, 1);
  assert.equal(evalRule(MAX, { w10: null }).level, 1);
});
test('low-confidence margin loosens CAUTION (÷1.25) but never STOP', () => {
  assert.equal(lvl(MAX, 9, { m: 1 }), 0);
  assert.equal(lvl(MAX, 9, { m: 1.25 }), 1);
  assert.equal(lvl(MAX, 13.5, { m: 1.25 }), 1);
  assert.equal(lvl(MAX, 14, { m: 1.25 }), 2);
});
test('tight evaluation shifts thresholds by 5 %', () => {
  assert.equal(lvl(MAX, 9.6, { tight: 0 }), 0);
  assert.equal(lvl(MAX, 9.6, { tight: 0.05 }), 1);
  assert.equal(lvl(MIN, 520, { tight: 0.05 }), 1);
});
test('level rule passes its value through and clamps', () => {
  const r = { id: 'l', label: 'L', field: 'light', type: 'level' };
  assert.equal(lvl(r, 2), 2); assert.equal(lvl(r, 1), 1); assert.equal(lvl(r, 0), 0); assert.equal(lvl(r, 7), 2);
  assert.equal(evalRule(r, {}).level, 0);
});
test('fill is monotonic towards the stop limit', () => {
  const f = (v) => evalRule(MAX, { w10: v }).fill;
  assert.ok(f(2) < f(8) && f(8) < f(12) && f(12) < f(14));
  assert.ok(f(14) >= 1);
});
test('probLevel: ≥10 % caution, ≥30 % no-go', () => {
  assert.equal(probLevel(0.05), 0); assert.equal(probLevel(0.1), 1); assert.equal(probLevel(0.29), 1); assert.equal(probLevel(0.3), 2); assert.equal(probLevel(NaN), 0);
});
test('evalRules sorts worst first and reports the max level', () => {
  const { level, results } = evalRules([MAX, MIN], { w10: 11, vis: 100 });
  assert.equal(level, 2); assert.equal(results[0].id, 'v');
});

test('rulesFor: mission-specific rule sets', () => {
  const cfg = sanitize({});
  const ids = (m) => rulesFor(m, cfg).map((r) => r.id);
  assert.ok(ids('spray').includes('dT') && ids('spray').includes('inv') && ids('spray').includes('rainfast') && ids('spray').includes('wind2'));
  assert.ok(!ids('scout').includes('dT'));
  assert.ok(ids('seed').includes('stemp6') && ids('seed').includes('rain24'));
  assert.ok(ids('sample').includes('sfrozen'));
  for (const m of ['scout', 'spray', 'seed', 'sample']) for (const id of ['wind', 'gust', 'light', 'rain', 'traf']) assert.ok(ids(m).includes(id), `${m} lacks ${id}`);
});
test('rulesFor: camera rules vanish without camNav; darkness rule needs nightOps=false', () => {
  const noCam = sanitize({ vehicle: { camNav: false } });
  assert.ok(!rulesFor('scout', noCam).some((r) => r.id === 'vis' || r.id === 'glare' || r.id === 'dark'));
  assert.ok(rulesFor('scout', sanitize({})).some((r) => r.id === 'dark'));
  assert.ok(!rulesFor('scout', sanitize({ vehicle: { nightOps: true } })).some((r) => r.id === 'dark'));
});
test('seed soil-temperature rule follows the crop preset and overrides', () => {
  const r = (cfg) => rulesFor('seed', cfg).find((x) => x.id === 'stemp6');
  assert.equal(r(sanitize({ crop: { id: 'cotton' } })).caution, 18);
  assert.equal(r(sanitize({ crop: { id: 'maize', soilTempMin: 13 } })).caution, 13);
});
test('spray rain-fast rule uses the product (and its override)', () => {
  const r = (cfg) => rulesFor('spray', cfg).find((x) => x.id === 'rainfast');
  assert.equal(r(sanitize({ product: { id: 'systemic_herbicide' } })).caution, 6);
  assert.equal(r(sanitize({ product: { id: 'fungicide', rainfastH: 3 } })).caution, 3);
});
test('ensembleChecks mention the configured limits', () => {
  const c = ensembleChecks('scout', sanitize({ vehicle: { gustStop: 20, gustCaution: 15 } }));
  assert.ok(c.find((x) => x.id === 'e_gust').thr === 20);
});

// ---------- planner ----------
const H = (levels, fills) => levels.map((l, i) => ({ t: 1000 + i * 3600, level: l, fill: fills ? fills[i] : l * 0.5, results: [{ id: 'x', label: 'x', level: l, fill: l * 0.5 }] }));
test('findWindows: needs duration × 1.2 hours of GO', () => {
  const h = H([0, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0]);
  const w = findWindows(h, 0, 2, {});
  assert.deepEqual(w.map((x) => [x.startIdx, x.endIdx]), [[0, 2], [4, 7]]); // the 2-hour tail run is too short (need 3)
});
test('findWindows: latestStart leaves room for the mission', () => {
  const h = H([0, 0, 0, 0, 0, 1]);
  const [w] = findWindows(h, 0, 2, {});
  assert.equal(w.endT - w.latestStartT, 2 * 3600);
  assert.equal(w.hours, 5);
});
test('findWindows ignores hours before i0 and marks in-progress / truncated', () => {
  const h = H([0, 0, 0, 0, 0, 0]);
  const [w] = findWindows(h, 2, 1, {});
  assert.equal(w.startIdx, 2); assert.equal(w.inProgress, true); assert.equal(w.truncated, true);
});
test('findWindows maxLevel=1 admits caution hours; best window has the highest quality', () => {
  const h = H([0, 0, 0, 1, 1, 1, 2, 0, 0, 0, 0], [0.1, 0.1, 0.1, 0.5, 0.5, 0.5, 1, 0.05, 0.05, 0.05, 0.05]);
  const w = findWindows(h, 0, 2, { maxLevel: 1 });
  assert.equal(w.length, 2);
  assert.equal(w[0].hours, 6);
  assert.equal(w.filter((x) => x.best).length, 1);
  assert.ok(w[1].best);
});
test('findWindows with allowedHour excludes hours', () => {
  const h = H([0, 0, 0, 0, 0, 0]);
  const w = findWindows(h, 0, 1, { allowedHour: (i) => i >= 3 });
  assert.equal(w[0].startIdx, 3);
});
test('lookahead takes each rule\'s worst moment inside the mission span only', () => {
  const h = H([0, 1, 0, 2, 0]);
  h[1].results = [{ id: 'wind', label: 'W', level: 1, fill: 0.7 }];
  h[3].results = [{ id: 'gust', label: 'G', level: 2, fill: 1.1 }];
  const a = lookahead(h, 0, 2); // hours 0..2
  assert.equal(a.level, 1);
  assert.deepEqual(a.reasons.map((r) => r.id), ['wind']);
  const b = lookahead(h, 0, 3); // hours 0..3
  assert.equal(b.level, 2);
  assert.equal(b.reasons[0].id, 'gust');
});
test('lookahead outside the series is NO-GO (no data)', () => assert.equal(lookahead(H([0, 0]), -1, 2).level, 2));
test('hourlyVerdicts adds ensemble probability results', () => {
  const rows = [{ t: 0, w10: 1, gust: 2, pr: 0 }, { t: 3600, w10: 1, gust: 2, pr: 0 }];
  const ens = { prob: (k, thr, t) => (t === 0 ? 0.35 : 0.02) };
  const out = hourlyVerdicts(rows, [], { ens, checks: [{ id: 'e_gust', label: 'P', varKey: 'gust', thr: 18 }] });
  assert.equal(out[0].level, 2);
  assert.equal(out[1].level, 0);
});

// ---------- hysteresis ----------
test('hysteresis: escalate at once, relax only after the hold with strict agreement', () => {
  const h = new VerdictHysteresis({ holdMs: 120000 });
  assert.equal(h.update(0, 0, 0), 0);
  assert.equal(h.update(1000, 2, 2), 2); // immediate escalation
  assert.equal(h.update(2000, 0, 1), 2); // improving, but not held yet
  assert.equal(h.update(60000, 0, 1), 2);
  assert.equal(h.update(123000, 0, 1), 1); // held 2 min → relax to what the strict evaluation allows
  assert.equal(h.update(124000, 0, 0), 1);
  assert.equal(h.update(250000, 0, 0), 0);
});
test('hysteresis: a relapse resets the improvement timer', () => {
  const h = new VerdictHysteresis({ holdMs: 100000 });
  h.update(0, 1, 1);
  h.update(1000, 0, 0);
  h.update(90000, 1, 1); // relapse
  assert.equal(h.update(150000, 0, 0), 1); // timer restarted at 150000
  assert.equal(h.update(260000, 0, 0), 0);
});
test('hysteresis: strict disagreement blocks relaxing', () => {
  const h = new VerdictHysteresis({ holdMs: 1000 });
  h.update(0, 1, 1);
  assert.equal(h.update(5000, 0, 1), 1);
  assert.equal(h.update(50000, 0, 1), 1);
});
test('hysteresis state survives a JSON round-trip', () => {
  const h = new VerdictHysteresis({ holdMs: 1000 });
  h.update(0, 2, 2);
  const g = VerdictHysteresis.from({ holdMs: 1000 }, JSON.parse(JSON.stringify(h)));
  assert.equal(g.level, 2);
});

// ---------- alerts ----------
const C = (key, severity = 'warn') => ({ key, severity, title: key });
test('alerts: warn needs the dwell; critical fires immediately', () => {
  const a = new AlertManager({ dwellMs: 60000 });
  assert.equal(a.update(0, [C('w')]).fired.length, 0);
  assert.equal(a.update(30000, [C('w')]).fired.length, 0);
  assert.equal(a.update(61000, [C('w')]).fired.length, 1);
  assert.equal(a.update(62000, [C('w')]).fired.length, 0); // not re-fired
  const b = new AlertManager();
  assert.equal(b.update(0, [C('c', 'critical')]).fired.length, 1);
});
test('alerts: a vanished condition that never fired is forgotten (no accumulated dwell)', () => {
  const a = new AlertManager({ dwellMs: 60000 });
  a.update(0, [C('w')]);
  a.update(40000, []);
  assert.equal(a.update(70000, [C('w')]).fired.length, 0); // dwell restarts at 70000
  assert.equal(a.update(131000, [C('w')]).fired.length, 1);
});
test('alerts: clear-hold, cool-down, then re-fire', () => {
  const a = new AlertManager({ dwellMs: 1000, clearMs: 60000, cooldownMs: 600000 });
  a.update(0, [C('w')]); a.update(2000, [C('w')]);
  assert.equal(a.active().length, 1);
  a.update(30000, []); assert.equal(a.active().length, 1); // held
  a.update(70000, []); assert.equal(a.active().length, 0); // cleared at 70000
  a.update(80000, [C('w')]);
  assert.equal(a.update(100000, [C('w')]).fired.length, 0); // cooling
  assert.equal(a.update(700000, [C('w')]).fired.length, 1); // 630 s after the clear: cool-down over, dwell served → fires
});
test('alerts: re-fires after cool-down once the dwell has been served', () => {
  const a = new AlertManager({ dwellMs: 1000, clearMs: 1000, cooldownMs: 10000 });
  a.update(0, [C('w')]); a.update(2000, [C('w')]);
  a.update(3000, []); a.update(5000, []); // cleared at 5000
  a.update(6000, [C('w')]); // reappears (firstSeen 6000)
  assert.equal(a.update(8000, [C('w')]).fired.length, 0); // 3 s after clear: cooling
  assert.equal(a.update(16000, [C('w')]).fired.length, 1); // 11 s after clear: fires
});
test('alerts: unacknowledged critical escalates once; ack stops it', () => {
  const a = new AlertManager({ escalateMs: 300000 });
  a.update(0, [C('c', 'critical')]);
  assert.equal(a.update(299000, [C('c', 'critical')]).fired.length, 0);
  const r = a.update(301000, [C('c', 'critical')]);
  assert.equal(r.fired.length, 1); assert.equal(r.fired[0].escalated, true);
  assert.equal(a.update(700000, [C('c', 'critical')]).fired.length, 0);
  const b = new AlertManager({ escalateMs: 1000 });
  b.update(0, [C('c', 'critical')]); b.ack('c');
  assert.equal(b.update(5000, [C('c', 'critical')]).fired.length, 0);
});
test('alerts: active list is sorted by severity', () => {
  const a = new AlertManager({ dwellMs: 0 });
  a.update(0, [C('i', 'info'), C('c', 'critical'), C('w', 'warn')]);
  assert.deepEqual(a.active().map((x) => x.key), ['c', 'w', 'i']);
});

// ---------- config ----------
test('sanitize: garbage in → defaults out', () => {
  const d = defaults();
  for (const bad of [null, undefined, 42, 'x', [], { vehicle: 'no' }, { vehicle: { windStop: 'high', massKg: -5, headingDeg: 999 } }]) {
    const c = sanitize(bad);
    assert.equal(c.vehicle.windStop, d.vehicle.windStop);
    assert.equal(c.vehicle.massKg, d.vehicle.massKg);
    assert.equal(c.vehicle.headingDeg, null);
  }
});
test('sanitize: keeps valid values and enforces stop ≥ caution coherence', () => {
  const c = sanitize({ vehicle: { windCaution: 12, windStop: 6, gustCaution: 10, gustStop: 20, headingDeg: 90 }, units: 'knots', mission: 'seed' });
  assert.equal(c.vehicle.windCaution, 12);
  assert.ok(c.vehicle.windStop >= c.vehicle.windCaution);
  assert.equal(c.vehicle.gustStop, 20);
  assert.equal(c.vehicle.headingDeg, 90);
  assert.equal(c.units, 'knots'); assert.equal(c.mission, 'seed');
});
test('sanitize: rejects unknown enums, bad dates and bad coordinates', () => {
  const c = sanitize({ units: 'furlongs', theme: 'neon', mission: 'dance', crop: { id: 'unobtainium', sowDate: '2026-13-45' }, location: { lat: 123, lon: 5, name: 'x' }, soil: { id: 'cheese' } });
  assert.equal(c.units, 'metric'); assert.equal(c.theme, 'night'); assert.equal(c.mission, 'spray');
  assert.equal(c.crop.id, 'maize'); assert.equal(c.crop.sowDate, '');
  assert.equal(c.location.lat, defaults().location.lat);
  assert.equal(c.soil.id, 'loam');
});
test('sanitize: strips markup from names and bounds zone counts', () => {
  const z = Array.from({ length: 80 }, (_, i) => ({ id: `z${i}`, name: `<img src=x onerror=alert(1)>${i}`, lat: 20, lon: 73, poly: [[20, 73], [20.1, 73.1], ['a', 'b']], crop: 'maize', sowDate: '2026-11-01' }));
  const c = sanitize({ zones: z, location: { lat: 20, lon: 73, name: '<b>Farm</b>' }, vehicle: { name: '<script>x</script>' } });
  assert.equal(c.zones.length, 50);
  assert.ok(!/[<>]/.test(c.zones[0].name)); assert.ok(!/[<>]/.test(c.location.name)); assert.ok(!/[<>]/.test(c.vehicle.name));
  assert.equal(c.zones[0].poly.length, 2);
});
test('sanitize: edge URL must be http(s)', () => {
  assert.equal(sanitize({ edge: { url: 'javascript:alert(1)' } }).edge.url, '');
  assert.equal(sanitize({ edge: { url: 'http://192.168.1.5:8787/' } }).edge.url, 'http://192.168.1.5:8787');
});
test('sanitize is idempotent', () => {
  const a = sanitize({ vehicle: { windCaution: 7 }, crop: { id: 'wheat', sowDate: '2026-11-15' } });
  assert.deepEqual(sanitize(JSON.parse(JSON.stringify(a))), a);
});
