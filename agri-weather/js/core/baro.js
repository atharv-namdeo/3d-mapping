// Offline barometric forecasting from the rover's own pressure sensor. No network needed.
//
// Why tide-correct? In the tropics and subtropics the atmosphere has a semi-diurnal pressure tide of ~1–2 hPa
// (maxima ≈ 10:00 and 22:00 local solar time). A naive 3-hour pressure tendency would read that as a front.
// We remove an approximate tide A·cos²(lat)·cos(2π(h−10)/12), A = 1.2 hPa, before computing tendency.
import { isNum } from './stats.js';

export const TIDE_AMPLITUDE_HPA = 1.2;

/** Approximate semi-diurnal pressure tide (hPa) at local solar hour h (0..24) and latitude. */
export function pressureTide(hourLocal, latDeg) {
  const c = Math.cos((latDeg * Math.PI) / 180);
  return TIDE_AMPLITUDE_HPA * c * c * Math.cos(((hourLocal - 10) * Math.PI) / 6);
}

/** Local solar hour (0..24) from a unix-ms timestamp and longitude (equation of time ignored; < 17 min error). */
export function solarHour(tMs, lonDeg) {
  const utcH = ((tMs / 3600000) % 24 + 24) % 24;
  return (utcH + lonDeg / 15 + 24) % 24;
}

/**
 * Tide-corrected pressure at `target` (ms) from a short linear fit over [target − 20 min, target + 20 min].
 * A straight-line fit is unbiased for a steady trend (a plain average of the last few samples lags it).
 * Requires a sample within 10 min of the target. With < 3 samples falls back to their mean.
 */
function pressureAt(samples, target, lonDeg, latDeg, backMs = 20 * 60000, fwdMs = 20 * 60000) {
  const pts = samples
    .filter((s) => isNum(s.p) && s.ts >= target - backMs && s.ts <= target + fwdMs)
    .map((s) => ({ x: (s.ts - target) / 60000, y: s.p - pressureTide(solarHour(s.ts, lonDeg), latDeg) }));
  if (!pts.length || !pts.some((q) => Math.abs(q.x) <= 10)) return null;
  const n = pts.length;
  const mx = pts.reduce((a, q) => a + q.x, 0) / n;
  const my = pts.reduce((a, q) => a + q.y, 0) / n;
  if (n < 3) return my - 0; // too few points for a slope
  let sxx = 0, sxy = 0;
  for (const q of pts) { sxx += (q.x - mx) ** 2; sxy += (q.x - mx) * (q.y - my); }
  if (sxx < 1e-9) return my;
  return my - (sxy / sxx) * mx; // intercept: value at x = 0 (the target)
}

/**
 * 3-hour pressure tendency (hPa / 3 h) with the tide removed.
 * samples: [{ts (ms), p (hPa, any consistent reference)}]. Needs data near both `now` and `now − 3 h`.
 */
export function tendency3h(samples, nowMs, latDeg, lonDeg) {
  const a = pressureAt(samples, nowMs, lonDeg, latDeg, 20 * 60000, 0);
  const b = pressureAt(samples, nowMs - 3 * 3600000, lonDeg, latDeg);
  if (a === null || b === null) return null;
  return a - b;
}

/** Met Office-style tendency classes (hPa per 3 h). |Δ| < 0.5 is treated as steady (sensor noise margin). */
export function tendencyClass(d) {
  if (!isNum(d)) return { id: 'unknown', label: 'No trend yet', dir: 0 };
  const a = Math.abs(d);
  const dir = d < 0 ? -1 : 1;
  if (a < 0.5) return { id: 'steady', label: 'Steady', dir: 0 };
  const word = a <= 1.5 ? 'slowly' : a <= 3.5 ? '' : a <= 6 ? 'quickly' : 'very rapidly';
  const verb = dir < 0 ? 'Falling' : 'Rising';
  return { id: `${dir < 0 ? 'fall' : 'rise'}_${word || 'normal'}`.replace(' ', '_'), label: `${verb}${word ? ' ' + word : ''}`, dir };
}

/**
 * Plain-language outlook from tendency and sea-level pressure. A heuristic (WMO/Met Office rules of thumb),
 * NOT a calibrated forecast; it is shown only as the offline fallback and as a cross-check on model output.
 * @returns {{text:string, rain:'low'|'medium'|'high', wind:'calm'|'breezy'|'strong', confidence:'low'}}
 */
export function outlook(d3, pMsl) {
  const t = tendencyClass(d3);
  const low = isNum(pMsl) && pMsl < 1005;
  const high = isNum(pMsl) && pMsl >= 1020;
  if (t.id === 'unknown') return { text: 'Collecting pressure history (needs 3 h)', rain: 'low', wind: 'calm', confidence: 'low' };
  if (d3 <= -6) return { text: 'Very rapid fall: storm or strong winds likely within hours', rain: 'high', wind: 'strong', confidence: 'low' };
  if (d3 <= -3.6) return { text: 'Deteriorating: rain and wind likely in 6–12 h', rain: 'high', wind: 'breezy', confidence: 'low' };
  if (d3 <= -1.6) return { text: low ? 'Unsettled: rain likely within 12–24 h' : 'Turning unsettled: rain possible within 12–24 h', rain: low ? 'high' : 'medium', wind: 'breezy', confidence: 'low' };
  if (d3 <= -0.5) return { text: low ? 'Slowly deteriorating, showers possible' : 'Gradual change, little rain expected soon', rain: low ? 'medium' : 'low', wind: 'calm', confidence: 'low' };
  if (d3 < 0.5) return { text: high ? 'Settled and fair' : low ? 'Unsettled, little change' : 'Little change', rain: low ? 'medium' : 'low', wind: 'calm', confidence: 'low' };
  if (d3 < 1.6) return { text: 'Slowly improving', rain: 'low', wind: 'calm', confidence: 'low' };
  if (d3 < 3.6) return { text: 'Improving, clearing; may turn breezy', rain: 'low', wind: 'breezy', confidence: 'low' };
  return { text: 'Rapid rise: clearing but gusty, cooler air arriving', rain: 'low', wind: 'strong', confidence: 'low' };
}

/**
 * Front / squall detector from the last ~15 minutes of samples.
 * Signals (any 2 → critical, 1 → warn): pressure change ≥ 2 hPa in 15 min, wind-direction shift ≥ 60°,
 * temperature drop ≥ 3 °C in 10 min, gust factor gust/mean ≥ 1.8 with gust ≥ 8 m/s.
 * samples: [{ts ms, p, temp, wind, gust, wdir}] ascending.
 */
export function frontSignals(samples, nowMs) {
  const win = (ms) => samples.filter((s) => s.ts >= nowMs - ms && s.ts <= nowMs);
  const signals = [];
  const w15 = win(15 * 60000);
  const w10 = win(10 * 60000);
  const span = (arr, k) => {
    const v = arr.map((s) => s[k]).filter(isNum);
    return v.length >= 2 ? [v[0], v[v.length - 1]] : null;
  };
  const p = span(w15, 'p');
  if (p && Math.abs(p[1] - p[0]) >= 2) signals.push({ id: 'pressure', text: `Pressure ${p[1] > p[0] ? 'jump' : 'drop'} ${Math.abs(p[1] - p[0]).toFixed(1)} hPa / 15 min` });
  const wd = span(w15, 'wdir');
  if (wd) {
    const d = Math.abs((((wd[1] - wd[0]) % 360) + 540) % 360 - 180);
    if (d >= 60) signals.push({ id: 'shift', text: `Wind shift ${Math.round(d)}° in 15 min` });
  }
  const t = span(w10, 'temp');
  if (t && t[0] - t[1] >= 3) signals.push({ id: 'cooling', text: `Temperature fell ${(t[0] - t[1]).toFixed(1)} °C in 10 min` });
  const last = w15[w15.length - 1];
  if (last && isNum(last.gust) && isNum(last.wind) && last.gust >= 8 && last.wind > 0.5 && last.gust / last.wind >= 1.8) {
    signals.push({ id: 'gusty', text: `Gust factor ${(last.gust / last.wind).toFixed(1)} (${last.gust.toFixed(0)} m/s gust)` });
  }
  return { signals, level: signals.length >= 2 ? 2 : signals.length === 1 ? 1 : 0 };
}
