// In-browser telemetry simulator. Clearly labelled SIM everywhere it is used; for demos and UI testing only.
// Values follow the current model "now" row plus deterministic noise, so the same minute always gives the same reading.
import { isNum, clamp } from './core/stats.js';

export const SCENARIOS = {
  normal: 'Normal day',
  storm: 'Approaching storm',
  fault: 'Sensor fault (air temp)',
};

const h = (x) => { const s = Math.sin(x * 12.9898 + 78.233) * 43758.5453; return s - Math.floor(s); };
const noise = (ts, k, amp) => (h(Math.floor(ts / 1000) + k * 977) - 0.5) * 2 * amp;

export class Sim {
  constructor(scenario = 'normal', nowMs = Date.now()) {
    this.scenario = scenario;
    this.tStart = nowMs; // storm: ramp reaches 1.0 at tStart (3 h of history precede it) and continues
    this.soc0 = 82;
  }
  setScenario(s, nowMs) { if (SCENARIOS[s]) { this.scenario = s; this.tStart = nowMs; } }

  /** One telemetry sample for time ts (ms) built on the model row `base`. */
  sample(ts, base, loc = null, nowMs = ts) {
    if (!base) return null;
    const s = { ts, source: 'SIM' };
    const r = this.scenario === 'storm' ? clamp((ts - (this.tStart - 3 * 3600e3)) / (3 * 3600e3), 0, 1.6) : 0;
    const dayFrac = (ts / 3600e3) % 24; // only to wobble the numbers slowly
    const put = (k, v) => { if (isNum(v)) s[k] = v; };
    put('t', isNum(base.t2) ? base.t2 + noise(ts, 1, 0.25) - 5 * r ** 3 : null);
    put('rh', isNum(base.rh) ? clamp(base.rh + noise(ts, 2, 1.2) + 25 * r, 3, 100) : null);
    put('p', isNum(base.psfc) ? base.psfc - 4.5 * r + noise(ts, 3, 0.08) : null);
    put('wind', isNum(base.w10) ? Math.max(0, base.w10 * (0.9 + 0.1 * Math.sin(dayFrac * 5)) + noise(ts, 4, 0.4) + 6 * r ** 2) : null);
    put('gust', isNum(base.gust) ? Math.max(0, base.gust * 0.9 + noise(ts, 5, 0.8) + 4 * r + 14 * r ** 2) : null);
    put('wdir', isNum(base.wdir) ? (base.wdir + noise(ts, 6, 8) + 30 * r + 360) % 360 : null);
    put('rain', r > 1.1 ? 1.5 + 6 * (r - 1.1) : (isNum(base.pr) ? base.pr : 0));
    put('soilM', isNum(base.sm) ? base.sm + noise(ts, 7, 0.002) : null);
    put('soilT', isNum(base.ts6) ? base.ts6 + noise(ts, 8, 0.1) : null);
    put('ghi', isNum(base.ghi) ? Math.max(0, base.ghi * (1 - 0.4 * clamp(r, 0, 1)) + noise(ts, 9, 6)) : null);
    put('soc', clamp(this.soc0 - ((ts - (nowMs - 3 * 3600e3)) / 3600e3) * 2, 5, 100));
    put('battT', isNum(base.t2) ? base.t2 + 6 + noise(ts, 10, 0.3) : null);
    if (this.scenario === 'fault') s.t = 120;
    if (loc) { s.lat = loc.lat; s.lon = loc.lon; }
    return s;
  }

  /** History for the previous `minutes` so the pressure tendency works immediately. */
  backfill(nowMs, base, loc, minutes = 180, stepMin = 2) {
    const out = [];
    for (let m = minutes; m > 0; m -= stepMin) out.push(this.sample(nowMs - m * 60000, base, loc, nowMs));
    return out.filter(Boolean);
  }
}
