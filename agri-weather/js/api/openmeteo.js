// Open-Meteo clients (open-source weather API, CC BY 4.0 data). All requests use unix timestamps and m/s.
// Models served include ECMWF IFS & AIFS (AI), NOAA GFS, DWD ICON, GEM, UKMO, Météo-France, JMA, CMA.
import { fetchJSON } from './http.js';
import { cached } from './cache.js';
import { HOURLY_VARS, CURRENT_VARS, normalizeForecast, normalizeModels, normalizeEnsemble } from '../core/series.js';

const FC = 'https://api.open-meteo.com/v1/forecast';
const ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';
const ENS = 'https://ensemble-api.open-meteo.com/v1/ensemble';
const AIR = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const GEO = 'https://geocoding-api.open-meteo.com/v1/search';

export const MODEL_LIST = [
  { id: 'ecmwf_ifs025', label: 'ECMWF IFS', kind: 'physics' },
  { id: 'ecmwf_aifs025_single', label: 'ECMWF AIFS', kind: 'AI' },
  { id: 'gfs_seamless', label: 'NOAA GFS', kind: 'physics' },
  { id: 'icon_seamless', label: 'DWD ICON', kind: 'physics' },
  { id: 'gem_seamless', label: 'GEM (Canada)', kind: 'physics' },
  { id: 'ukmo_seamless', label: 'UK Met Office', kind: 'physics' },
  { id: 'meteofrance_seamless', label: 'Météo-France', kind: 'physics' },
  { id: 'jma_seamless', label: 'JMA', kind: 'physics' },
  { id: 'cma_grapes_global', label: 'CMA GRAPES', kind: 'physics' },
  { id: 'gfs_graphcast025', label: 'GraphCast (AI)', kind: 'AI' },
];
export const ENSEMBLE_MODELS = ['ecmwf_ifs025', 'gfs025'];

const r4 = (x) => Number(x).toFixed(4);
const common = 'timeformat=unixtime&timezone=auto&wind_speed_unit=ms';

export function forecastURL(lat, lon, panel = { tiltDeg: 20, azDeg: 0 }) {
  const q = [
    `latitude=${r4(lat)}`, `longitude=${r4(lon)}`,
    `hourly=${HOURLY_VARS.join(',')}`,
    `current=${CURRENT_VARS.join(',')}`,
    'minutely_15=precipitation,temperature_2m',
    'daily=sunrise,sunset,uv_index_max,precipitation_sum,et0_fao_evapotranspiration,temperature_2m_max,temperature_2m_min',
    'past_days=2', 'forecast_days=7', 'forecast_minutely_15=96', 'past_minutely_15=8',
    `tilt=${panel.tiltDeg}`, `azimuth=${panel.azDeg}`, common,
  ];
  return `${FC}?${q.join('&')}`;
}
export function modelsURL(lat, lon, models) {
  return `${FC}?latitude=${r4(lat)}&longitude=${r4(lon)}&hourly=temperature_2m,precipitation,wind_speed_10m,wind_gusts_10m,cloud_cover&models=${models.join(',')}&past_days=1&forecast_days=7&${common}`;
}
export function ensembleURL(lat, lon, model) {
  return `${ENS}?latitude=${r4(lat)}&longitude=${r4(lon)}&hourly=temperature_2m,precipitation,wind_gusts_10m,wind_speed_10m&models=${model}&forecast_days=7&${common}`;
}
export function dailyURL(lat, lon, pastDays = 92, forecastDays = 16) {
  return `${FC}?latitude=${r4(lat)}&longitude=${r4(lon)}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,et0_fao_evapotranspiration&past_days=${pastDays}&forecast_days=${forecastDays}&${common}`;
}
export function archiveURL(lat, lon, startISO, endISO) {
  return `${ARCHIVE}?latitude=${r4(lat)}&longitude=${r4(lon)}&start_date=${startISO}&end_date=${endISO}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,et0_fao_evapotranspiration&${common}`;
}
export function airURL(lat, lon) {
  return `${AIR}?latitude=${r4(lat)}&longitude=${r4(lon)}&current=pm2_5,pm10,dust,us_aqi&${common}`;
}
export function geocodeURL(q, count = 6) {
  return `${GEO}?name=${encodeURIComponent(q)}&count=${count}&language=en&format=json`;
}

const key = (name, lat, lon, extra = '') => `${name}:${Number(lat).toFixed(3)},${Number(lon).toFixed(3)}${extra ? `:${extra}` : ''}`;
export const TTL = { forecast: 10 * 60e3, models: 60 * 60e3, ensemble: 60 * 60e3, daily: 3 * 3600e3, archive: 24 * 3600e3, air: 60 * 60e3 };

export async function getForecast(lat, lon, panel, o = {}) {
  const r = await cached(key('fc', lat, lon, `${panel.tiltDeg}/${panel.azDeg}`), TTL.forecast, () => fetchJSON(forecastURL(lat, lon, panel), o.http), o);
  return { ...r, data: normalizeForecast(r.value, { fetchedAt: r.fetchedAt }) };
}

/** Multi-model comparison. Requests in two batches so one flaky model cannot sink the others. */
export async function getModels(lat, lon, models = MODEL_LIST.map((m) => m.id), o = {}) {
  const ids = models.slice();
  const half = Math.ceil(ids.length / 2);
  const batches = [ids.slice(0, half), ids.slice(half)].filter((b) => b.length > 1 || b.length === 1);
  const merged = { models: {}, skipped: [], t: null, errors: [] };
  let fetchedAt = Date.now();
  let stale = false;
  let sourceCache = true;
  await Promise.all(batches.map(async (b) => {
    try {
      // a single-model batch is padded with the best-match request so the key suffix is always present
      const list = b.length === 1 ? [...b, 'best_match'] : b;
      const r = await cached(key('md', lat, lon, list.join('+')), TTL.models, () => fetchJSON(modelsURL(lat, lon, list), o.http), o);
      const n = normalizeModels(r.value, list);
      for (const [id, s] of Object.entries(n.models)) if (b.includes(id)) merged.models[id] = s;
      merged.skipped.push(...n.skipped.filter((id) => b.includes(id)));
      merged.t = merged.t ?? n.t;
      fetchedAt = Math.min(fetchedAt, r.fetchedAt);
      stale = stale || r.stale;
      sourceCache = sourceCache && r.source === 'cache';
    } catch (e) {
      merged.errors.push(`${b.join(',')}: ${e.message}`);
    }
  }));
  if (!Object.keys(merged.models).length) throw new Error(merged.errors[0] || 'No model data');
  return { data: merged, fetchedAt, stale, source: sourceCache ? 'cache' : 'live' };
}

export async function getEnsemble(lat, lon, models = ENSEMBLE_MODELS, o = {}) {
  const out = { t: null, byModel: {}, errors: [] };
  let fetchedAt = Date.now();
  let stale = false;
  await Promise.all(models.map(async (m) => {
    try {
      const r = await cached(key('en', lat, lon, m), TTL.ensemble, () => fetchJSON(ensembleURL(lat, lon, m), o.http), o);
      const n = normalizeEnsemble(r.value);
      if (Object.keys(n.members).length) { out.byModel[m] = n; out.t = out.t ?? n.t; }
      fetchedAt = Math.min(fetchedAt, r.fetchedAt);
      stale = stale || r.stale;
    } catch (e) { out.errors.push(`${m}: ${e.message}`); }
  }));
  if (!Object.keys(out.byModel).length) throw new Error(out.errors[0] || 'No ensemble data');
  return { data: out, fetchedAt, stale };
}

export async function getDaily(lat, lon, o = {}) {
  const r = await cached(key('dy', lat, lon), TTL.daily, () => fetchJSON(dailyURL(lat, lon), o.http), o);
  return { ...r, data: normalizeDaily(r.value) };
}
export async function getArchive(lat, lon, startISO, endISO, o = {}) {
  const r = await cached(key('ar', lat, lon, `${startISO}_${endISO}`), TTL.archive, () => fetchJSON(archiveURL(lat, lon, startISO, endISO), o.http), { ...o, staleMaxMs: 365 * 86400e3 });
  return { ...r, data: normalizeDaily(r.value) };
}
export async function getAir(lat, lon, o = {}) {
  const r = await cached(key('aq', lat, lon), TTL.air, () => fetchJSON(airURL(lat, lon), o.http), o);
  const c = r.value.current || {};
  return { ...r, data: { t: c.time, pm25: c.pm2_5 ?? null, pm10: c.pm10 ?? null, dust: c.dust ?? null, aqi: c.us_aqi ?? null } };
}
export async function geocode(q, o = {}) {
  const j = await fetchJSON(geocodeURL(q), o.http);
  return (j.results || []).map((r) => ({ name: [r.name, r.admin1, r.country].filter(Boolean).join(', '), lat: r.latitude, lon: r.longitude, elevation: r.elevation }));
}

export function normalizeDaily(raw) {
  if (!raw || raw.error || !raw.daily) throw new Error('Bad daily payload');
  const d = raw.daily;
  const v = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  return {
    utcOffset: raw.utc_offset_seconds ?? 0,
    days: d.time.map((t, i) => ({ t, tmax: v(d.temperature_2m_max?.[i]), tmin: v(d.temperature_2m_min?.[i]), precip: v(d.precipitation_sum?.[i]), et0: v(d.et0_fao_evapotranspiration?.[i]) })),
  };
}
