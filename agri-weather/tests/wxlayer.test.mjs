import test from 'node:test';
import assert from 'node:assert/strict';
import { styleFor, WX_VARS } from '../js/ui/wxlayer.js';

const cfg = { units: 'metric', vehicle: { windCaution: 10, windStop: 14 } };
test('wind markers are coloured by the rover limits', () => {
  assert.equal(styleFor('wind', { w: 5, wd: 0 }, cfg).color, '#2fd6a3');
  assert.equal(styleFor('wind', { w: 10, wd: 0 }, cfg).color, '#f0b429');
  assert.equal(styleFor('wind', { w: 14, wd: 0 }, cfg).color, '#ff5c39');
  assert.equal(styleFor('wind', { w: null, wd: null }, cfg).text, '–');
});
test('arrow points downwind and respects units', () => {
  const s = styleFor('wind', { w: 10, wd: 270 }, cfg); // from the west, blowing east
  assert.equal(s.arrow, 90); assert.equal(s.text, '36');
  assert.equal(styleFor('wind', { w: 10, wd: 270 }, { ...cfg, units: 'knots' }).text, '19');
});
test('temp, rain, cloud, rh text', () => {
  assert.equal(styleFor('temp', { t2: 21.4 }, cfg).text, '21');
  assert.equal(styleFor('temp', { t2: 21.4 }, { ...cfg, units: 'imperial' }).text, '71');
  assert.equal(styleFor('rain', { pr: 0 }, cfg).text, '0');
  assert.equal(styleFor('rain', { pr: 2.34 }, cfg).text, '2.3');
  assert.equal(styleFor('cloud', { cloud: 55.4 }, cfg).text, '55%');
  assert.equal(styleFor('rh', { rh: null }, cfg).text, '–');
});
test('variable list starts with Off', () => assert.equal(WX_VARS[0][0], 'off'));
