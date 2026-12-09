// Alert lifecycle: dwell (debounce), clear-hold, cool-down, acknowledgement and escalation. Pure; time is injected.
//
// - info/warn alerts must be continuously present for `dwellMs` before they fire (stops alarm fatigue).
// - critical alerts fire immediately: for safety they are never delayed.
// - an active alert stays active until its condition has been absent for `clearMs`.
// - after it clears, the same key cannot re-fire for `cooldownMs`.
// - a critical alert that is not acknowledged within `escalateMs` fires once more with escalated = true.
export const SEVERITY = { info: 0, warn: 1, critical: 2 };

export class AlertManager {
  constructor(o = {}) {
    this.dwellMs = o.dwellMs ?? 60000;
    this.clearMs = o.clearMs ?? 60000;
    this.cooldownMs = o.cooldownMs ?? 600000;
    this.escalateMs = o.escalateMs ?? 300000;
    /** key -> {cond, firstSeen|null, lastSeen, active, firedAt, clearedAt|null, acked, escalated} */
    this.state = new Map();
  }

  /**
   * @param {number} now ms
   * @param {Array<{key:string,severity:'info'|'warn'|'critical',title:string,detail?:string}>} conditions currently true
   * @returns {{active:Array, fired:Array}} fired = alerts that should notify the operator on this call
   */
  update(now, conditions) {
    const fired = [];
    const present = new Set();
    for (const c of conditions) {
      present.add(c.key);
      let s = this.state.get(c.key);
      if (!s) {
        s = { cond: c, firstSeen: now, lastSeen: now, active: false, firedAt: null, clearedAt: null, acked: false, escalated: false };
        this.state.set(c.key, s);
      }
      if (s.firstSeen === null) s.firstSeen = now; // reappeared after a clear → fresh dwell
      s.cond = c;
      s.lastSeen = now;
      if (!s.active) {
        const dwell = c.severity === 'critical' ? 0 : this.dwellMs;
        const cooling = s.clearedAt !== null && now - s.clearedAt < this.cooldownMs;
        if (!cooling && now - s.firstSeen >= dwell) {
          s.active = true;
          s.firedAt = now;
          s.acked = false;
          s.escalated = false;
          s.clearedAt = null;
          fired.push({ ...c, firedAt: now, escalated: false });
        }
      } else if (c.severity === 'critical' && !s.acked && !s.escalated && now - s.firedAt >= this.escalateMs) {
        s.escalated = true;
        fired.push({ ...c, firedAt: now, escalated: true });
      }
    }
    for (const [key, s] of [...this.state]) {
      if (present.has(key)) continue;
      if (s.active) {
        if (now - s.lastSeen >= this.clearMs) {
          s.active = false;
          s.clearedAt = now;
          s.firstSeen = null;
        }
      } else if (s.clearedAt === null) {
        this.state.delete(key); // never fired and the condition vanished
      } else {
        s.firstSeen = null; // flickered back and away during cool-down
        if (now - s.clearedAt >= this.cooldownMs) this.state.delete(key);
      }
    }
    return { active: this.active(), fired };
  }

  active() {
    const out = [];
    for (const [key, s] of this.state) {
      if (s.active) out.push({ key, ...s.cond, firedAt: s.firedAt, acked: s.acked, escalated: s.escalated });
    }
    return out.sort((a, b) => SEVERITY[b.severity] - SEVERITY[a.severity] || a.firedAt - b.firedAt);
  }
  ack(key) {
    const s = this.state.get(key);
    if (s) s.acked = true;
  }
  ackAll() {
    for (const s of this.state.values()) s.acked = true;
  }
}
