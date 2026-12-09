// Rover telemetry: schema, normalisation and quality control.
//
// Wire format (JSON, SI units, any subset of fields):
//   { ts: <ms or ISO>, source: "rover-1", lat, lon, heading, speed,
//     t (°C), rh (%), p (hPa, station), wind (m/s), gust (m/s), wdir (°),
//     rain (mm/h), soilM (m³/m³), soilT (°C), leaf (0..1), lux/ghi (W/m²),
//     soc (%), battV (V), battT (°C), motorT (°C), slip (0..1) }
import { isNum, median, mad } from './stats.js';

export const FIELDS = {
  t: { min: -40, max: 85, step: 6, label: 'Air temp', unit: '°C' },
  rh: { min: 0, max: 100, step: 40, label: 'Humidity', unit: '%' },
  p: { min: 300, max: 1100, step: 4, label: 'Pressure', unit: 'hPa' },
  wind: { min: 0, max: 75, label: 'Wind', unit: 'm/s', canFlat: true },
  gust: { min: 0, max: 100, label: 'Gust', unit: 'm/s', canFlat: true },
  wdir: { min: 0, max: 360, label: 'Wind dir', unit: '°', canFlat: true },
  rain: { min: 0, max: 500, label: 'Rain', unit: 'mm/h', canFlat: true },
  soilM: { min: 0, max: 0.7, step: 0.1, label: 'Soil moisture', unit: 'm³/m³' },
  soilT: { min: -20, max: 80, step: 5, label: 'Soil temp', unit: '°C' },
  leaf: { min: 0, max: 1, label: 'Leaf wetness', unit: '', canFlat: true },
  ghi: { min: 0, max: 1500, label: 'Irradiance', unit: 'W/m²', canFlat: true },
  soc: { min: 0, max: 100, step: 10, label: 'Battery SoC', unit: '%' },
  battV: { min: 0, max: 1000, label: 'Battery V', unit: 'V' },
  battT: { min: -40, max: 100, step: 8, label: 'Battery temp', unit: '°C' },
  motorT: { min: -40, max: 200, step: 12, label: 'Motor temp', unit: '°C' },
  slip: { min: -0.5, max: 1.5, label: 'Wheel slip', unit: '', canFlat: true },
  heading: { min: 0, max: 360, label: 'Heading', unit: '°', canFlat: true },
  speed: { min: 0, max: 30, label: 'Speed', unit: 'm/s', canFlat: true },
};

/** Parse and clamp one telemetry message. Never throws; unknown / non-numeric fields are dropped. */
export function normalizeTelemetry(raw, nowMs = Date.now()) {
  if (!raw || typeof raw !== 'object') return null;
  let ts = raw.ts;
  if (typeof ts === 'string') ts = Date.parse(ts);
  if (!isNum(ts)) ts = nowMs;
  if (ts < 1e11) ts *= 1000; // seconds → ms
  if (ts > nowMs + 5 * 60000) return null; // timestamps from the future are rejected (clock errors)
  const out = { ts, source: typeof raw.source === 'string' ? raw.source.slice(0, 40) : 'unknown' };
  for (const k of Object.keys(FIELDS)) if (isNum(raw[k])) out[k] = raw[k];
  if (isNum(raw.lat) && isNum(raw.lon) && Math.abs(raw.lat) <= 90 && Math.abs(raw.lon) <= 180) { out.lat = raw.lat; out.lon = raw.lon; }
  if (isNum(raw.lux) && !isNum(out.ghi)) out.ghi = raw.lux / 120; // rough lux → W/m² (sunlight ≈ 120 lx per W/m²)
  return out;
}

/**
 * Quality flags for the latest sample against recent history and (optionally) the model.
 * Returns { field: 'good' | 'suspect' | 'bad' | 'stale' }.
 *   bad     — outside the physical range
 *   stale   — older than maxAgeMs
 *   suspect — a step bigger than physically plausible, flat-lined, or far from the model
 */
export function qualityFlags(history, nowMs, o = {}) {
  const maxAgeMs = o.maxAgeMs ?? 120000;
  const flags = {};
  const latest = history[history.length - 1];
  if (!latest) return flags;
  for (const [k, spec] of Object.entries(FIELDS)) {
    // latest non-null value of this field
    let idx = -1;
    for (let i = history.length - 1; i >= 0; i--) if (isNum(history[i][k])) { idx = i; break; }
    if (idx < 0) continue;
    const s = history[idx];
    const v = s[k];
    if (nowMs - s.ts > maxAgeMs) { flags[k] = 'stale'; continue; }
    if (v < spec.min || v > spec.max) { flags[k] = 'bad'; continue; }
    let flag = 'good';
    // step check against the previous sample (per minute)
    for (let i = idx - 1; i >= 0; i--) {
      if (!isNum(history[i][k])) continue;
      const dtMin = (s.ts - history[i].ts) / 60000;
      // the rate uses at least a 30 s interval so sub-second sensor noise cannot masquerade as a step, while a real jump still trips it
      if (spec.step && dtMin <= 5 && Math.abs(v - history[i][k]) / Math.max(dtMin, 0.5) > spec.step) flag = 'suspect';
      break;
    }
    // flat-line: 30 identical consecutive readings for a field that should wiggle
    if (!spec.canFlat) {
      const vals = history.filter((h) => isNum(h[k])).slice(-30).map((h) => h[k]);
      if (vals.length >= 30 && vals.every((x) => x === vals[0])) flag = 'suspect';
    }
    // cross-check against model
    const ref = o.model?.[k];
    if (isNum(ref) && spec.crossTol && Math.abs(v - ref) > spec.crossTol) flag = 'suspect';
    flags[k] = flag;
  }
  return flags;
}
FIELDS.t.crossTol = 8;
FIELDS.p.crossTol = 25; // station vs. model *station* pressure; set only when comparing like with like
FIELDS.rh.crossTol = 45;

/** Robust spike detector: is `value` an outlier w.r.t. the recent window? (|z| > 3.5 on the MAD scale) */
export function isSpike(value, window) {
  const w = window.filter(isNum);
  if (w.length < 8) return false;
  const m = median(w);
  const d = mad(w);
  if (d === 0) return Math.abs(value - m) > 1e-6 && Math.abs(value - m) > Math.max(1, Math.abs(m) * 0.2);
  return Math.abs((0.6745 * (value - m)) / d) > 3.5;
}

/** Bounded in-memory telemetry buffer. */
export class TelemetryBuffer {
  constructor(cap = 5000) { this.cap = cap; this.items = []; }
  push(s) {
    if (!s) return;
    const last = this.items[this.items.length - 1];
    if (last && s.ts < last.ts) { // out-of-order: insert in place
      let i = this.items.length - 1;
      while (i > 0 && this.items[i - 1].ts > s.ts) i--;
      this.items.splice(i, 0, s);
    } else this.items.push(s);
    if (this.items.length > this.cap) this.items.splice(0, this.items.length - this.cap);
  }
  latest() { return this.items[this.items.length - 1] ?? null; }
  since(ts) { return this.items.filter((s) => s.ts >= ts); }
  /** Merge the latest non-null value of every field within `maxAgeMs`. */
  snapshot(nowMs, maxAgeMs = 120000) {
    const out = {};
    for (let i = this.items.length - 1; i >= 0; i--) {
      const s = this.items[i];
      if (nowMs - s.ts > maxAgeMs) break;
      for (const k of Object.keys(s)) if (!(k in out)) out[k] = s[k];
    }
    return Object.keys(out).length ? out : null;
  }
}
