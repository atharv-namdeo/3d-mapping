// Normalise Open-Meteo responses (requested with timeformat=unixtime, wind in m/s) into compact row objects.
// All timestamps are unix seconds (UTC). `utcOffset` converts to the field's local civil day.
import { isNum } from './stats.js';

export const HOURLY_MAP = {
  temperature_2m: 't2',
  relative_humidity_2m: 'rh',
  dew_point_2m: 'td',
  apparent_temperature: 'tapp',
  precipitation_probability: 'pop',
  precipitation: 'precip',
  weather_code: 'wcode',
  pressure_msl: 'pmsl',
  surface_pressure: 'psfc',
  cloud_cover: 'cloud',
  visibility: 'vis',
  et0_fao_evapotranspiration: 'et0',
  vapour_pressure_deficit: 'vpd',
  wind_speed_10m: 'w10',
  wind_speed_80m: 'w80',
  wind_direction_10m: 'wdir',
  wind_gusts_10m: 'gust',
  temperature_80m: 't80',
  soil_temperature_0cm: 'ts0',
  soil_temperature_6cm: 'ts6',
  soil_moisture_0_to_1cm: 'sm1',
  soil_moisture_1_to_3cm: 'sm3',
  soil_moisture_3_to_9cm: 'sm9',
  uv_index: 'uv',
  shortwave_radiation: 'ghi',
  direct_normal_irradiance: 'dni',
  diffuse_radiation: 'dhi',
  is_day: 'isday',
  cape: 'cape',
  lifted_index: 'li',
  freezing_level_height: 'frz',
  boundary_layer_height: 'blh',
  global_tilted_irradiance: 'gti',
  sunshine_duration: 'sunS',
};
export const HOURLY_VARS = Object.keys(HOURLY_MAP);

const CURRENT_MAP = {
  temperature_2m: 't2',
  relative_humidity_2m: 'rh',
  wind_speed_10m: 'w10',
  wind_direction_10m: 'wdir',
  wind_gusts_10m: 'gust',
  pressure_msl: 'pmsl',
  precipitation: 'precip',
  weather_code: 'wcode',
  is_day: 'isday',
  cloud_cover: 'cloud',
};
export const CURRENT_VARS = Object.keys(CURRENT_MAP);

const val = (v) => (isNum(v) ? v : null);

/** @returns {{meta, rows, m15, daily, current}} */
export function normalizeForecast(raw, { fetchedAt = Date.now() } = {}) {
  if (!raw || raw.error || !raw.hourly || !Array.isArray(raw.hourly.time)) {
    throw new Error(`Bad forecast payload${raw && raw.reason ? `: ${raw.reason}` : ''}`);
  }
  const h = raw.hourly;
  const keys = Object.keys(HOURLY_MAP).filter((k) => Array.isArray(h[k]));
  const rows = h.time.map((t, i) => {
    const r = { t };
    for (const k of keys) r[HOURLY_MAP[k]] = val(h[k][i]);
    return r;
  });
  let m15 = [];
  if (raw.minutely_15 && Array.isArray(raw.minutely_15.time)) {
    const m = raw.minutely_15;
    m15 = m.time.map((t, i) => ({ t, precip: val(m.precipitation?.[i]), t2: val(m.temperature_2m?.[i]) }));
  }
  let daily = [];
  if (raw.daily && Array.isArray(raw.daily.time)) {
    const d = raw.daily;
    daily = d.time.map((t, i) => ({
      t,
      sunrise: val(d.sunrise?.[i]),
      sunset: val(d.sunset?.[i]),
      uvmax: val(d.uv_index_max?.[i]),
      precip: val(d.precipitation_sum?.[i]),
      et0: val(d.et0_fao_evapotranspiration?.[i]),
      tmax: val(d.temperature_2m_max?.[i]),
      tmin: val(d.temperature_2m_min?.[i]),
    }));
  }
  let current = null;
  if (raw.current && isNum(raw.current.time)) {
    current = { t: raw.current.time, interval: raw.current.interval ?? 900 };
    for (const k of Object.keys(CURRENT_MAP)) if (k in raw.current) current[CURRENT_MAP[k]] = val(raw.current[k]);
  }
  return {
    meta: {
      lat: raw.latitude,
      lon: raw.longitude,
      elevation: raw.elevation,
      timezone: raw.timezone,
      utcOffset: raw.utc_offset_seconds ?? 0,
      fetchedAt,
    },
    rows,
    m15,
    daily,
    current,
  };
}

/**
 * Multi-model payload (several `models=`). Keys look like temperature_2m_icon_seamless.
 * Models whose arrays are entirely null are reported in `skipped` and left out.
 */
export function normalizeModels(raw, models, vars = { temperature_2m: 't2', precipitation: 'precip', wind_speed_10m: 'w10', wind_gusts_10m: 'gust', cloud_cover: 'cloud' }) {
  if (!raw || raw.error || !raw.hourly) throw new Error('Bad multi-model payload');
  const out = {};
  const skipped = [];
  for (const m of models) {
    const series = {};
    let any = false;
    for (const [apiName, short] of Object.entries(vars)) {
      const arr = raw.hourly[`${apiName}_${m}`] ?? (models.length === 1 ? raw.hourly[apiName] : undefined);
      if (Array.isArray(arr)) {
        series[short] = arr.map(val);
        if (series[short].some((v) => v !== null)) any = true;
      }
    }
    if (any) out[m] = { t: raw.hourly.time, ...series };
    else skipped.push(m);
  }
  return { models: out, skipped, t: raw.hourly.time };
}

/** Ensemble payload for one model: control + members. Returns { t, members: { var: number[][] } }. */
export function normalizeEnsemble(raw, vars = { temperature_2m: 't2', precipitation: 'precip', wind_gusts_10m: 'gust', wind_speed_10m: 'w10' }) {
  if (!raw || raw.error || !raw.hourly) throw new Error('Bad ensemble payload');
  const h = raw.hourly;
  const members = {};
  for (const [apiName, short] of Object.entries(vars)) {
    const re = new RegExp(`^${apiName}(_member\\d+)?$`);
    const keys = Object.keys(h).filter((k) => re.test(k));
    const arrs = keys.map((k) => h[k].map(val)).filter((a) => a.some((v) => v !== null));
    if (arrs.length) members[short] = arrs;
  }
  return { t: h.time, members };
}

export const dayKey = (t, utcOffset) => Math.floor((t + utcOffset) / 86400);

/** Index of the row whose hour contains time tSec, or -1 if outside the series. */
export function indexAt(rows, tSec) {
  if (!rows.length) return -1;
  const step = rows.length > 1 ? rows[1].t - rows[0].t : 3600;
  const i = Math.floor((tSec - rows[0].t) / step);
  return i >= 0 && i < rows.length ? i : -1;
}
