import { readFileSync } from 'node:fs';
import { normalizeForecast, normalizeModels, normalizeEnsemble } from '../js/core/series.js';
import { normalizeDaily } from '../js/api/openmeteo.js';
import { sanitize } from '../js/core/config.js';
import { analyze } from '../js/core/analysis.js';

export const RAW = JSON.parse(readFileSync(new URL('../assets/sample/nashik.json', import.meta.url), 'utf8'));
export const MODEL_IDS = ['ecmwf_ifs025', 'ecmwf_aifs025_single', 'gfs_seamless', 'icon_seamless', 'gem_seamless', 'ukmo_seamless', 'meteofrance_seamless', 'jma_seamless', 'cma_grapes_global', 'gfs_graphcast025'];

export function inputs(over = {}, cfgPatch = {}) {
  const cfg = sanitize({ ...cfgPatch });
  const fc = normalizeForecast(RAW.forecast, { fetchedAt: RAW.capturedAt });
  const mm = normalizeModels(RAW.models, MODEL_IDS);
  const ens = { byModel: { ecmwf_ifs025: normalizeEnsemble(RAW.ens_ecmwf), gfs025: normalizeEnsemble(RAW.ens_gfs) } };
  const daily = normalizeDaily(RAW.daily);
  return { cfg, fc, models: mm, ens, daily, nowMs: RAW.capturedAt, ...over };
}
export const run = (over, cfgPatch) => analyze(inputs(over, cfgPatch));
