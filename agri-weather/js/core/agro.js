// Agronomy models driven by hourly rows / daily summaries. All pure.
// Models that are simplified relative to the published versions say so in their `note`.
import { isNum, mean, min, max, clamp } from './stats.js';
import { dayKey } from './series.js';

// ---------- growing degree days ----------
/** Daily GDD. 'modified': clip both Tmax and Tmin to [tbase, tcap]. 'simple': mean − base, floored at 0. */
export function gddDay(tmax, tmin, { tbase, tcap, method = 'modified' }) {
  if (!isNum(tmax) || !isNum(tmin)) return null;
  if (method === 'simple') return Math.max(0, (tmax + tmin) / 2 - tbase);
  const c = (x) => clamp(x, tbase, tcap);
  return Math.max(0, (c(tmax) + c(tmin)) / 2 - tbase);
}

/**
 * Cumulative GDD from sowing.
 * @param days [{t (unix s, local midnight), tmax, tmin}] ascending
 * @param sowT unix seconds of local midnight of the sowing day (or any time that day)
 * @returns [{t, gdd, cum, missing}] for days >= sow day
 */
export function gddSeries(days, sowT, crop, utcOffset = 0) {
  const sowKey = dayKey(sowT, utcOffset);
  let cum = 0;
  const out = [];
  for (const d of days) {
    if (dayKey(d.t, utcOffset) < sowKey) continue;
    const g = gddDay(d.tmax, d.tmin, crop);
    if (g !== null) cum += g;
    out.push({ t: d.t, gdd: g ?? 0, cum, missing: g === null });
  }
  return out;
}

/** Growth stage from the fraction of maturity GDD: [0–.12) establishment, [.12–.45) vegetative, [.45–.75) reproductive, rest filling. */
export function stageAt(cum, crop) {
  const frac = cum / crop.gddMat;
  const edges = [0.12, 0.45, 0.75];
  let idx = 0;
  while (idx < edges.length && frac >= edges[idx]) idx++;
  return { index: idx, name: crop.stages[idx], frac, pct: Math.round(clamp(frac, 0, 1) * 100), matured: frac >= 1 };
}

/** FAO-56 style crop coefficient by thermal-time fraction: initial to 15 %, rising to mid at 45 %, mid to 80 %, falling to end at 100 %. */
export function kcAt(frac, [ini, mid, end]) {
  if (frac <= 0.15) return ini;
  if (frac <= 0.45) return ini + ((mid - ini) * (frac - 0.15)) / 0.3;
  if (frac <= 0.8) return mid;
  if (frac <= 1) return mid + ((end - mid) * (frac - 0.8)) / 0.2;
  return end;
}

// ---------- daily aggregation of hourly rows ----------
/** Group hourly rows into local civil days. Only days with >= minHours rows count as complete. */
export function dailyStats(rows, utcOffset, minHours = 20) {
  const map = new Map();
  for (const r of rows) {
    const k = dayKey(r.t, utcOffset);
    let d = map.get(k);
    if (!d) { d = { key: k, t0: k * 86400 - utcOffset, rows: [] }; map.set(k, d); }
    d.rows.push(r);
  }
  const out = [];
  for (const d of [...map.values()].sort((a, b) => a.key - b.key)) {
    const T = d.rows.map((r) => r.t2).filter(isNum);
    const rh = d.rows.map((r) => r.rh);
    out.push({
      key: d.key,
      t0: d.t0,
      n: d.rows.length,
      complete: d.rows.length >= minHours,
      tmin: min(T),
      tmax: max(T),
      hoursRH90: d.rows.filter((r) => isNum(r.rh) && r.rh >= 90).length,
      hoursWet: d.rows.filter((r) => (isNum(r.rh) && r.rh >= 90) || (isNum(r.precip) && r.precip >= 0.1)).length,
      hours21_30: d.rows.filter((r) => isNum(r.t2) && r.t2 >= 21 && r.t2 <= 30).length,
      hoursHot35: d.rows.filter((r) => isNum(r.t2) && r.t2 >= 35).length,
      rhMean: mean(rh),
      precip: d.rows.reduce((s, r) => s + (isNum(r.precip) ? r.precip : 0), 0),
    });
  }
  return out;
}

// ---------- disease ----------
/**
 * Late-blight criteria. A day "qualifies" with Tmin >= 10 °C and enough hours of RH >= 90 %.
 *  - Smith period (UK, 1956): two consecutive qualifying days with >= 11 h.
 *  - Hutton criteria: two consecutive qualifying days with >= 6 h.
 * The alert is attached to the SECOND day. Incomplete days never qualify.
 */
export function blightRisk(days) {
  const out = [];
  for (let i = 0; i < days.length; i++) {
    const d = days[i];
    const q = (h) => d.complete && isNum(d.tmin) && d.tmin >= 10 && d.hoursRH90 >= h;
    const p = days[i - 1];
    const qp = (h) => p && p.complete && isNum(p.tmin) && p.tmin >= 10 && p.hoursRH90 >= h;
    out.push({ key: d.key, t0: d.t0, smith: !!(q(11) && qp(11)), hutton: !!(q(6) && qp(6)), hoursRH90: d.hoursRH90, tmin: d.tmin, complete: d.complete });
  }
  return out;
}

/**
 * Powdery-mildew index, Gubler–Thomas style (SIMPLIFIED): a day is favourable with >= 6 h at 21–30 °C.
 * After 3 consecutive favourable days the index becomes 20, then +20 per favourable day (max 100).
 * An unfavourable day subtracts 10 (min 0); hours >= 35 °C subtract a further 10.
 * Published implementations use sub-hourly temperatures and a slightly different reset rule.
 */
export function powderyMildew(days) {
  let run = 0;
  let idx = 0;
  const out = [];
  for (const d of days) {
    if (!d.complete) { out.push({ key: d.key, t0: d.t0, index: idx, favourable: null }); continue; }
    const fav = d.hours21_30 >= 6;
    if (fav) {
      run++;
      if (run === 3) idx = Math.max(idx, 20);
      else if (run > 3) idx = Math.min(100, idx + 20);
    } else {
      run = 0;
      idx = Math.max(0, idx - 10);
    }
    if (d.hoursHot35 >= 1) idx = Math.max(0, idx - 10);
    out.push({ key: d.key, t0: d.t0, index: idx, favourable: fav });
  }
  return out;
}

export const riskLabel = (idx) => (idx >= 60 ? 'High' : idx >= 20 ? 'Moderate' : idx > 0 ? 'Low' : 'None');

// ---------- frost and heat ----------
/**
 * Night-minimum outlook. For each local night (18:00 → 09:00) the model minimum is lowered for radiative cooling:
 *   clear (cloud < 20 %) and calm (< 1.7 m/s): −3 K;  cloud < 40 % & wind < 3: −2;  cloud < 60 % & wind < 4.5: −1;  else 0.
 * `bias` (model − observed, K) from the rover thermometer is subtracted when known.
 * Level: 2 if the field minimum <= crop.frostCrit, 1 if within 2 K of it, else 0.
 */
export function frostOutlook(rows, utcOffset, crop, nowT, bias = 0) {
  const nights = new Map();
  for (const r of rows) {
    const local = r.t + utcOffset;
    const day = Math.floor(local / 86400);
    const hour = Math.floor((local % 86400) / 3600);
    const nightKey = hour >= 18 ? day : hour < 9 ? day - 1 : null;
    if (nightKey === null) continue;
    let n = nights.get(nightKey);
    if (!n) { n = { key: nightKey, rows: [] }; nights.set(nightKey, n); }
    n.rows.push(r);
  }
  const out = [];
  for (const n of [...nights.values()].sort((a, b) => a.key - b.key)) {
    if (n.rows.length < 10) continue;
    const endT = n.rows[n.rows.length - 1].t;
    if (endT < nowT) continue; // night already over
    const tmin = min(n.rows.map((r) => r.t2));
    const cloud = mean(n.rows.map((r) => r.cloud));
    const wind = mean(n.rows.map((r) => r.w10));
    let adj = 0;
    if (isNum(cloud) && isNum(wind)) {
      if (cloud < 20 && wind < 1.7) adj = 3;
      else if (cloud < 40 && wind < 3) adj = 2;
      else if (cloud < 60 && wind < 4.5) adj = 1;
    }
    const field = tmin - adj - (isNum(bias) ? bias : 0);
    const level = field <= crop.frostCrit ? 2 : field <= crop.frostCrit + 2 ? 1 : 0;
    out.push({ key: n.key, startT: n.rows[0].t, tModel: tmin, adj, tField: field, level, cloud, wind, radiative: adj >= 2 });
  }
  return out;
}

/** Heat-stress outlook per local day: hours above the crop threshold and killing-degree excess. */
export function heatOutlook(days, rows, crop) {
  return days.filter((d) => d.complete).map((d) => ({
    key: d.key, t0: d.t0, tmax: d.tmax,
    hoursAbove: rows.filter((r) => r.t >= d.t0 && r.t < d.t0 + 86400 && isNum(r.t2) && r.t2 > crop.heatC).length,
    excess: Math.max(0, d.tmax - crop.heatC),
    level: d.tmax > crop.heatC + 3 ? 2 : d.tmax > crop.heatC ? 1 : 0,
  }));
}

/**
 * Planting window from soil temperature: a day is "warm enough" when its mean 6 cm soil temperature >= crop.soilTempMin.
 * Ready when the last 3 complete days (ending today) all qualify; also reports the first run of 3 in the forecast.
 */
export function plantingWindow(rows, utcOffset, crop, nowT) {
  const per = new Map();
  for (const r of rows) {
    if (!isNum(r.ts6)) continue;
    const k = dayKey(r.t, utcOffset);
    const d = per.get(k) ?? { key: k, t0: k * 86400 - utcOffset, v: [] };
    d.v.push(r.ts6);
    per.set(k, d);
  }
  const days = [...per.values()].sort((a, b) => a.key - b.key).filter((d) => d.v.length >= 20).map((d) => ({ key: d.key, t0: d.t0, mean: mean(d.v), ok: mean(d.v) >= crop.soilTempMin }));
  const today = dayKey(nowT, utcOffset);
  const upToToday = days.filter((d) => d.key <= today);
  const last3 = upToToday.slice(-3);
  const readyNow = last3.length === 3 && last3.every((d) => d.ok);
  let firstReady = null;
  for (let i = 2; i < days.length; i++) {
    if (days[i].key >= today && days[i].ok && days[i - 1].ok && days[i - 2].ok) { firstReady = days[i].t0; break; }
  }
  return { days, readyNow, firstReady, need: crop.soilTempMin };
}
