import test from 'node:test';
import assert from 'node:assert/strict';
import { gridPoints, gridURL, normalizeGrid, gridAt, normalizeProbe, MAX_POINTS } from '../js/api/wxgrid.js';

test('grid points are cell centres, row-major from the north-west, and capped', () => {
  const p = gridPoints({ south: 10, west: 70, north: 20, east: 80 }, 2, 2);
  assert.deepEqual(p.map((x) => [x.lat, x.lon]), [[17.5, 72.5], [17.5, 77.5], [12.5, 72.5], [12.5, 77.5]]);
  assert.ok(gridPoints({ south: 0, west: 0, north: 1, east: 1 }, 20, 20).length <= MAX_POINTS);
});
test('grid points wrap across the antimeridian and stay in valid ranges', () => {
  const p = gridPoints({ south: 80, west: 170, north: 95, east: -170 }, 2, 1);
  assert.ok(p.every((x) => x.lon >= -180 && x.lon <= 180 && x.lat <= 85));
  assert.ok(p[0].lon > 170 && p[1].lon < -170);
});
test('URL carries every point and the SI wind unit', () => {
  const u = gridURL([{ lat: 1.23456, lon: 2 }, { lat: 3, lon: 4 }]);
  assert.match(u, /latitude=1\.235,3\.000&longitude=2\.000,4\.000/);
  assert.match(u, /wind_speed_unit=ms/);
});
const mk = (lat, base) => ({ latitude: lat, longitude: 70, hourly: { time: [0, 3600, 7200], temperature_2m: [base, base + 1, base + 2], relative_humidity_2m: [50, 50, 50], precipitation: [0, 0.4, 1.2], cloud_cover: [0, 10, 20], wind_speed_10m: [1, 2, 3], wind_direction_10m: [90, 90, 90], wind_gusts_10m: [2, 3, 4] } });
test('normalise: array and single-object responses, bad payloads rejected', () => {
  assert.equal(normalizeGrid([mk(10, 20), mk(11, 25)], []).pts.length, 2);
  assert.equal(normalizeGrid(mk(10, 20), []).pts.length, 1);
  assert.throws(() => normalizeGrid({ error: true, reason: 'x' }, []));
  assert.throws(() => normalizeGrid([mk(1, 1), null], []));
});
test('gridAt picks the hour containing t and reads rain from the following row', () => {
  const g = normalizeGrid([mk(10, 20)], []);
  const a = gridAt(g, 4000); // inside hour starting at 3600
  assert.equal(a.t, 3600);
  assert.equal(a.pts[0].t2, 21);
  assert.equal(a.pts[0].pr, 1.2); // precipitation[i+1]
  assert.equal(gridAt(g, -5), null);
  assert.equal(gridAt(g, 7200 + 3600), null);
  assert.equal(gridAt(g, 7300).pts[0].pr, 1.2); // last row falls back to its own value
});
test('probe normaliser', () => {
  const p = normalizeProbe({ utc_offset_seconds: 19800, elevation: 584, current: { time: 5, temperature_2m: 30, relative_humidity_2m: 40, wind_speed_10m: 2, wind_direction_10m: 200, wind_gusts_10m: 5, precipitation: 0, cloud_cover: 3, pressure_msl: 1010 } });
  assert.equal(p.t2, 30); assert.equal(p.w, 2); assert.equal(p.utcOffset, 19800);
  assert.throws(() => normalizeProbe({ error: true }));
});
