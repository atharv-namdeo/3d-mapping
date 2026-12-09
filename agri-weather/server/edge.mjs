#!/usr/bin/env node
// AgroWX edge service: runs next to the rover (or on a field gateway). Zero dependencies, Node >= 20.
//   * pulls Open-Meteo data itself and keeps working from its disk cache when the link drops,
//   * ingests rover telemetry (POST /api/telemetry), quality-checks it and fuses it into the analysis,
//   * publishes the machine-readable go / no-go gate (GET /api/gate) computed by the SAME engine as the web console,
//   * serves the web console as static files.
// Safe defaults: binds to 127.0.0.1; a token is mandatory when bound elsewhere; request bodies are size-limited.
import http from 'node:http';
import { readFile, writeFile, mkdir, appendFile, readdir, rename } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { join, normalize, extname, sep, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual, createHash } from 'node:crypto';
import { analyze, buildGate } from '../js/core/analysis.js';
import { sanitize } from '../js/core/config.js';
import { MISSIONS, LEVELS } from '../js/core/gates.js';
import { VerdictHysteresis } from '../js/core/hysteresis.js';
import { TelemetryBuffer, normalizeTelemetry } from '../js/core/sensors.js';
import { setBackend } from '../js/api/cache.js';
import { getForecast, getModels, getEnsemble, getDaily, getAir } from '../js/api/openmeteo.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = '1.0.0';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const STATIC_OK = /^\/(index\.html|sw\.js|manifest\.webmanifest|css\/|js\/|vendor\/|fonts\/|icons\/|assets\/)/;
const MAX_BODY = 64 * 1024;

/** Disk-backed cache so the edge keeps the last forecast across restarts and link outages. */
export function fileBackend(dir) {
  const f = (k) => join(dir, `${createHash('sha1').update(String(k)).digest('hex')}.json`);
  const keyIndex = join(dir, 'keys.json');
  const mem = new Map();
  return {
    async get(k) { if (mem.has(k)) return mem.get(k); try { const v = JSON.parse(await readFile(f(k), 'utf8')); mem.set(k, v); return v; } catch { return undefined; } },
    async set(k, v) { mem.set(k, v); await mkdir(dir, { recursive: true }); const tmp = `${f(k)}.tmp`; await writeFile(tmp, JSON.stringify(v)); await rename(tmp, f(k)); },
    async del(k) { mem.delete(k); },
    async keys() { return [...mem.keys()]; },
  };
}

const safeEq = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
const isLoopback = (h) => ['127.0.0.1', '::1', 'localhost'].includes(h);

export async function createEdge(o = {}) {
  const host = o.host ?? process.env.HOST ?? '127.0.0.1';
  const port = o.port ?? Number(process.env.PORT ?? 8787);
  const token = o.token ?? process.env.TOKEN ?? '';
  const dataDir = o.dataDir ?? process.env.DATA_DIR ?? join(ROOT, 'data');
  const corsOrigin = o.corsOrigin ?? process.env.CORS_ORIGIN ?? '';
  const log = o.log ?? ((m) => console.log(JSON.stringify({ t: new Date().toISOString(), ...m })));
  if (!token && !isLoopback(host)) throw new Error('A TOKEN is required when HOST is not a loopback address');
  await mkdir(dataDir, { recursive: true });
  setBackend(o.backend ?? fileBackend(join(dataDir, 'cache')));

  // ---- config ----
  const cfgFile = join(dataDir, 'config.json');
  let cfg;
  try { cfg = sanitize(JSON.parse(await readFile(cfgFile, 'utf8'))); } catch { cfg = sanitize({}); }
  if (process.env.LAT && process.env.LON && !existsSync(cfgFile)) cfg = sanitize({ ...cfg, location: { lat: Number(process.env.LAT), lon: Number(process.env.LON), name: process.env.PLACE || 'Field' } });

  // ---- state ----
  const S = { fc: null, models: null, ens: null, daily: null, air: null, errors: [], tel: new TelemetryBuffer(20000), hyst: {}, A: null, analyzedAt: 0, fetchedAt: 0, rate: new Map() };
  const loader = o.loader ?? (async () => {
    const { lat, lon } = cfg.location;
    const f = await getForecast(lat, lon, cfg.panel);
    const [m, e, d, a] = await Promise.allSettled([getModels(lat, lon), getEnsemble(lat, lon), getDaily(lat, lon), getAir(lat, lon)]);
    return { fc: f.data, models: m.value?.data ?? null, ens: e.value?.data ?? null, daily: d.value?.data ?? null, air: a.value?.data ?? null, errors: [m, e, d, a].filter((x) => x.status === 'rejected').map((x) => x.reason?.message) };
  });
  // restore recent telemetry
  const telFile = join(dataDir, 'telemetry.ndjson');
  try {
    const lines = (await readFile(telFile, 'utf8')).split('\n').filter(Boolean).slice(-20000);
    const now = Date.now();
    for (const l of lines) { try { const s = JSON.parse(l); if (s && Number.isFinite(s.ts) && now - s.ts < 24 * 3600e3) S.tel.push(s); } catch { /* skip corrupt line */ } }
  } catch { /* first run */ }

  async function refresh() {
    try {
      const r = await loader();
      Object.assign(S, { fc: r.fc, models: r.models, ens: r.ens, daily: r.daily, air: r.air, errors: r.errors ?? [], fetchedAt: Date.now() });
    } catch (e) {
      S.errors = [`forecast: ${e.message}`];
      log({ level: 'warn', msg: 'forecast refresh failed', err: e.message });
    }
    recompute();
  }

  function recompute(nowMs = Date.now()) {
    if (!S.fc) return null;
    const A = analyze({ cfg, fc: S.fc, models: S.models, ens: S.ens, daily: S.daily, air: S.air, telemetry: S.tel.items.filter((s) => nowMs - s.ts < 4 * 3600e3), sample: !!o.sample, nowMs });
    for (const mi of MISSIONS) {
      const m = A.missions[mi.id];
      const h = (S.hyst[mi.id] ??= new VerdictHysteresis());
      m.rawLevel = m.level;
      m.level = Math.max(m.level, h.update(nowMs, m.level, m.strictLevel));
    }
    S.A = A; S.analyzedAt = nowMs;
    return A;
  }

  const noDataGate = (mission) => ({ schema: 1, mission, verdict: 'NO_GO', level: 2, issued: Math.floor(Date.now() / 1000), validUntil: Math.floor(Date.now() / 1000) + 60, reasons: [{ id: 'no-data', label: 'No forecast available', level: 2, value: null }], nextWindow: null, note: 'Treat the gate as NO_GO when validUntil has passed or the link to this service is lost.' });
  const gateFor = (mission) => {
    if (!S.A || Date.now() - S.analyzedAt > 120000) { const A = recompute(); if (!A) return noDataGate(mission); }
    const g = buildGate(S.A, mission);
    g.telemetryAgeS = S.tel.latest() ? Math.round((Date.now() - S.tel.latest().ts) / 1000) : null;
    return g;
  };

  // ---- http ----
  const send = (res, code, body, headers = {}) => {
    const buf = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    res.writeHead(code, { 'content-type': typeof body === 'string' || Buffer.isBuffer(body) ? 'text/plain; charset=utf-8' : 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...(corsOrigin ? { 'access-control-allow-origin': corsOrigin, 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PUT, OPTIONS', vary: 'origin' } : {}), ...headers });
    res.end(buf);
  };
  const authed = (req) => !token || safeEq((req.headers.authorization ?? '').replace(/^Bearer\s+/i, ''), token);
  const limited = (req) => {
    const ip = req.socket.remoteAddress ?? '?';
    const now = Date.now();
    const b = S.rate.get(ip) ?? { n: 0, t: now };
    if (now - b.t > 60000) { b.n = 0; b.t = now; }
    b.n++; S.rate.set(ip, b);
    if (S.rate.size > 1000) S.rate.clear();
    return b.n > 1200;
  };
  const readBody = (req) => new Promise((resolveB, reject) => {
    let n = 0; let over = false; const chunks = [];
    req.on('data', (c) => { n += c.length; if (over) return; if (n > MAX_BODY) { over = true; chunks.length = 0; reject(Object.assign(new Error('payload too large'), { code: 413 })); } else chunks.push(c); }); // keep draining so the client receives the 413
    req.on('end', () => { if (over) return; try { resolveB(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null')); } catch { reject(Object.assign(new Error('invalid JSON'), { code: 400 })); } });
    req.on('error', reject);
  });

  const sse = new Set();
  const stateSummary = () => {
    const A = S.A;
    if (!A) return { ready: false };
    return {
      ready: true, issued: A.nowT, location: cfg.location, fresh: A.fresh, confidence: A.confidence.grade, liveFields: A.live.fields,
      missions: Object.fromEntries(MISSIONS.map((m) => [m.id, { verdict: LEVELS[A.missions[m.id].level], level: A.missions[m.id].level, reasons: A.missions[m.id].reasons.slice(0, 4).map((r) => r.label) }])),
      hazards: A.hazards.map((h) => ({ key: h.key, severity: h.severity, title: h.title })),
      now: A.now ? Object.fromEntries(['t2', 'rh', 'w10', 'gust', 'wdir', 'pr', 'pmsl', 'traf'].map((k) => [k, Number.isFinite(A.now[k]) ? Number(A.now[k].toFixed(2)) : null])) : null,
    };
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      const p = url.pathname;
      if (req.method === 'OPTIONS') return send(res, 204, '');
      if (limited(req)) return send(res, 429, { error: 'rate limited' });
      if (p === '/healthz') return send(res, 200, { ok: true, service: 'agrowx-edge', version: VERSION, forecastAgeS: S.fetchedAt ? Math.round((Date.now() - S.fetchedAt) / 1000) : null, telemetryAgeS: S.tel.latest() ? Math.round((Date.now() - S.tel.latest().ts) / 1000) : null, analysis: !!S.A });
      if (p.startsWith('/api/')) {
        if (!authed(req)) return send(res, 401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer' });
        if (p === '/api/telemetry' && req.method === 'POST') {
          const b = await readBody(req);
          const arr = (Array.isArray(b) ? b : [b]).slice(0, 500);
          const now = Date.now();
          const ok = [];
          for (const r of arr) { const s = normalizeTelemetry(r, now); if (s) { S.tel.push(s); ok.push(s); } }
          if (ok.length) await appendFile(telFile, `${ok.map((s) => JSON.stringify(s)).join('\n')}\n`);
          return send(res, 200, { accepted: ok.length, rejected: arr.length - ok.length });
        }
        if (p === '/api/telemetry' && req.method === 'GET') {
          const since = Number(url.searchParams.get('since') ?? 0) || 0;
          return send(res, 200, { samples: S.tel.items.filter((s) => s.ts > since).slice(-2000) });
        }
        if (p === '/api/gate' && req.method === 'GET') {
          const m = url.searchParams.get('mission') ?? cfg.mission;
          if (!MISSIONS.some((x) => x.id === m)) return send(res, 400, { error: 'unknown mission' });
          return send(res, 200, gateFor(m));
        }
        if (p === '/api/state' && req.method === 'GET') { if (!S.A) recompute(); return send(res, 200, stateSummary()); }
        if (p === '/api/config' && req.method === 'GET') { const c = JSON.parse(JSON.stringify(cfg)); c.edge.token = ''; return send(res, 200, c); }
        if (p === '/api/config' && req.method === 'PUT') {
          const b = await readBody(req);
          cfg = sanitize(b);
          await writeFile(cfgFile, JSON.stringify(cfg, null, 2));
          S.hyst = {};
          refresh();
          return send(res, 200, { ok: true });
        }
        if (p === '/api/stream' && req.method === 'GET') {
          res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', ...(corsOrigin ? { 'access-control-allow-origin': corsOrigin } : {}) });
          res.write(`data: ${JSON.stringify({ gate: gateFor(cfg.mission), state: stateSummary() })}\n\n`);
          sse.add(res); req.on('close', () => sse.delete(res));
          return undefined;
        }
        if (p === '/api/export/telemetry.csv' && req.method === 'GET') {
          const keys = ['ts', 't', 'rh', 'p', 'wind', 'gust', 'wdir', 'rain', 'soilM', 'soilT', 'soc', 'battT'];
          const rows = S.tel.items.map((s) => keys.map((k) => (k === 'ts' ? new Date(s.ts).toISOString() : s[k] ?? '')).join(','));
          return send(res, 200, [keys.join(','), ...rows].join('\n'), { 'content-type': 'text/csv; charset=utf-8' });
        }
        return send(res, 404, { error: 'not found' });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed');
      // static files (allow-listed prefixes only; no dot-segments)
      const rel = p === '/' ? '/index.html' : p;
      if (!STATIC_OK.test(rel) || rel.includes('..') || rel.includes('\0')) return send(res, 404, 'not found');
      const file = normalize(join(ROOT, rel));
      if (!file.startsWith(ROOT + sep)) return send(res, 404, 'not found');
      try {
        const buf = await readFile(file);
        return send(res, 200, buf, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': rel === '/sw.js' ? 'no-cache' : 'public, max-age=300' });
      } catch { return send(res, 404, 'not found'); }
    } catch (e) {
      if (e.code === 413 || e.code === 400) return send(res, e.code, { error: e.message }, { connection: 'close' });
      log({ level: 'error', msg: 'request failed', err: e.message });
      return send(res, 500, { error: 'internal error' });
    }
  });

  const timers = [];
  await new Promise((r) => server.listen(port, host, r));
  const addr = server.address();
  if (o.autoRefresh !== false) {
    refresh();
    timers.push(setInterval(refresh, 10 * 60e3));
  } else if (o.loader) await refresh();
  timers.push(setInterval(() => {
    recompute();
    if (S.A && sse.size) { const msg = `data: ${JSON.stringify({ gate: gateFor(cfg.mission), state: stateSummary() })}\n\n`; for (const r of sse) r.write(msg); }
  }, 5000));
  log({ msg: 'agrowx edge listening', host, port: addr.port, auth: !!token });

  return {
    server, port: addr.port, state: S, recompute, refresh, getConfig: () => cfg,
    async close() { timers.forEach(clearInterval); for (const r of sse) r.end(); await new Promise((r) => server.close(r)); server.closeAllConnections?.(); },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createEdge().then((edge) => {
    const stop = async () => { await edge.close(); process.exit(0); };
    process.on('SIGTERM', stop); process.on('SIGINT', stop);
  }).catch((e) => { console.error(`agrowx-edge: ${e.message}`); process.exit(1); });
}
