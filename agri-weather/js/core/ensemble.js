// Ensemble statistics: exceedance probabilities and percentile fans from many model members.
import { exceedProb, quantiles, isNum } from './stats.js';

/**
 * @param byModel { modelId: { t:[unix s], members: { varKey: number[][] } } } from normalizeEnsemble()
 * @returns an object with prob(varKey, thr, t), fan(varKey), nMembers, horizon
 * Hourly precipitation is a sum over the PRECEDING hour, so the value for the hour starting at t is read from t + 1 h.
 */
export function makeEnsemble(byModel) {
  const ids = Object.keys(byModel);
  if (!ids.length) return null;
  const t = byModel[ids[0]].t;
  const index = new Map(t.map((x, i) => [x, i]));
  const pool = {}; // varKey -> number[][] (members from all models)
  for (const id of ids) {
    for (const [k, arrs] of Object.entries(byModel[id].members)) {
      // members of other models share the same time axis (same request window); skip any that do not
      if (byModel[id].t.length !== t.length) continue;
      (pool[k] ??= []).push(...arrs);
    }
  }
  const shift = (varKey) => (varKey === 'precip' ? 3600 : 0);
  const at = (varKey, tt) => index.get(tt + shift(varKey));
  const cache = new Map();
  return {
    t,
    models: ids,
    nMembers: (varKey) => (pool[varKey] ? pool[varKey].length : 0),
    horizon: t[t.length - 1],
    has: (varKey) => !!pool[varKey],
    /** P(value > thr) for the hour starting at tt. NaN when outside the ensemble horizon. */
    prob(varKey, thr, tt, op = '>') {
      const i = at(varKey, tt);
      if (i === undefined || !pool[varKey]) return NaN;
      const ck = `${varKey}|${thr}|${i}|${op}`;
      if (cache.has(ck)) return cache.get(ck);
      const p = exceedProb(pool[varKey].map((m) => m[i]).filter(isNum), thr, op);
      cache.set(ck, p);
      return p;
    },
    /** Percentile fan over all members: arrays aligned with `t`. */
    fan(varKey, qs = [0.1, 0.5, 0.9]) {
      if (!pool[varKey]) return null;
      const out = qs.map(() => []);
      for (let i = 0; i < t.length; i++) {
        const q = quantiles(pool[varKey].map((m) => m[i]), qs);
        q.forEach((v, k) => out[k].push(Number.isFinite(v) ? v : null));
      }
      return { t, qs, series: out };
    },
  };
}
