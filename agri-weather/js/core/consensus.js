// Multi-model consensus (median across NWP / AI models), spread, and a confidence grade.
import { isNum, finite, median, mean, std, min, max } from './stats.js';

const VARS = ['t2', 'precip', 'w10', 'gust', 'cloud'];

/**
 * @param models { id: { t: [...], t2: [...], precip: [...], ... } } from normalizeModels()
 * @param weights optional { id: weight } (e.g. 1/MAE from verification). Weighted mean is reported next to the median.
 */
export function consensus(models, weights = {}) {
  const ids = Object.keys(models);
  if (!ids.length) return null;
  const t = models[ids[0]].t;
  const out = { ids, t, n: ids.length, vars: {} };
  for (const v of VARS) {
    const arr = { med: [], mean: [], wmean: [], lo: [], hi: [], sd: [], n: [] };
    for (let i = 0; i < t.length; i++) {
      const vals = [];
      const w = [];
      for (const id of ids) {
        const x = models[id][v]?.[i];
        if (isNum(x)) { vals.push(x); w.push(weights[id] ?? 1); }
      }
      arr.n.push(vals.length);
      if (!vals.length) { for (const k of ['med', 'mean', 'wmean', 'lo', 'hi', 'sd']) arr[k].push(null); continue; }
      const ws = w.reduce((a, b) => a + b, 0);
      arr.med.push(median(vals));
      arr.mean.push(mean(vals));
      arr.wmean.push(vals.reduce((a, x, k) => a + x * w[k], 0) / ws);
      arr.lo.push(min(vals));
      arr.hi.push(max(vals));
      arr.sd.push(std(vals));
    }
    out.vars[v] = arr;
  }
  return out;
}

const RANK = { high: 0, med: 1, low: 2 };
const worst = (a, b) => (RANK[a] >= RANK[b] ? a : b);

/** Confidence for one hour index from inter-model agreement. Needs ≥ 3 models. */
export function hourConfidence(models, c, i) {
  if (c.n < 3) return 'n/a';
  let g = 'high';
  const sdW = c.vars.w10.sd[i];
  const sdT = c.vars.t2.sd[i];
  if (isNum(sdW)) g = worst(g, sdW > 3 ? 'low' : sdW > 1.5 ? 'med' : 'high');
  if (isNum(sdT)) g = worst(g, sdT > 2.5 ? 'low' : sdT > 1.2 ? 'med' : 'high');
  // precipitation: fraction of models showing rain ≥ 0.2 mm; a split verdict means low confidence
  const rain = c.ids.map((id) => models[id].precip?.[i]).filter(isNum);
  if (rain.length >= 3) {
    const f = rain.filter((x) => x >= 0.2).length / rain.length;
    g = worst(g, f > 0.3 && f < 0.7 ? 'low' : f > 0.15 && f < 0.85 ? 'med' : 'high');
  }
  return g;
}

/** Overall confidence for hours [i0, i0 + horizon): share of low / medium hours decides. */
export function overallConfidence(models, c, i0, horizon = 24) {
  if (!c || c.n < 3) return { grade: 'n/a', lowShare: 0, hours: [] };
  const hours = [];
  for (let i = i0; i < Math.min(c.t.length, i0 + horizon); i++) hours.push(hourConfidence(models, c, i));
  if (!hours.length) return { grade: 'n/a', lowShare: 0, hours };
  const low = hours.filter((h) => h === 'low').length / hours.length;
  const med = hours.filter((h) => h === 'med').length / hours.length;
  const grade = low > 0.25 ? 'low' : low + med > 0.5 ? 'med' : 'high';
  return { grade, lowShare: low, hours };
}

/** How far each model sits from the consensus over a window (mean absolute deviation) — highlights outliers. */
export function modelDeviation(models, c, i0, horizon = 48) {
  const rows = [];
  for (const id of c.ids) {
    const dev = {};
    for (const v of ['t2', 'w10', 'precip']) {
      const d = [];
      for (let i = i0; i < Math.min(c.t.length, i0 + horizon); i++) {
        const x = models[id][v]?.[i];
        const m = c.vars[v].med[i];
        if (isNum(x) && isNum(m)) d.push(Math.abs(x - m));
      }
      dev[v] = finite(d).length ? mean(d) : null;
    }
    rows.push({ id, ...dev });
  }
  return rows;
}
