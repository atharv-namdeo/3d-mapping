// Regional weather field for the map: one Open-Meteo request for a grid of points (real model data, not an illustration),
// plus a single-point probe for "what is the weather where I clicked". Pure helpers are exported for unit tests.
import { fetchJSON } from './http.js';
import { cached } from './cache.js';

const FC = 'https://api.open-meteo.com/v1/forecast';
export const GRID_VARS = ['temperature_2m', 'relative_humidity_2m', 'precipitation', 'cloud_cover', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m'];
export const MAX_POINTS = 20; // each point counts as one call against the free Open-Meteo quota
const wrapLon = (x) => ((((x + 180) % 360) + 360) % 360) - 180;
const clampLat = (x) => Math.max(-85, Math.min(85, x));
const r3 = (x) => Number(x).toFixed(3);
const val = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Cell-centre grid over a bounding box {south, west, north, east}. Never more than MAX_POINTS. */
export function gridPoints(b, cols, rows) {
  cols = Math.max(1, Math.floor(cols)); rows = Math.max(1, Math.floor(rows));
  while (cols * rows > MAX_POINTS) { if (cols >= rows) cols--; else rows--; }
  const east = b.east < b.west ? b.east + 360 : b.east;
  const pts = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      pts.push({ lat: clampLat(b.north - ((r + 0.5) / rows) * (b.north - b.south)), lon: wrapLon(b.west + ((c + 0.5) / cols) * (east - b.west)) });
    }
  }
  return pts;
}

export function gridURL(points) {
  const lat = points.map((p) => r3(p.lat)).join(',');
  const lon = points.map((p) => r3(p.lon)).join(',');
  return `${FC}?latitude=${lat}&longitude=${lon}&hourly=${GRID_VARS.join(',')}&forecast_days=3&past_days=0&timeformat=unixtime&timezone=GMT&wind_speed_unit=ms`;
}

/** Normalise the response (an array for several points, an object for one). */
export function normalizeGrid(raw, points) {
  const list = Array.isArray(raw) ? raw : [raw];
  if (!list.length || list.some((x) => !x || x.error || !x.hourly || !Array.isArray(x.hourly.time))) throw new Error('Bad grid payload');
  const t = list[0].hourly.time;
  const pts = list.map((x, i) => {
    const h = x.hourly;
    const a = (k) => (Array.isArray(h[k]) ? h[k].map(val) : t.map(() => null));
    return { lat: val(x.latitude) ?? points[i]?.lat, lon: val(x.longitude) ?? points[i]?.lon, t2: a('temperature_2m'), rh: a('relative_humidity_2m'), pr: a('precipitation'), cloud: a('cloud_cover'), w: a('wind_speed_10m'), wd: a('wind_direction_10m'), gust: a('wind_gusts_10m') };
  });
  return { t, pts };
}

/** Values for the hour containing tSec. Hourly precipitation is the sum over the PRECEDING hour, so the rate for the hour that
 *  starts at t is read from the next row. Returns null when tSec is outside the grid's time range. */
export function gridAt(grid, tSec) {
  const t = grid.t;
  if (!t.length || tSec < t[0] || tSec >= t[t.length - 1] + 3600) return null;
  let i = 0;
  while (i + 1 < t.length && t[i + 1] <= tSec) i++;
  return { t: t[i], pts: grid.pts.map((p) => ({ lat: p.lat, lon: p.lon, t2: p.t2[i], rh: p.rh[i], pr: i + 1 < t.length ? p.pr[i + 1] : p.pr[i], cloud: p.cloud[i], w: p.w[i], wd: p.wd[i], gust: p.gust[i] })) };
}

const snap = (x, q) => (Math.round(x / q) * q).toFixed(2);
export async function getGrid(bounds, cols, rows, o = {}) {
  const pts = gridPoints(bounds, cols, rows);
  const key = `wx:${snap(bounds.south, 0.1)},${snap(bounds.west, 0.1)},${snap(bounds.north, 0.1)},${snap(bounds.east, 0.1)}:${cols}x${rows}`;
  const r = await cached(key, 30 * 60e3, () => fetchJSON(gridURL(pts), o.http), { ...o, staleMaxMs: 6 * 3600e3 });
  return { ...r, data: normalizeGrid(r.value, pts) };
}

export const probeURL = (lat, lon) => `${FC}?latitude=${r3(lat)}&longitude=${r3(lon)}&current=temperature_2m,relative_humidity_2m,precipitation,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m&timeformat=unixtime&timezone=auto&wind_speed_unit=ms`;
export function normalizeProbe(raw) {
  if (!raw || raw.error || !raw.current) throw new Error('Bad probe payload');
  const c = raw.current;
  return { t: c.time, utcOffset: raw.utc_offset_seconds ?? 0, elevation: val(raw.elevation), t2: val(c.temperature_2m), rh: val(c.relative_humidity_2m), pr: val(c.precipitation), cloud: val(c.cloud_cover), pmsl: val(c.pressure_msl), w: val(c.wind_speed_10m), wd: val(c.wind_direction_10m), gust: val(c.wind_gusts_10m) };
}
export const getProbe = async (lat, lon, o = {}) => normalizeProbe(await fetchJSON(probeURL(lat, lon), o.http));
