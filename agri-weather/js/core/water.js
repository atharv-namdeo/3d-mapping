// Evapotranspiration and soil-water balance (FAO-56).
import { isNum, clamp } from './stats.js';
import { satVapPressure } from './thermo.js';
import { kcAt } from './agro.js';
import { dayKey } from './series.js';

const GSC = 0.082; // MJ m-2 min-1
const SIGMA = 4.903e-9; // MJ K-4 m-2 day-1

export const dayOfYear = (date) => {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  return Math.floor((d - Date.UTC(date.getUTCFullYear(), 0, 0)) / 86400000);
};

/** Extra-terrestrial radiation Ra (MJ m-2 day-1) and daylight hours N. FAO-56 eq. 21, 25, 34. */
export function extraterrestrial(latDeg, doy) {
  const phi = (latDeg * Math.PI) / 180;
  const dr = 1 + 0.033 * Math.cos((2 * Math.PI * doy) / 365);
  const dec = 0.409 * Math.sin((2 * Math.PI * doy) / 365 - 1.39);
  const x = clamp(-Math.tan(phi) * Math.tan(dec), -1, 1);
  const ws = Math.acos(x);
  const Ra = ((24 * 60) / Math.PI) * GSC * dr * (ws * Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.sin(ws));
  return { Ra, N: (24 / Math.PI) * ws };
}

/**
 * FAO-56 Penman–Monteith reference evapotranspiration, daily (mm/day).
 * Inputs: tmin,tmax °C; rhmin,rhmax % (or rhmean); u2 m/s at 2 m; Rs MJ m-2 day-1 OR sunshine hours n;
 * latDeg; z elevation m; doy day of year.
 */
export function et0PenmanMonteith({ tmin, tmax, rhmin, rhmax, rhmean, u2, Rs, n, latDeg, z = 0, doy }) {
  const Tm = (tmax + tmin) / 2;
  const P = 101.3 * ((293 - 0.0065 * z) / 293) ** 5.26;
  const gamma = 0.000665 * P;
  const es = (satVapPressure(tmax) + satVapPressure(tmin)) / 2;
  const ea = isNum(rhmin) && isNum(rhmax)
    ? (satVapPressure(tmin) * (rhmax / 100) + satVapPressure(tmax) * (rhmin / 100)) / 2
    : (rhmean / 100) * es;
  const delta = (4098 * satVapPressure(Tm)) / (Tm + 237.3) ** 2;
  const { Ra, N } = extraterrestrial(latDeg, doy);
  const rs = isNum(Rs) ? Rs : (0.25 + 0.5 * (n / N)) * Ra;
  const Rso = (0.75 + 2e-5 * z) * Ra;
  const Rns = 0.77 * rs;
  const Rnl = SIGMA * ((((tmax + 273.16) ** 4) + ((tmin + 273.16) ** 4)) / 2) * (0.34 - 0.14 * Math.sqrt(ea)) * (1.35 * clamp(rs / Rso, 0.3, 1) - 0.35);
  const Rn = Rns - Rnl;
  const et0 = (0.408 * delta * Rn + (gamma * 900 * u2 * (es - ea)) / (Tm + 273)) / (delta + gamma * (1 + 0.34 * u2));
  return { et0, Rn, Rs: rs, Ra, N, delta, gamma, es, ea };
}

/** Hargreaves–Samani ET0 (mm/day): fallback when only temperature is known. */
export function et0Hargreaves(tmin, tmax, Ra) {
  const Tm = (tmax + tmin) / 2;
  return Math.max(0, 0.0023 * (Tm + 17.8) * Math.sqrt(Math.max(0, tmax - tmin)) * 0.408 * Ra);
}

/** Total available water (mm) in the root zone. */
export const taw = (soil, zr) => 1000 * (soil.fc - soil.wp) * zr;

/**
 * Single-Kc daily root-zone water balance (FAO-56 ch. 8, simplified).
 *   Dr_i = clamp(Dr_{i-1} − Peff − I + ETc_adj, 0, TAW)
 *   Peff = rain >= 2 mm ? rain : 0   (runoff and interception are not modelled)
 *   Ks   = (TAW − Dr)/(TAW − RAW) when Dr > RAW else 1;  ETc_adj = Ks · Kc · ET0
 * Kc follows the thermal-time fraction of the season; with no sowing date Kc_mid is assumed.
 *
 * @param days [{t, precip, et0}] ascending daily rows (observed/modelled past + forecast)
 * @param o { crop, soil, startT (unix s: soil assumed at field capacity at the START of this day), nowT,
 *            gddByDay: Map(dayKey → cumGDD) | null, irrigation: Map(dayKey → mm) | null, utcOffset }
 */
export function waterBalance(days, o) {
  const { crop, soil, startT, nowT, utcOffset = 0 } = o;
  const TAW = taw(soil, crop.zr);
  const RAW = crop.p * TAW;
  const startKey = dayKey(startT, utcOffset);
  const nowKey = dayKey(nowT, utcOffset);
  let dr = 0;
  const out = [];
  for (const d of days) {
    const k = dayKey(d.t, utcOffset);
    if (k < startKey) continue;
    const cum = o.gddByDay ? o.gddByDay.get(k) : null;
    const kc = isNum(cum) ? kcAt(cum / crop.gddMat, crop.kc) : crop.kc[1];
    const ks = dr > RAW ? clamp((TAW - dr) / (TAW - RAW), 0, 1) : 1;
    const et0 = isNum(d.et0) ? d.et0 : 0;
    const etc = ks * kc * et0;
    const rain = isNum(d.precip) ? d.precip : 0;
    const peff = rain >= 2 ? rain : 0;
    const irr = o.irrigation?.get(k) ?? 0;
    dr = clamp(dr - peff - irr + etc, 0, TAW);
    out.push({ t: d.t, key: k, dr, raw: RAW, taw: TAW, ks, kc, etc, peff, forecast: k > nowKey, today: k === nowKey });
  }
  const today = out.find((r) => r.today) ?? out.filter((r) => !r.forecast).pop() ?? null;
  const due = out.find((r) => r.forecast && r.dr >= RAW) ?? (today && today.dr >= RAW ? today : null);
  return {
    series: out, TAW, RAW, today,
    needsWaterNow: !!today && today.dr >= RAW,
    due, // first day at/after today when depletion reaches RAW
    refillMm: due ? due.dr : today ? today.dr : null,
    pctOfRaw: today ? Math.round((100 * today.dr) / RAW) : null,
    assumedKcMid: !o.gddByDay,
    note: 'Single-Kc FAO-56 balance. Calibrate with rover soil-moisture probes.',
  };
}
