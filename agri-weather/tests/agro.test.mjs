import test from 'node:test';
import assert from 'node:assert/strict';
import * as ag from '../js/core/agro.js';
import * as wa from '../js/core/water.js';
import * as en from '../js/core/energy.js';
import { SOILS, CROPS } from '../js/core/crops.js';
import { getSoil } from '../js/core/crops.js';
import { trafficability, compactionRisk, topsoilMoisture } from '../js/core/soil.js';
import { planeOfArray, glareLevel, angDiff, sunPos } from '../js/core/sun.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b} ±${tol}, got ${a}`);
const MAIZE = { tbase: 10, tcap: 30, method: 'modified' };

test('GDD modified: clip Tmax to cap and Tmin to base', () => {
  near(ag.gddDay(32, 12, MAIZE), 11, 1e-9);
  near(ag.gddDay(20, 5, MAIZE), 5, 1e-9);
  assert.equal(ag.gddDay(8, 2, MAIZE), 0);
  near(ag.gddDay(32, 12, { ...MAIZE, method: 'simple' }), 12, 1e-9);
  assert.equal(ag.gddDay(null, 5, MAIZE), null);
});
test('GDD series accumulates from the sowing day and counts missing days as zero', () => {
  const day = (i, tmax, tmin) => ({ t: 1_700_000_000 + i * 86400, tmax, tmin });
  const days = [day(0, 30, 10), day(1, 30, 10), day(2, 30, null), day(3, 30, 10)];
  const s = ag.gddSeries(days, days[1].t, MAIZE, 0);
  assert.equal(s.length, 3);
  assert.equal(s[0].cum, 10); assert.equal(s[2].cum, 20); assert.equal(s[1].missing, true);
});
test('stage engine thresholds', () => {
  const c = { gddMat: 1000, stages: ['A', 'B', 'C', 'D'] };
  assert.equal(ag.stageAt(0, c).name, 'A');
  assert.equal(ag.stageAt(119, c).name, 'A');
  assert.equal(ag.stageAt(120, c).name, 'B');
  assert.equal(ag.stageAt(450, c).name, 'C');
  assert.equal(ag.stageAt(750, c).name, 'D');
  assert.equal(ag.stageAt(1200, c).matured, true);
});
test('Kc curve: initial → mid → end, linear between', () => {
  const kc = [0.3, 1.2, 0.6];
  assert.equal(ag.kcAt(0, kc), 0.3);
  near(ag.kcAt(0.3, kc), 0.75, 1e-9);
  near(ag.kcAt(0.45, kc), 1.2, 1e-9); assert.equal(ag.kcAt(0.8, kc), 1.2);
  near(ag.kcAt(0.9, kc), 0.9, 1e-9);
  assert.equal(ag.kcAt(1.5, kc), 0.6);
});

const D = (key, tmin, h90, o = {}) => ({ key, t0: key * 86400, complete: true, tmin, hoursRH90: h90, hours21_30: 0, hoursHot35: 0, ...o });
test('late blight: Smith needs two consecutive days with ≥11 h RH≥90 and Tmin≥10', () => {
  const r = ag.blightRisk([D(1, 12, 12), D(2, 11, 11), D(3, 9, 14), D(4, 12, 8), D(5, 12, 7)]);
  assert.deepEqual(r.map((x) => x.smith), [false, true, false, false, false]);
  assert.deepEqual(r.map((x) => x.hutton), [false, true, false, false, true]);
});
test('late blight: an incomplete day never qualifies', () => {
  const r = ag.blightRisk([D(1, 12, 12), D(2, 12, 12, { complete: false })]);
  assert.equal(r[1].smith, false);
});
test('powdery mildew index builds after 3 favourable days and decays', () => {
  const f = (k) => D(k, 12, 0, { hours21_30: 8 });
  const u = (k) => D(k, 12, 0, { hours21_30: 2 });
  const r = ag.powderyMildew([f(1), f(2), f(3), f(4), f(5), u(6), u(7)]);
  assert.deepEqual(r.map((x) => x.index), [0, 0, 20, 40, 60, 50, 40]);
  assert.equal(ag.riskLabel(60), 'High'); assert.equal(ag.riskLabel(0), 'None');
});

function nightRows({ tmin, cloud, wind, base = 1_700_000_000 }) {
  // local midnight day 0 = base - base % 86400; produce 18:00 day0 → 09:00 day1 hourly
  const day0 = Math.floor(base / 86400) * 86400;
  const rows = [];
  for (let h = 18; h <= 33; h++) {
    const frac = 1 - Math.abs(h - 29) / 11; // coldest at 05:00
    rows.push({ t: day0 + h * 3600, t2: tmin + (1 - frac) * 6, cloud, w10: wind });
  }
  return rows;
}
test('frost outlook: clear calm night cools the field 3 K below the model', () => {
  const rows = nightRows({ tmin: 3, cloud: 5, wind: 0.8 });
  const [n] = ag.frostOutlook(rows, 0, { frostCrit: 0 }, rows[0].t - 1000);
  near(n.tModel, 3, 1e-9); assert.equal(n.adj, 3); near(n.tField, 0, 1e-9);
  assert.equal(n.level, 2); assert.equal(n.radiative, true);
});
test('frost outlook: overcast windy night has no radiative cooling', () => {
  const rows = nightRows({ tmin: 3, cloud: 90, wind: 6 });
  const [n] = ag.frostOutlook(rows, 0, { frostCrit: 0 }, rows[0].t - 1000);
  assert.equal(n.adj, 0); assert.equal(n.level, 0);
});
test('frost outlook: watch band is within 2 K of the critical temperature; sensor bias is applied', () => {
  const rows = nightRows({ tmin: 5, cloud: 90, wind: 6 });
  assert.equal(ag.frostOutlook(rows, 0, { frostCrit: 0 }, 0)[0].level, 0);
  assert.equal(ag.frostOutlook(rows, 0, { frostCrit: 3 }, 0)[0].level, 1);
  // model reads 2 K warmer than the rover thermometer → field minimum is 2 K colder
  near(ag.frostOutlook(rows, 0, { frostCrit: 0 }, 0, 2)[0].tField, 3, 1e-9);
});
test('frost outlook skips nights that are already over', () => {
  const rows = nightRows({ tmin: 3, cloud: 5, wind: 0.8 });
  assert.equal(ag.frostOutlook(rows, 0, { frostCrit: 0 }, rows[rows.length - 1].t + 10).length, 0);
});
test('planting window: needs 3 consecutive warm days', () => {
  const rows = [];
  const day0 = Math.floor(1_700_000_000 / 86400) * 86400;
  const temps = [8, 9, 11, 12, 13, 7];
  temps.forEach((v, d) => { for (let h = 0; h < 24; h++) rows.push({ t: day0 + d * 86400 + h * 3600, ts6: v }); });
  const crop = { soilTempMin: 10 };
  const w = ag.plantingWindow(rows, 0, crop, day0 + 3 * 86400 + 5000);
  assert.equal(w.readyNow, false); // only days 2,3 warm so far
  assert.equal(w.firstReady, day0 + 4 * 86400); // day 4 completes the 2,3,4 run
  assert.equal(ag.plantingWindow(rows, 0, crop, day0 + 4 * 86400 + 5000).readyNow, true);
});

// ---------- water ----------
test('FAO-56 Penman–Monteith reproduces the manual\'s Example 18 (Brussels, 6 July: ET0 = 3.9 mm/day)', () => {
  const r = wa.et0PenmanMonteith({ tmin: 12.3, tmax: 21.5, rhmin: 63, rhmax: 84, u2: 2.078, n: 9.25, latDeg: 50.8, z: 100, doy: 187 });
  near(r.delta, 0.122, 0.001); near(r.gamma, 0.0666, 0.0005); near(r.es, 1.997, 0.003); near(r.ea, 1.409, 0.003);
  near(r.Rs, 22.07, 0.05); near(r.Rn, 13.28, 0.05); near(r.et0, 3.88, 0.03);
});
test('extraterrestrial radiation matches FAO-56 Example 8 (20°S, 3 Sep → 32.2)', () => near(wa.extraterrestrial(-20, 246).Ra, 32.2, 0.1));
test('Hargreaves ET0 hand-check', () => near(wa.et0Hargreaves(12, 24, 30), 3.49, 0.02));
test('day-of-year', () => assert.equal(wa.dayOfYear(new Date('2026-07-06T00:00:00Z')), 187));

const WSOIL = { fc: 0.3, wp: 0.1 };
const WCROP = { zr: 1, p: 0.5, kc: [1, 1, 1], gddMat: 1000 };
const day = (i, precip, et0) => ({ t: 1_700_006_400 + i * 86400, precip, et0 });
test('water balance: depletion grows by ETc until RAW, TAW caps it', () => {
  const days = Array.from({ length: 50 }, (_, i) => day(i, 0, 5));
  const nowT = days[9].t + 100;
  const w = wa.waterBalance(days, { crop: WCROP, soil: WSOIL, startT: days[0].t, nowT, utcOffset: 0 });
  near(w.TAW, 200, 1e-9); near(w.RAW, 100, 1e-9);
  near(w.series[0].dr, 5, 1e-9); near(w.series[9].dr, 50, 1e-9);
  assert.equal(w.today.today, true);
  assert.equal(w.needsWaterNow, false);
  assert.equal(new Date(w.due.t * 1000).getTime(), new Date(days[19].t * 1000).getTime()); // 20 × 5 = 100 = RAW on day index 19
  assert.ok(w.series.at(-1).dr <= 200 + 1e-9);
});
test('water balance: Ks reduces ET beyond RAW; rain ≥ 2 mm refills; < 2 mm is ignored', () => {
  const days = Array.from({ length: 30 }, (_, i) => day(i, 0, 5));
  const w = wa.waterBalance(days, { crop: WCROP, soil: WSOIL, startT: days[0].t, nowT: days[0].t, utcOffset: 0 });
  const d25 = w.series[25], d24 = w.series[24];
  assert.ok(d25.ks < 1 && d25.etc < 5, `ks=${d25.ks}`);
  assert.ok(d25.dr - d24.dr < 5);
  const rain = days.map((d, i) => ({ ...d, precip: i === 4 ? 30 : i === 5 ? 1.5 : 0 }));
  const w2 = wa.waterBalance(rain, { crop: WCROP, soil: WSOIL, startT: rain[0].t, nowT: rain[0].t, utcOffset: 0 });
  near(w2.series[3].dr, 20, 1e-9);
  near(w2.series[4].dr, 0, 1e-9); // 20 + 5 − 30 → clamped at 0
  near(w2.series[5].dr, 5, 1e-9); // 1.5 mm ignored
});
test('water balance: irrigation entries refill', () => {
  const days = Array.from({ length: 10 }, (_, i) => day(i, 0, 5));
  const irr = new Map([[Math.floor(days[5].t / 86400), 20]]);
  const w = wa.waterBalance(days, { crop: WCROP, soil: WSOIL, startT: days[0].t, nowT: days[0].t, utcOffset: 0, irrigation: irr });
  near(w.series[5].dr, 30 - 20 + 0 + 0 - 0 + 0 + 0 - 0, 20.0001); // sanity bound
  near(w.series[5].dr, 10, 1e-9); // 6×5 = 30 − 20
});

// ---------- soil / trafficability ----------
const LOAM = getSoil('loam');
test('trafficability: dry soil is 100, saturated is 0, monotonic in moisture', () => {
  assert.equal(trafficability(0.5 * LOAM.fc, LOAM, 35), 100);
  assert.equal(trafficability(1.2 * LOAM.fc, LOAM, 35), 0);
  let prev = 101;
  for (let s = 0.5; s <= 1.2; s += 0.05) { const t = trafficability(s * LOAM.fc, LOAM, 35); assert.ok(t <= prev + 1e-9); prev = t; }
});
test('trafficability: heavier machines lose traction earlier; fresh rain subtracts', () => {
  const th = 0.95 * LOAM.fc;
  assert.ok(trafficability(th, LOAM, 90) < trafficability(th, LOAM, 25));
  near(trafficability(th, LOAM, 35, 5), trafficability(th, LOAM, 35, 0) - 20, 1e-9);
  assert.equal(trafficability(null, LOAM, 35), null);
});
test('compaction risk labels', () => {
  assert.equal(compactionRisk(0.9 * LOAM.fc, LOAM, 80).level, 2);
  assert.equal(compactionRisk(0.5 * LOAM.fc, LOAM, 30).level, 0);
  assert.equal(compactionRisk(null, LOAM, 30).level, null);
});
test('topsoil moisture is depth-weighted and tolerates missing layers', () => {
  near(topsoilMoisture({ sm1: 0.1, sm3: 0.2, sm9: 0.3 }), (0.1 + 0.4 + 1.8) / 9, 1e-12);
  assert.equal(topsoilMoisture({ sm9: 0.25 }), 0.25);
  assert.equal(topsoilMoisture({}), null);
});
test('presets are internally consistent', () => {
  for (const [k, c] of Object.entries(CROPS)) { assert.ok(c.tcap > c.tbase, k); assert.equal(c.kc.length, 3, k); assert.equal(c.stages.length, 4, k); assert.ok(c.zr > 0 && c.p > 0 && c.p < 1, k); }
  for (const [k, s] of Object.entries(SOILS)) assert.ok(s.wp < s.fc && s.fc < s.sat, k);
});

// ---------- energy ----------
const PANEL = { areaM2: 1, eff: 0.2, pr: 0.85, noct: 45, gamma: -0.004, tiltDeg: 20, azDeg: 0 };
test('panel power hand-check at 1000 W/m², 25 °C ambient', () => near(en.panelPower(1000, 25, PANEL), 148.75, 0.01));
test('panel power is zero in the dark and never negative', () => { assert.equal(en.panelPower(0, 20, PANEL), 0); assert.equal(en.panelPower(-5, 20, PANEL), 0); });
test('drive power: rolling + aero, tailwind helps, floor at zero', () => {
  const v = { massKg: 100, crr: 0.1, cdA: 1, speedMs: 1, driveEff: 1 };
  near(en.drivePower(v, { headwind: 0, rho: 1.2 }), 98.1 + 0.6, 0.01);
  near(en.drivePower(v, { headwind: -5, rho: 1.2 }), 98.1 - 9.6, 0.01);
  assert.equal(en.drivePower({ ...v, crr: 0.001 }, { headwind: -9 }), 0);
  near(en.drivePower({ ...v, driveEff: 0.5 }, {}), (98.1 + 0.6) / 0.5, 0.01);
});
test('SoC projection: idle hotel load drains linearly at night; reserve flag works', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ t: i * 3600, poa: 0, t2: 20, w10: 0, pmsl: 1013 }));
  const cfg = { battery: { capWh: 1000, reservePct: 20 }, loads: { hotelW: 50, scoutW: 0, sprayW: 0, seedW: 0, sampleW: 0, driveEff: 0.7 }, panel: PANEL, vehicle: { massKg: 100, crr: 0.1, cdA: 1, speedMs: 1, headingDeg: null } };
  const p = en.projectSoC(rows, 0, { soc0: 100, startT: 1e9, durationH: 0, missionId: 'scout', cfg });
  near(p.series[0].soc, 95, 1e-9); near(p.series[3].soc, 80, 1e-9);
  assert.equal(p.reserveOk, true);
  const q = en.projectSoC(rows, 0, { soc0: 22, startT: 1e9, durationH: 0, missionId: 'scout', cfg });
  assert.equal(q.reserveOk, false);
});
test('SoC projection: mission hours add implement + drive load; SoC is clamped to 0–100', () => {
  const rows = Array.from({ length: 6 }, (_, i) => ({ t: i * 3600, poa: 0, t2: 20, w10: 0, w2: 0, pmsl: 1013 }));
  const cfg = { battery: { capWh: 1000, reservePct: 20 }, loads: { hotelW: 0, scoutW: 100, sprayW: 0, seedW: 0, sampleW: 0, driveEff: 1 }, panel: PANEL, vehicle: { massKg: 100, crr: 0.1, cdA: 1, speedMs: 1, headingDeg: null } };
  const p = en.projectSoC(rows, 0, { soc0: 100, startT: 3600, durationH: 1, missionId: 'scout', cfg });
  near(p.series[0].soc, 100, 1e-9);
  assert.ok(p.series[1].soc < 100 && p.series[1].soc > 75);
  const sunny = rows.map((r) => ({ ...r, poa: 1000 }));
  assert.equal(en.projectSoC(sunny, 0, { soc0: 99, startT: 1e9, durationH: 0, missionId: 'scout', cfg }).endSoc <= 100, true);
});

// ---------- sun ----------
test('sun position: equinox noon at the equator is overhead; night is below the horizon', () => {
  const p = sunPos(Date.UTC(2026, 2, 20, 12, 0) / 1000, 0, 0);
  assert.ok(p.elev > 85);
  assert.ok(sunPos(Date.UTC(2026, 2, 20, 0, 0) / 1000, 0, 0).elev < -60);
});
test('angDiff and glare logic', () => {
  assert.equal(angDiff(350, 10), 20); assert.equal(angDiff(0, 180), 180);
  assert.equal(glareLevel(5, 90, 100), 1);
  assert.equal(glareLevel(5, 90, 200), 0);
  assert.equal(glareLevel(40, 90, 90), 0);
  assert.equal(glareLevel(-2, 90, 90), 0);
  assert.equal(glareLevel(5, 90, null), null);
});
test('plane-of-array: flat panel in full beam equals GHI-ish; south tilt beats flat in winter noon', () => {
  const sun = { elev: 40, az: 180 };
  const irr = { dni: 800, dhi: 100, ghi: 800 * Math.sin((40 * Math.PI) / 180) + 100 };
  const flat = planeOfArray(irr, sun, 0, 180);
  near(flat, irr.ghi + 0, 1);
  assert.ok(planeOfArray(irr, sun, 50, 180) > flat);
  assert.equal(planeOfArray(irr, { elev: -3, az: 180 }, 20, 180), 0);
});
