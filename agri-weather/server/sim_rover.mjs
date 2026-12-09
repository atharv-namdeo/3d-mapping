#!/usr/bin/env node
// Simulated rover: POSTs plausible telemetry to the edge service so the console and gate can be exercised without hardware.
//   node server/sim_rover.mjs --url http://127.0.0.1:8787 --token TOKEN --lat 20 --lon 73.8 --scenario storm
// Marked source "SIM". Never point a real vehicle controller at an edge service that is fed by this script.
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const url = (arg('url', 'http://127.0.0.1:8787')).replace(/\/+$/, '');
const token = arg('token', process.env.TOKEN ?? '');
const scenario = arg('scenario', 'normal');
const everyS = Number(arg('every', 5));
const t0 = Date.now();
let lastErr = '';
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const wob = (k, amp) => (Math.sin(Date.now() / 1000 / (7 + k)) + Math.sin(Date.now() / 1000 / (3 + k) + k)) * 0.5 * amp;

function sample() {
  const hr = ((Date.now() / 3600e3) + 5.5) % 24; // roughly IST: diurnal cycle for the demo
  const diurnal = Math.sin(((hr - 9) / 24) * 2 * Math.PI);
  const r = scenario === 'storm' ? clamp((Date.now() - t0) / (30 * 60e3), 0, 1.5) : 0;
  return {
    ts: Date.now(), source: 'SIM', t: 27 + 6 * diurnal + wob(1, 0.3) - 4 * r ** 3, rh: clamp(45 - 15 * diurnal + wob(2, 1.5) + 25 * r, 5, 100),
    p: 947 - 5 * r + wob(3, 0.1), wind: Math.max(0, 2.5 + wob(4, 0.8) + 7 * r ** 2), gust: Math.max(0, 4.5 + wob(5, 1.5) + 4 * r + 14 * r ** 2),
    wdir: (170 + wob(6, 10) + 40 * r + 360) % 360, rain: r > 1.1 ? 3 : 0, soilM: 0.2 + wob(7, 0.002), soilT: 26 + 4 * diurnal, soc: clamp(85 - ((Date.now() - t0) / 3600e3) * 6, 5, 100), battT: 33 + 4 * diurnal,
  };
}
async function tick() {
  try {
    const res = await fetch(`${url}/api/telemetry`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(sample()) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (lastErr) { console.log('link restored'); lastErr = ''; }
  } catch (e) { if (e.message !== lastErr) { console.error(`post failed: ${e.message}`); lastErr = e.message; } }
}
console.log(`simulating ${scenario} → ${url} every ${everyS}s`);
tick(); setInterval(tick, everyS * 1000);
