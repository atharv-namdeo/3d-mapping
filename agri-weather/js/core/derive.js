// Adds derived fields to each hourly row. Pure; mutates and returns the rows array.
import { isNum, sum } from './stats.js';
import { dewPoint, wetBulb, vpd as vpdFn, heatIndex, windChill, windAtHeight, lclHeight } from './thermo.js';
import { sunPos, glareLevel, planeOfArray } from './sun.js';
import { topsoilMoisture, trafficability } from './soil.js';

/** Level (0/1/2) of lightning / severe-convection risk from weather code, CAPE and lifted index. */
export function lightningLevel(r) {
  const code = r.wcode;
  if (code === 95 || code === 96 || code === 99) return 2;
  if (isNum(r.cape) && isNum(r.li)) {
    if (r.cape >= 2000 && r.li <= -4) return 2;
    if (r.cape >= 1000 && r.li <= -2) return 1;
  }
  return isNum(r.cape) || isNum(code) ? 0 : null;
}

/** Icing/frost level: freezing precipitation = 2; ground frost or near-freezing saturated air = 1. */
export function iceLevel(r) {
  const c = r.wcode;
  if (c === 56 || c === 57 || c === 66 || c === 67) return 2;
  if (!isNum(r.t2)) return null;
  const spread = isNum(r.td) ? r.t2 - r.td : null;
  if ((isNum(r.ts0) && r.ts0 <= 0) || (r.t2 <= 1 && spread !== null && spread < 2)) return 1;
  return 0;
}

/**
 * Temperature-inversion (spray-drift) risk: 0 none, 1 suspected, 2 likely.
 * Uses the 80 m − 2 m temperature difference when available; otherwise a calm, clear, low-sun fallback.
 */
export function inversionLevel(r) {
  if (!isNum(r.w10)) return null;
  if (isNum(r.t80) && isNum(r.t2)) {
    const dT = r.t80 - r.t2;
    if (dT >= 1.0 && r.w10 <= 2) return 2;
    if (dT >= 0.5 && r.w10 <= 3) return 1;
    return 0;
  }
  if (isNum(r.sunElev) && r.sunElev < 5 && isNum(r.cloud) && r.cloud <= 30 && r.w10 <= 1.5) return 1;
  return 0;
}

/**
 * @param {Array} rows hourly rows (see series.js)
 * @param {object} ctx { lat, lon, soil, vehicle, panel, heading, z0 }
 */
export function derive(rows, ctx) {
  const { lat, lon, soil, vehicle, panel } = ctx;
  const z0 = ctx.z0 ?? 0.03;
  const gp = vehicle?.groundPressureKpa ?? 35;
  const n = rows.length;
  for (let i = 0; i < n; i++) {
    const r = rows[i];
    if (!isNum(r.td) && isNum(r.t2) && isNum(r.rh)) r.td = dewPoint(r.t2, r.rh);
    if (isNum(r.t2) && isNum(r.rh)) {
      r.tw = wetBulb(r.t2, r.rh);
      r.dT = r.t2 - r.tw;
      r.hi = heatIndex(r.t2, r.rh);
      if (!isNum(r.vpd)) r.vpd = vpdFn(r.t2, r.rh);
      if (isNum(r.w10)) r.wc = windChill(r.t2, r.w10 * 3.6);
    }
    if (isNum(r.t2) && isNum(r.td)) r.lcl = lclHeight(r.t2, r.td);
    r.w2 = isNum(r.w10) ? windAtHeight(r.w10, 10, 2, z0) : null;
    // rain during the hour that STARTS at t is reported on the next row (sums are "preceding hour")
    const nxt = rows[i + 1];
    r.pr = nxt && isNum(nxt.precip) ? nxt.precip : isNum(r.precip) ? r.precip : null;
    // consecutive dry hours ahead (rain < 0.2 mm/h), capped at 48
    let dry = 0;
    for (let j = i; j < n && dry < 48; j++) {
      const rj = rows[j + 1] ?? rows[j];
      if (isNum(rj.precip) && rj.precip >= 0.2) break;
      dry++;
    }
    r.dryAhead = dry;
    r.dryTruncated = i + dry >= n - 1; // ran off the end of the forecast
    r.rain24 = sum(rows.slice(i + 1, i + 25).map((x) => x.precip));
    r.rain6past = sum(rows.slice(Math.max(0, i - 5), i + 1).map((x) => x.precip));
    // sun at the middle of the hour
    const sp = sunPos(r.t + 1800, lat, lon);
    r.sunElev = sp.elev;
    r.sunAz = sp.az;
    r.glare = glareLevel(sp.elev, sp.az, ctx.heading);
    r.dark = sp.elev < -6 ? 1 : 0; // below civil twilight
    // soil
    r.sm = topsoilMoisture(r);
    r.smRel = soil && isNum(r.sm) ? r.sm / soil.fc : null;
    r.traf = soil ? trafficability(r.sm, soil, gp, r.rain6past) : null;
    r.light = lightningLevel(r);
    r.ice = iceLevel(r);
    r.inv = inversionLevel(r);
    // solar plane-of-array irradiance: prefer the API's GTI (requested with the same tilt/azimuth)
    if (isNum(r.gti)) r.poa = r.gti;
    else if (panel && isNum(r.dni) && isNum(r.dhi) && isNum(r.ghi)) {
      r.poa = planeOfArray({ dni: r.dni, dhi: r.dhi, ghi: r.ghi }, sp, panel.tiltDeg, (180 + panel.azDeg + 360) % 360);
    } else r.poa = isNum(r.ghi) ? r.ghi : null;
    if (vehicle && ctx.battery && isNum(r.t2)) {
      r.tbat = r.t2 + ctx.battery.selfHeatK + ctx.battery.sunHeatK * ((r.ghi ?? 0) / 1000);
    }
  }
  return rows;
}
