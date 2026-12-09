// Hourly verdict series, look-ahead verdicts and mission-window search.
import { isNum, mean, clamp } from './stats.js';
import { evalRules, probLevel } from './gates.js';

/**
 * Evaluate every hourly row for a mission.
 * @param {object} o { m: margin factor, ens: {t:[], prob:(varKey,thr,i)=>number|NaN}, checks: ensembleChecks(), tight }
 */
export function hourlyVerdicts(rows, rules, o = {}) {
  const out = new Array(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const ev = evalRules(rules, rows[i], { m: o.m ?? 1, tight: o.tight ?? 0 });
    let level = ev.level;
    const results = ev.results;
    if (o.ens && o.checks) {
      for (const c of o.checks) {
        const p = o.ens.prob(c.varKey, c.thr, rows[i].t);
        if (!isNum(p)) continue;
        const l = probLevel(p);
        results.push({ id: c.id, label: c.label, field: c.varKey, kind: 'prob', type: 'prob', value: p, level: l, fill: clamp(p / 0.3, 0, 1.5), unknown: false, why: 'Share of ensemble members exceeding the limit. ≥ 10 % → caution, ≥ 30 % → no-go.', caution: 0.1, stop: 0.3 });
        if (l > level) level = l;
      }
      results.sort((a, b) => b.level - a.level || b.fill - a.fill);
    }
    let fill = 0;
    for (const r of results) if (!r.unknown && r.fill > fill) fill = r.fill;
    out[i] = { t: rows[i].t, level, fill, results };
  }
  return out;
}

/**
 * Worst case over the mission duration starting at hour index i0 (inclusive of the hour the mission ends in).
 * Aggregates per rule so the reasons list shows each rule's worst moment in the window.
 */
export function lookahead(hourly, i0, durationH) {
  if (i0 < 0 || i0 >= hourly.length) return { level: 2, noData: true, reasons: [], results: [], span: [i0, i0] };
  const end = Math.min(hourly.length - 1, i0 + Math.max(1, Math.ceil(durationH)));
  const best = new Map();
  let level = 0;
  for (let i = i0; i <= end; i++) {
    if (hourly[i].level > level) level = hourly[i].level;
    for (const r of hourly[i].results) {
      const cur = best.get(r.id);
      if (!cur || r.level > cur.level || (r.level === cur.level && r.fill > cur.fill)) best.set(r.id, { ...r, atT: hourly[i].t });
    }
  }
  const results = [...best.values()].sort((a, b) => b.level - a.level || b.fill - a.fill);
  return { level, reasons: results.filter((r) => r.level > 0), results, span: [i0, end], truncated: i0 + Math.ceil(durationH) > hourly.length - 1 };
}

/**
 * Find windows in which the mission can run.
 * A window is a maximal run of hours at or below `maxLevel` that is at least ceil(duration × (1 + margin)) long.
 * Any start between `startT` and `latestStartT` fits the whole mission inside the run.
 * Options: allowedHour(i) → bool to exclude hours (e.g. night), top: max windows returned.
 */
export function findWindows(hourly, i0, durationH, o = {}) {
  const maxLevel = o.maxLevel ?? 0;
  const margin = o.margin ?? 0.2;
  const need = Math.max(1, Math.ceil(durationH * (1 + margin)));
  const ok = hourly.map((h, i) => i >= i0 && h.level <= maxLevel && (!o.allowedHour || o.allowedHour(i)));
  const wins = [];
  let s = -1;
  for (let i = 0; i <= ok.length; i++) {
    if (i < ok.length && ok[i]) { if (s < 0) s = i; continue; }
    if (s >= 0) {
      const len = i - s;
      if (len >= need) {
        const slice = hourly.slice(s, i);
        const q = 100 * (1 - clamp(mean(slice.map((h) => h.fill)), 0, 1));
        const startT = hourly[s].t;
        const endT = hourly[i - 1].t + 3600;
        wins.push({
          startIdx: s, endIdx: i - 1, startT, endT, hours: len,
          latestStartT: endT - Math.ceil(durationH * 3600),
          quality: Math.round(q),
          inProgress: s <= i0 && i0 < i,
          truncated: i >= hourly.length, // runs to the end of the forecast; may continue
        });
      }
      s = -1;
    }
  }
  const top = o.top ?? 6;
  const sorted = wins.slice().sort((a, b) => a.startT - b.startT).slice(0, top);
  let bestIdx = -1;
  let bestQ = -1;
  sorted.forEach((w, k) => { if (w.quality > bestQ) { bestQ = w.quality; bestIdx = k; } });
  sorted.forEach((w, k) => { w.best = k === bestIdx; });
  return sorted;
}
