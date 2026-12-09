// Online bias correction: learn how the forecast differs from the rover's own sensors and correct for it.
import { isNum, mean } from './stats.js';

/** Exponential-moving-average bias, kept per hour-of-day bin (diurnal errors are common). b ← b + α (f − o). */
export class BiasEMA {
  constructor({ alpha = 0.1, bins = 24 } = {}) {
    this.alpha = alpha;
    this.bins = bins;
    this.b = new Array(bins).fill(0);
    this.n = new Array(bins).fill(0);
  }
  binOf(hourLocal) { return Math.floor(((hourLocal % 24) + 24) % 24) % this.bins; }
  /** forecast − observed at a given local hour */
  update(hourLocal, forecast, observed) {
    if (!isNum(forecast) || !isNum(observed)) return;
    const k = this.binOf(hourLocal);
    const err = forecast - observed;
    // first sample initialises the bin; afterwards EMA (a larger α while the bin is young speeds learning)
    const a = this.n[k] === 0 ? 1 : Math.max(this.alpha, 1 / (this.n[k] + 1));
    this.b[k] += a * (err - this.b[k]);
    this.n[k]++;
  }
  bias(hourLocal) { return this.b[this.binOf(hourLocal)]; }
  /** Corrected forecast. Bins with fewer than `minN` samples are not applied. */
  correct(hourLocal, forecast, minN = 3) {
    const k = this.binOf(hourLocal);
    return isNum(forecast) && this.n[k] >= minN ? forecast - this.b[k] : forecast;
  }
  meanBias() { const used = this.b.filter((_, i) => this.n[i] > 0); return used.length ? mean(used) : 0; }
  samples() { return this.n.reduce((a, b) => a + b, 0); }
  toJSON() { return { alpha: this.alpha, bins: this.bins, b: this.b, n: this.n }; }
  static from(o) {
    const e = new BiasEMA({ alpha: o?.alpha, bins: o?.bins });
    if (o && Array.isArray(o.b) && o.b.length === e.bins && Array.isArray(o.n)) { e.b = o.b.map(Number); e.n = o.n.map(Number); }
    return e;
  }
}

/**
 * Recursive least squares with forgetting factor λ: learns obs ≈ wᵀφ, φ = [1, forecast, sin, cos, ...extra].
 * P is initialised as I/δ (ridge). Weights start at "trust the forecast" (w = [0, 1, 0, ...]).
 */
export class RLS {
  constructor(dim, { lambda = 0.99, delta = 1 } = {}) {
    this.dim = dim;
    this.lambda = lambda;
    this.w = new Array(dim).fill(0);
    this.w[1] = 1;
    this.P = Array.from({ length: dim }, (_, i) => Array.from({ length: dim }, (_, j) => (i === j ? 1 / delta : 0)));
    this.n = 0;
  }
  predict(phi) { let s = 0; for (let i = 0; i < this.dim; i++) s += this.w[i] * phi[i]; return s; }
  update(phi, y) {
    if (!phi.every(isNum) || !isNum(y)) return null;
    const { dim, lambda, P } = this;
    const Pphi = new Array(dim).fill(0);
    for (let i = 0; i < dim; i++) for (let j = 0; j < dim; j++) Pphi[i] += P[i][j] * phi[j];
    let denom = lambda;
    for (let i = 0; i < dim; i++) denom += phi[i] * Pphi[i];
    const K = Pphi.map((v) => v / denom);
    const err = y - this.predict(phi);
    for (let i = 0; i < dim; i++) this.w[i] += K[i] * err;
    // P ← (P − K φᵀ P) / λ
    const phiP = new Array(dim).fill(0);
    for (let j = 0; j < dim; j++) for (let i = 0; i < dim; i++) phiP[j] += phi[i] * P[i][j];
    for (let i = 0; i < dim; i++) for (let j = 0; j < dim; j++) P[i][j] = (P[i][j] - K[i] * phiP[j]) / lambda;
    this.n++;
    return err;
  }
  toJSON() { return { dim: this.dim, lambda: this.lambda, w: this.w, P: this.P, n: this.n }; }
  static from(o) {
    const r = new RLS(o?.dim ?? 4, { lambda: o?.lambda });
    if (o && Array.isArray(o.w) && o.w.length === r.dim && Array.isArray(o.P) && o.P.length === r.dim) { r.w = o.w.map(Number); r.P = o.P.map((row) => row.map(Number)); r.n = o.n ?? 0; }
    return r;
  }
}
export const rlsFeatures = (forecast, hourLocal) => [1, forecast, Math.sin((2 * Math.PI * hourLocal) / 24), Math.cos((2 * Math.PI * hourLocal) / 24)];

/** Rolling forecast-vs-observation verification: bias, MAE, RMSE over the last `cap` pairs. */
export class Verifier {
  constructor(cap = 500) { this.cap = cap; this.pairs = []; }
  add(t, f, o) {
    if (!isNum(f) || !isNum(o)) return;
    this.pairs.push({ t, f, o });
    if (this.pairs.length > this.cap) this.pairs.shift();
  }
  stats() {
    const n = this.pairs.length;
    if (!n) return { n: 0, bias: NaN, mae: NaN, rmse: NaN };
    let b = 0, a = 0, s = 0;
    for (const p of this.pairs) { const e = p.f - p.o; b += e; a += Math.abs(e); s += e * e; }
    return { n, bias: b / n, mae: a / n, rmse: Math.sqrt(s / n) };
  }
  toJSON() { return { cap: this.cap, pairs: this.pairs }; }
  static from(o) { const v = new Verifier(o?.cap); if (Array.isArray(o?.pairs)) v.pairs = o.pairs.filter((p) => isNum(p?.f) && isNum(p?.o) && isNum(p?.t)).slice(-v.cap); return v; }
}
