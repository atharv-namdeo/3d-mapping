// Soil moisture, trafficability and compaction risk.
import { clamp, isNum } from './stats.js';

/** Depth-weighted (0–1, 1–3, 3–9 cm → thickness 1, 2, 6 cm) volumetric moisture. Uses whatever layers exist. */
export function topsoilMoisture(row) {
  const L = [
    [row.sm1, 1],
    [row.sm3, 2],
    [row.sm9, 6],
  ];
  let s = 0;
  let w = 0;
  for (const [v, k] of L) if (isNum(v)) { s += v * k; w += k; }
  return w ? s / w : null;
}

/** Relative saturation = θ / field capacity. 1.0 means field capacity. */
export const relSat = (theta, soil) => (isNum(theta) ? theta / soil.fc : null);

/**
 * Trafficability index 0–100 (100 = firm, 0 = do not drive). Piecewise-linear in relative saturation s = θ/FC.
 * Heavier ground pressure moves the 50-point earlier: sLimit = 1 − clamp((gp − 20)/200, 0, 0.3).
 *   s <= sLimit − 0.25 → 100;  s = sLimit → 50;  s >= sLimit + 0.15 → 0.
 * Recent rain (last 6 h, mm) subtracts 4 points per mm up to 30, because model soil moisture lags a fresh shower.
 */
export function trafficability(theta, soil, groundPressureKpa, rain6h = 0) {
  if (!isNum(theta)) return null;
  const s = theta / soil.fc;
  const sLim = 1 - clamp((groundPressureKpa - 20) / 200, 0, 0.3);
  const a = sLim - 0.25;
  const c = sLim + 0.15;
  let idx;
  if (s <= a) idx = 100;
  else if (s <= sLim) idx = 100 - (50 * (s - a)) / (sLim - a);
  else if (s <= c) idx = 50 - (50 * (s - sLim)) / (c - sLim);
  else idx = 0;
  idx -= clamp(4 * (isNum(rain6h) ? rain6h : 0), 0, 30);
  return clamp(idx, 0, 100);
}

/** Compaction risk label from ground pressure and relative saturation. */
export function compactionRisk(theta, soil, groundPressureKpa) {
  if (!isNum(theta)) return { level: null, text: 'Unknown' };
  const s = theta / soil.fc;
  if (groundPressureKpa > 60 && s > 0.8) return { level: 2, text: 'High — heavy machine on wet soil' };
  if (groundPressureKpa > 60 && s > 0.65) return { level: 1, text: 'Moderate — wait for drier soil' };
  if (s > 1.0) return { level: 1, text: 'Moderate — soil above field capacity' };
  if (s > 0.9 && groundPressureKpa > 35) return { level: 1, text: 'Moderate' };
  return { level: 0, text: 'Low' };
}

/**
 * Drydown ETA: first future hour whose trafficability index reaches `target`.
 * rows must carry `traf`. Returns {t, hours} or null when not reached within the horizon.
 */
export function drydownEta(rows, i0, target = 50) {
  for (let i = i0; i < rows.length; i++) {
    if (isNum(rows[i].traf) && rows[i].traf >= target) return { t: rows[i].t, hours: i - i0 };
  }
  return null;
}
