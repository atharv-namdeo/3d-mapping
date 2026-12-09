// Client for the optional rover edge service (server/edge.mjs): pulls live telemetry and the service's own gate.
// The browser never trusts the edge blindly: samples are re-validated by normalizeTelemetry() and quality-flagged by the engine.
import { normalizeTelemetry } from './core/sensors.js';

const hdr = (cfg) => ({ accept: 'application/json', ...(cfg.edge.token ? { authorization: `Bearer ${cfg.edge.token}` } : {}) });

async function get(cfg, path, timeoutMs = 6000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(`${cfg.edge.url}${path}`, { headers: hdr(cfg), signal: ctl.signal, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally { clearTimeout(t); }
}

export async function pollTelemetry(cfg, sinceMs, nowMs = Date.now()) {
  const j = await get(cfg, `/api/telemetry?since=${Math.max(0, Math.floor(sinceMs))}`);
  const arr = Array.isArray(j) ? j : Array.isArray(j.samples) ? j.samples : [];
  return arr.map((r) => normalizeTelemetry(r, nowMs)).filter(Boolean);
}
export const fetchEdgeGate = (cfg, mission) => get(cfg, `/api/gate?mission=${encodeURIComponent(mission)}`);
export const pingEdge = (cfg) => get(cfg, '/healthz', 3000);
