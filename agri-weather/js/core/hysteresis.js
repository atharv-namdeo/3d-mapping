// Verdict hysteresis: escalate immediately, relax only after the improvement has held for `holdMs`
// AND the stricter (thresholds tightened by `margin`) evaluation agrees. Stops GO/CAUTION flicker in gusty air.
export class VerdictHysteresis {
  /** @param {{holdMs?:number}} o */
  constructor(o = {}) {
    this.holdMs = o.holdMs ?? 120000;
    this.level = null;
    this.since = null;
    this.improvingSince = null;
  }
  /**
   * @param {number} now ms timestamp
   * @param {number} raw  level from the normal evaluation (0..2)
   * @param {number} strict level from the evaluation with thresholds tightened ~5 % (>= raw)
   */
  update(now, raw, strict = raw) {
    if (this.level === null) {
      this.level = Math.max(raw, strict);
      this.since = now;
      return this.level;
    }
    if (raw >= this.level) {
      if (raw > this.level) this.since = now;
      this.level = raw;
      this.improvingSince = null;
      return this.level;
    }
    // raw < current: possible relaxation
    const target = Math.max(raw, strict);
    if (target < this.level) {
      if (this.improvingSince === null) this.improvingSince = now;
      if (now - this.improvingSince >= this.holdMs) {
        this.level = target;
        this.since = now;
        this.improvingSince = null;
      }
    } else {
      this.improvingSince = null;
    }
    return this.level;
  }
  toJSON() { return { level: this.level, since: this.since, improvingSince: this.improvingSince }; }
  static from(o, snap) {
    const h = new VerdictHysteresis(o);
    if (snap && Number.isFinite(snap.level)) { h.level = snap.level; h.since = snap.since; h.improvingSince = snap.improvingSince ?? null; }
    return h;
  }
}
