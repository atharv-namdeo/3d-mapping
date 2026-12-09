// Small numeric helpers. All functions ignore non-finite entries unless stated.
export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const finite = (arr) => arr.filter(isNum);

export function sum(a) {
  let s = 0;
  for (const v of a) if (isNum(v)) s += v;
  return s;
}
export function mean(a) {
  const x = finite(a);
  return x.length ? sum(x) / x.length : NaN;
}
export function min(a) {
  const x = finite(a);
  return x.length ? Math.min(...x) : NaN;
}
export function max(a) {
  const x = finite(a);
  return x.length ? Math.max(...x) : NaN;
}
export function median(a) {
  const x = finite(a).sort((p, q) => p - q);
  if (!x.length) return NaN;
  const m = x.length >> 1;
  return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2;
}
/** Sample standard deviation (n-1). Returns 0 for a single value, NaN for none. */
export function std(a) {
  const x = finite(a);
  if (!x.length) return NaN;
  if (x.length === 1) return 0;
  const m = mean(x);
  let s = 0;
  for (const v of x) s += (v - m) * (v - m);
  return Math.sqrt(s / (x.length - 1));
}
/** Linear-interpolated empirical quantile of an ascending-sorted array (type 7, as numpy). */
export function quantileSorted(sorted, q) {
  const n = sorted.length;
  if (!n) return NaN;
  if (n === 1) return sorted[0];
  const pos = clamp(q, 0, 1) * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
export function quantiles(arr, qs) {
  const x = finite(arr).sort((p, q) => p - q);
  return qs.map((q) => quantileSorted(x, q));
}
/** Median absolute deviation (unscaled). */
export function mad(a) {
  const x = finite(a);
  if (!x.length) return NaN;
  const m = median(x);
  return median(x.map((v) => Math.abs(v - m)));
}
/** Robust z-score: 0.6745 (x - median) / MAD. Returns 0 when MAD is 0 and x equals the median. */
export function robustZ(x, a) {
  const m = median(a);
  const d = mad(a);
  if (!isNum(m) || !isNum(d)) return 0;
  if (d === 0) return x === m ? 0 : Math.sign(x - m) * Infinity;
  return (0.6745 * (x - m)) / d;
}
/**
 * Probability that a member exceeds a threshold, from an ensemble.
 * Uses (k + 0.5) / (N + 1) so a finite ensemble never claims exactly 0 or 1.
 */
export function exceedProb(values, thr, op = '>') {
  const x = finite(values);
  if (!x.length) return NaN;
  let k = 0;
  for (const v of x) if (op === '>' ? v > thr : op === '>=' ? v >= thr : op === '<' ? v < thr : v <= thr) k++;
  return (k + 0.5) / (x.length + 1);
}
/** Contiguous runs of truthy predicate. Returns [{start, end}] with end exclusive. */
export function runs(flags) {
  const out = [];
  let s = -1;
  for (let i = 0; i < flags.length; i++) {
    if (flags[i] && s < 0) s = i;
    if (!flags[i] && s >= 0) {
      out.push({ start: s, end: i });
      s = -1;
    }
  }
  if (s >= 0) out.push({ start: s, end: flags.length });
  return out;
}
export const round = (x, d = 0) => {
  if (!isNum(x)) return x;
  const f = 10 ** d;
  return Math.round((x + Number.EPSILON) * f) / f;
};
export const pad2 = (n) => String(n).padStart(2, '0');
