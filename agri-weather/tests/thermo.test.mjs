import test from 'node:test';
import assert from 'node:assert/strict';
import * as th from '../js/core/thermo.js';
import * as st from '../js/core/stats.js';
import { fmt, conv, compass16 } from '../js/core/units.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ±${tol}, got ${a}`);

test('dew point (Magnus) 20°C/50% ≈ 9.3°C', () => near(th.dewPoint(20, 50), 9.27, 0.1));
test('dew point equals T at saturation', () => near(th.dewPoint(15, 100), 15, 1e-9));
test('wet bulb (Stull 2011 check value) 20°C/50% ≈ 13.7°C', () => near(th.wetBulb(20, 50), 13.7, 0.1));
test('wet bulb is below T and approaches T at high RH', () => {
  assert.ok(th.wetBulb(30, 40) < 30);
  near(th.wetBulb(25, 99), 25, 0.6);
});
test('delta-T for hot dry air is large (evaporation risk)', () => assert.ok(th.deltaT(32, 30) > 10));
test('saturation vapour pressure 25°C ≈ 3.168 kPa (FAO-56)', () => near(th.satVapPressure(25), 3.168, 0.01));
test('VPD 25°C/50% ≈ 1.58 kPa', () => near(th.vpd(25, 50), 1.584, 0.01));
test('heat index matches NWS chart (90°F/70% ≈ 106°F)', () => {
  const f = (th.heatIndex(((90 - 32) * 5) / 9, 70) * 9) / 5 + 32;
  near(f, 105.9, 1.2);
});
test('heat index matches the Rothfusz regression by hand (96°F/40% ≈ 100.9°F)', () => {
  const f = (th.heatIndex(((96 - 32) * 5) / 9, 40) * 9) / 5 + 32;
  near(f, 100.9, 0.3);
});
test('heat index of cool air is ≈ the air temperature', () => near(th.heatIndex(20, 50), 20, 1.5));
test('wind chill −10°C @ 30 km/h ≈ −19.5°C', () => near(th.windChill(-10, 30), -19.5, 0.2));
test('wind chill is the air temp outside its validity range', () => {
  assert.equal(th.windChill(15, 30), 15);
  assert.equal(th.windChill(-5, 3), -5);
});
test('sea-level pressure reduction (584 m, 945.4 hPa, 15°C → ~1013)', () => near(th.seaLevelPressure(945.4, 584, 15), 1012.7, 1.5));
test('sea-level reduction is identity at 0 m', () => near(th.seaLevelPressure(1000, 0, 20), 1000, 1e-9));
test('log-law wind 10 m → 2 m is lower by ratio 0.723', () => near(th.windAtHeight(5, 10, 2), 3.615, 0.02));
test('log-law is identity at the same height', () => near(th.windAtHeight(7, 10, 10), 7, 1e-9));
test('LCL ≈ 125 m per K of dewpoint depression', () => assert.equal(th.lclHeight(25, 15), 1250));
test('lapse adjustment cools with altitude gain', () => near(th.lapseAdjust(20, 100), 19.35, 1e-9));
test('relative wind: dead ahead = pure headwind', () => {
  const r = th.relativeWind(10, 0, 0);
  near(r.head, 10, 1e-9); near(r.cross, 0, 1e-9);
});
test('relative wind: from behind = tailwind', () => near(th.relativeWind(10, 180, 0).head, -10, 1e-9));
test('relative wind: from the right is +cross', () => near(th.relativeWind(10, 90, 0).cross, 10, 1e-9));
test('beaufort scale edges', () => {
  assert.equal(th.beaufort(0), 0);
  assert.equal(th.beaufort(5.6), 4);
  assert.equal(th.beaufort(33), 12);
});
test('air density at 15°C / 1013.25 hPa ≈ 1.225', () => near(th.airDensity(15, 1013.25), 1.225, 0.002));

test('stats: quantile matches numpy type 7', () => {
  const a = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  near(st.quantiles(a, [0.1])[0], 1.9, 1e-9);
  near(st.quantiles(a, [0.5])[0], 5.5, 1e-9);
  near(st.quantiles(a, [0.9])[0], 9.1, 1e-9);
});
test('stats: median/mad/std ignore NaN', () => {
  assert.equal(st.median([3, NaN, 1, 2]), 2);
  near(st.std([2, 4, 4, 4, 5, 5, 7, 9]), 2.138, 0.001);
  assert.equal(st.mad([1, 1, 2, 2, 4, 6, 9]), 1);
});
test('stats: exceedance probability never reaches 0 or 1', () => {
  const m = Array.from({ length: 50 }, () => 0);
  const p0 = st.exceedProb(m, 1);
  assert.ok(p0 > 0 && p0 < 0.02);
  const p1 = st.exceedProb(m.map(() => 5), 1);
  assert.ok(p1 < 1 && p1 > 0.98);
});
test('stats: runs()', () => {
  assert.deepEqual(st.runs([0, 1, 1, 0, 1]), [{ start: 1, end: 3 }, { start: 4, end: 5 }]);
});

test('units: conversions', () => {
  assert.equal(fmt('metric', 'speed', 10), '36');
  assert.equal(fmt('imperial', 'temp', 0), '32');
  assert.equal(fmt('knots', 'speed', 10), '19');
  assert.equal(fmt('metric', 'temp', -0.2), '0');
  assert.equal(fmt('metric', 'temp', NaN), '–');
  near(conv('imperial', 'dtemp', 10), 18, 1e-9); // differences have no +32 offset
  assert.equal(compass16(0), 'N'); assert.equal(compass16(359), 'N'); assert.equal(compass16(225), 'SW');
});
