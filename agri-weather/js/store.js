// Persistence (localStorage) with defensive parsing: corrupt or hostile data never crashes the app.
import { sanitize } from './core/config.js';
import { BiasEMA, RLS, Verifier } from './core/bias.js';

const K = { cfg: 'agrowx.cfg.v1', log: 'agrowx.log.v1', bias: 'agrowx.bias.v1', hyst: 'agrowx.hyst.v1', tel: 'agrowx.tel.v1' };
const safeParse = (s, fb) => { try { const v = JSON.parse(s); return v ?? fb; } catch { return fb; } };
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } };

export const loadConfig = () => sanitize(safeParse(get(K.cfg), {}));
export const saveConfig = (cfg) => set(K.cfg, JSON.stringify(cfg));

export function loadLog() {
  const a = safeParse(get(K.log), []);
  return Array.isArray(a) ? a.filter((e) => e && Number.isFinite(e.t) && typeof e.mission === 'string').slice(-500) : [];
}
export function appendLog(entry) {
  const log = loadLog();
  log.push(entry);
  set(K.log, JSON.stringify(log.slice(-500)));
  return log;
}
export const clearLog = () => set(K.log, '[]');

export function loadBias() {
  const o = safeParse(get(K.bias), {});
  return {
    t: BiasEMA.from(o.t), rh: BiasEMA.from(o.rh), w10: BiasEMA.from(o.w10),
    rls: RLS.from(o.rls), ver: { t: Verifier.from(o.verT), rh: Verifier.from(o.verRh), w10: Verifier.from(o.verW) },
  };
}
export function saveBias(b) {
  set(K.bias, JSON.stringify({ t: b.t, rh: b.rh, w10: b.w10, rls: b.rls, verT: b.ver.t, verRh: b.ver.rh, verW: b.ver.w10 }));
}
export const loadHyst = () => safeParse(get(K.hyst), {});
export const saveHyst = (o) => set(K.hyst, JSON.stringify(o));

/** Persist the last 4 h of telemetry, thinned to ≥ 60 s spacing, so the pressure tendency survives a reload. */
export function saveTelemetry(items, nowMs) {
  const out = [];
  let last = 0;
  for (const s of items) {
    if (nowMs - s.ts > 4 * 3600e3) continue;
    if (s.ts - last >= 60000) { out.push(s); last = s.ts; }
  }
  set(K.tel, JSON.stringify(out.slice(-300)));
}
export function loadTelemetry(nowMs) {
  const a = safeParse(get(K.tel), []);
  return Array.isArray(a) ? a.filter((s) => s && Number.isFinite(s.ts) && nowMs - s.ts <= 4 * 3600e3 && s.ts <= nowMs + 60000) : [];
}
export function wipeAll() { try { for (const k of Object.values(K)) localStorage.removeItem(k); } catch { /* ignore */ } }
