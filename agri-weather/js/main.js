// AgroWX application shell: state, data refresh, analysis loop, rendering, actions and keyboard shortcuts.
import { html, raw, setHTML, $, $$ } from './ui/dom.js';
import { loadConfig, saveConfig, loadLog, appendLog, clearLog, loadBias, saveBias, loadHyst, saveHyst, saveTelemetry, loadTelemetry, wipeAll } from './store.js';
import { sanitize, sanitizeZone } from './core/config.js';
import { analyze, buildGate } from './core/analysis.js';
import { MISSIONS, LEVELS, SYMBOL } from './core/gates.js';
import { VerdictHysteresis } from './core/hysteresis.js';
import { AlertManager } from './core/alerts.js';
import { TelemetryBuffer, normalizeTelemetry } from './core/sensors.js';
import { rlsFeatures } from './core/bias.js';
import { normalizeForecast, normalizeModels, normalizeEnsemble, indexAt } from './core/series.js';
import { fmtHM, fmtISODate, hourOf, utcOffsetLabel, fmtDay } from './core/timefmt.js';
import { fmtAge } from './core/timefmt.js';
import { SYSTEMS } from './core/units.js';
import { isNum } from './core/stats.js';
import { getForecast, getModels, getEnsemble, getDaily, getArchive, getAir, normalizeDaily, MODEL_LIST } from './api/openmeteo.js';
import { getBackend } from './api/cache.js';
import { hydrateCharts } from './ui/charts.js';
import { renderRail, lvClass } from './ui/verdict.js';
import { renderTimeline, mountTimeline } from './ui/timeline.js';
import { renderPanel, tabsHTML, TABS } from './ui/panels.js';
import { createMap } from './ui/map.js';
import { openSettings } from './ui/settings.js';
import { openPalette } from './ui/palette.js';
import { confirmDialog, promptDialog, infoDialog, toast } from './ui/dialog.js';
import { enableAudio, chime } from './ui/audio.js';
import { briefLine, printSheet, forecastCSV, logCSV, download } from './ui/briefing.js';
import { ICON } from './ui/icons.js';
import { Sim } from './sim.js';
import { pollTelemetry } from './edge.js';

const S = {
  cfg: loadConfig(), fc: null, models: null, ens: null, daily: null, archive: null, air: null,
  sample: null, tel: new TelemetryBuffer(), bias: loadBias(), hyst: {}, alerts: new AlertManager(),
  A: null, cursorT: null, range: 72, mvar: 't2', log: loadLog(), net: { error: '', loading: false, last: 0 },
  sim: null, edge: { ok: false, since: 0 }, map: null, lastLevels: null, fetchGen: 0, active: [], baseKey: 'dark',
};
window.__agrowx = S; // handy for debugging in devtools; holds no secrets beyond what is in localStorage

// ---------- clock ----------
const nowMs = () => (S.sample ? S.sample.capturedAt + (Date.now() - S.sample.loadedAt) : Date.now());

// ---------- data ----------
async function loadSample() {
  const res = await fetch('assets/sample/nashik.json');
  const raw = await res.json();
  const ids = MODEL_LIST.map((m) => m.id);
  S.fc = normalizeForecast(raw.forecast, { fetchedAt: raw.capturedAt });
  S.models = normalizeModels(raw.models, ids);
  S.ens = { byModel: { ecmwf_ifs025: normalizeEnsemble(raw.ens_ecmwf), gfs025: normalizeEnsemble(raw.ens_gfs) } };
  S.daily = normalizeDaily(raw.daily);
  S.archive = null; S.air = null;
  S.sample = { capturedAt: raw.capturedAt, loadedAt: Date.now() };
}

async function fetchAll(force = false) {
  const gen = ++S.fetchGen;
  const { lat, lon } = S.cfg.location;
  S.net.loading = true; renderTop();
  if (force) {
    try { const b = getBackend(); for (const k of await b.keys()) if (String(k).startsWith('fc:') || String(k).startsWith('aq:')) await b.del(k); } catch { /* ignore */ }
  }
  let ok = false;
  try {
    const f = await getForecast(lat, lon, S.cfg.panel);
    if (gen !== S.fetchGen) return;
    S.fc = f.data; S.sample = null; ok = true;
    S.net.error = f.stale ? `Live data unavailable (${f.error}). Showing cached forecast from ${fmtAge((Date.now() - f.fetchedAt) / 1000)} ago.` : '';
    S.net.last = Date.now();
  } catch (e) {
    if (gen !== S.fetchGen) return;
    if (S.fc && !S.sample) S.net.error = `Could not refresh: ${e.message}. Showing the last data.`;
    else {
      try { await loadSample(); S.net.error = `Could not load the forecast (${e.message}). Showing bundled SAMPLE data.`; } catch { S.net.error = `Could not load the forecast: ${e.message}`; }
    }
  }
  S.net.loading = false;
  recompute({ panel: true });
  if (!ok) return;
  const [m, e, d, a] = await Promise.allSettled([getModels(lat, lon), getEnsemble(lat, lon), getDaily(lat, lon), getAir(lat, lon)]);
  if (gen !== S.fetchGen) return;
  if (m.status === 'fulfilled') S.models = m.value.data;
  if (e.status === 'fulfilled') S.ens = e.value.data;
  if (d.status === 'fulfilled') S.daily = d.value.data;
  if (a.status === 'fulfilled') S.air = a.value.data;
  recompute({ panel: true });
  // older season history for GDD
  const sow = S.cfg.crop.sowDate;
  if (sow && S.daily && S.daily.days.length) {
    const first = S.daily.days[0].t;
    const firstIso = fmtISODate(first, S.daily.utcOffset ?? 0);
    if (sow < firstIso) {
      try {
        const endIso = fmtISODate(first - 86400, S.daily.utcOffset ?? 0);
        const r = await getArchive(lat, lon, sow, endIso);
        if (gen === S.fetchGen) { S.archive = r.data; recompute({ panel: true }); }
      } catch { /* GDD will be flagged incomplete */ }
    } else S.archive = null;
  }
}

// ---------- analysis ----------
function applyHysteresis(A, now) {
  for (const mi of MISSIONS) {
    const m = A.missions[mi.id];
    const h = (S.hyst[mi.id] ??= VerdictHysteresis.from({}, null));
    m.rawLevel = m.level;
    // sample / dead data are NO-GO by rule: never let hysteresis hold anything lower than the raw evaluation
    m.level = Math.max(m.level, h.update(now, m.level, m.strictLevel));
  }
}

function learn(A, now) {
  const snap = A.live.snap; const fl = A.live.flags; const m = A.modelNow;
  if (!snap || !m || S.sample || now - (S.lastLearn ?? 0) < 300000) return;
  S.lastLearn = now;
  const hr = hourOf(A.nowT, A.utcOffset);
  const pairs = [['t', 't', 't2'], ['rh', 'rh', 'rh'], ['w10', 'wind', 'w10']];
  for (const [k, sk, mk] of pairs) {
    if (fl[sk] === 'good' && isNum(snap[sk]) && isNum(m[mk])) { S.bias[k].update(hr, m[mk], snap[sk]); S.bias.ver[k].add(A.nowT, m[mk], snap[sk]); }
  }
  if (fl.t === 'good' && isNum(snap.t) && isNum(m.t2)) S.bias.rls.update(rlsFeatures(m.t2, hr), snap.t);
  saveBias(S.bias);
}

function recompute({ panel = false } = {}) {
  if (!S.fc) { render({ panel: true }); return; }
  const now = nowMs();
  let A;
  try {
    A = analyze({ cfg: S.cfg, fc: S.fc, models: S.models, ens: S.ens, daily: S.daily, archive: S.archive, air: S.air, telemetry: S.tel.items.filter((s) => now - s.ts < 4 * 3600e3), bias: S.bias.t, sample: !!S.sample, nowMs: now });
  } catch (e) {
    console.error(e);
    S.net.error = `Analysis failed: ${e.message}. Do not operate on stale verdicts.`; S.A = null; render({ panel: true }); return;
  }
  A.simulated = !!S.sim;
  applyHysteresis(A, now);
  // decision log: record verdict changes per mission
  if (S.lastLevels) {
    for (const mi of MISSIONS) {
      const lv = A.missions[mi.id].level;
      if (S.lastLevels[mi.id] !== lv) {
        const top = A.missions[mi.id].reasons[0];
        S.log = appendLog({ t: now, mission: mi.id, level: lv, text: top ? `${top.label}${A.sample ? ' (sample data)' : ''}` : 'all limits clear' });
      }
    }
  }
  S.lastLevels = Object.fromEntries(MISSIONS.map((mi) => [mi.id, A.missions[mi.id].level]));
  S.A = A;
  // alerts
  const r = S.alerts.update(now, A.hazards);
  S.active = r.active;
  for (const f of r.fired) {
    toast(`${f.escalated ? 'UNACKNOWLEDGED · ' : ''}${f.title}`, f.severity === 'critical' ? 2 : f.severity === 'warn' ? 1 : null, 9000);
    if (S.cfg.audio) chime(f.severity);
  }
  learn(A, now);
  if (!S.lastSave || now - S.lastSave > 60000) { S.lastSave = now; saveTelemetry(S.tel.items, now); saveHyst(Object.fromEntries(Object.entries(S.hyst).map(([k, v]) => [k, v.toJSON()]))); }
  render({ panel });
}

// ---------- render ----------
const guard = (name, fn) => { try { fn(); } catch (e) { console.error(`render ${name} failed`, e); } };

function applyTheme() {
  let th = S.cfg.theme;
  if (th === 'auto') th = S.A?.now?.isday === 0 ? 'night' : S.A ? 'sun' : 'night';
  document.documentElement.dataset.theme = th;
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  const meta = document.querySelector('meta[name="theme-color"]'); if (meta && bg) meta.setAttribute('content', bg);
}

function renderTop() {
  const A = S.A; const cfg = S.cfg;
  const off = A ? A.utcOffset : (S.fc?.meta.utcOffset ?? 0);
  const now = nowMs() / 1000;
  const f = A?.fresh;
  const src = S.sample ? ['SAMPLE', 2] : S.sim ? ['SIM', 1] : S.net.error ? ['CACHED', 1] : ['LIVE', 0];
  setHTML($('#topbar'), html`
    <div class="brand">${raw(ICON.logo)}<span>AGROWX</span><small>${cfg.vehicle.name}</small></div>
    <button class="loc" data-act="palette" title="Search places and commands"><b>${cfg.location.name}</b><span class="mono">${cfg.location.lat.toFixed(3)}, ${cfg.location.lon.toFixed(3)} · ${S.fc ? `${Math.round(S.fc.meta.elevation ?? 0)} m` : ''}</span></button>
    <div class="spacer"></div>
    <div class="chips">
      <span class="chip ${lvClass(src[1])}"><i></i>${src[0]}</span>
      ${f ? html`<span class="chip opt ${f.grade === 'stale' ? 'stale' : f.grade === 'dead' ? 'dead' : ''}" title="${f.text}">data ${fmtAge(f.ageS)} old</span>` : ''}
      ${S.net.loading ? html`<span class="chip opt">updating…</span>` : ''}
      ${A && A.confidence.grade !== 'n/a' ? html`<span class="chip opt" title="Agreement between weather models">models ${A.confidence.grade}</span>` : ''}
    </div>
    <div class="clock"><b>${fmtHM(now, off)}</b> <span>${utcOffsetLabel(off)}</span><br><span>${new Date(now * 1000).toISOString().slice(11, 16)} UTC</span></div>
    <div class="seg" role="group" aria-label="Units">${SYSTEMS.map((u) => html`<button data-act="units" data-arg="${u}" aria-pressed="${cfg.units === u}" title="Units">${u === 'metric' ? 'MET' : u === 'imperial' ? 'IMP' : 'KT'}</button>`)}</div>
    <button class="btn iconbtn" data-act="palette" aria-label="Search and commands (Ctrl+K)" title="Search / commands (Ctrl+K)">${raw(ICON.search)}</button>
    <button class="btn iconbtn" data-act="refresh" aria-label="Refresh (R)" title="Refresh (R)">${raw(ICON.refresh)}</button>
    <button class="btn iconbtn" data-act="theme" aria-label="Theme (T)" title="Theme: ${cfg.theme} (T)">${raw(ICON.theme)}</button>
    <button class="btn iconbtn" data-act="audio" aria-label="Alert sounds" aria-pressed="${cfg.audio}" title="Alert sounds ${cfg.audio ? 'on' : 'off'}">${raw(cfg.audio ? ICON.sound : ICON.mute)}</button>
    <button class="btn iconbtn" data-act="settings" aria-label="Settings" title="Settings">${raw(ICON.gear)}</button>
    <button class="btn iconbtn" data-act="help" aria-label="Help (?)" title="Help (?)">${raw(ICON.help)}</button>`);
}

function renderAlert() {
  const el = $('#alertbar');
  const list = S.active;
  if (!list.length || !S.A) { el.hidden = true; return; }
  const top = list[0];
  const lv = top.severity === 'critical' ? 2 : top.severity === 'warn' ? 1 : 3;
  el.hidden = false;
  el.className = `alertbar ${lvClass(lv)}`;
  el.setAttribute('role', 'alert');
  setHTML(el, html`<span class="sym">${lv === 3 ? 'i' : SYMBOL[lv]}</span><span><b>${top.title}</b> ${top.detail}</span><span class="spacer"></span>${list.length > 1 ? html`<span class="more">+${list.length - 1} more · Overview</span>` : ''}${top.acked ? '' : html`<button class="btn sm" data-act="ack">Acknowledge</button>`}`);
}

let lastPanelKey = '';
function render({ panel = true } = {}) {
  guard('theme', applyTheme);
  guard('top', renderTop);
  guard('alert', renderAlert);
  guard('rail', () => { const el = $('#rail'); const st = el.scrollTop; setHTML(el, renderRail(S)); el.scrollTop = st; });
  guard('timeline', () => renderTimeline($('#timeline'), S));
  guard('tabs', () => setHTML($('#tabs'), tabsHTML(S)));
  if (panel) guard('panel', renderPanelNow);
  guard('map', () => S.map && S.A && S.map.update());
  const A = S.A;
  document.title = A ? `${A.missions[S.cfg.mission].level === 2 ? '■' : A.missions[S.cfg.mission].level === 1 ? '▲' : '●'} ${LEVELS[A.missions[S.cfg.mission].level]} ${MISSIONS.find((m) => m.id === S.cfg.mission).label} · AgroWX` : 'AgroWX · Rover weather console';
}

function renderPanelNow() {
  const el = $('#panel');
  const st = el.scrollTop;
  const { html: h, charts } = renderPanel(S);
  setHTML(el, h);
  el.scrollTop = st;
  el.setAttribute('aria-labelledby', `tab-${S.cfg.tab}`);
  hydrateCharts(el, charts, { onPick: (t) => { if (!S.A) return; const i = indexAt(S.A.rows, t); if (i >= 0) act('cursor', S.A.rows[i].t); } });
}

// ---------- actions ----------
function applyConfig(next, changed = []) {
  const prev = S.cfg;
  S.cfg = next; saveConfig(next);
  const locChanged = prev.location.lat !== next.location.lat || prev.location.lon !== next.location.lon;
  const refetch = locChanged || changed.some((p) => p.startsWith('panel.') || p === 'crop.sowDate') || changed.includes('import');
  if (locChanged) { S.fc = null; S.models = null; S.ens = null; S.daily = null; S.archive = null; S.air = null; S.A = null; S.sample = null; S.cursorT = null; S.lastLevels = null; S.hyst = {}; }
  startEdge();
  if (refetch) { render({ panel: true }); fetchAll(false); } else recompute({ panel: true });
  if (S.map && locChanged) S.map.update();
}

function setCfg(patch, changed = []) { applyConfig(sanitize({ ...S.cfg, ...patch }), changed); }

const cycle = (arr, v) => arr[(arr.indexOf(v) + 1) % arr.length];

function centroid(poly) { const n = poly.length; return [poly.reduce((a, p) => a + p[0], 0) / n, poly.reduce((a, p) => a + p[1], 0) / n]; }

// simulator
let simTimer = null;
function simStart(scenario = 'normal') {
  if (!S.A?.modelNow) { toast('Wait for the forecast first', 1); return; }
  stopSimTimer();
  const now = nowMs();
  S.sim = new Sim(scenario, now);
  S.tel.items = S.tel.items.filter((s) => s.source !== 'SIM');
  for (const s of S.sim.backfill(now, S.A.modelNow, S.cfg.location)) S.tel.push(s);
  simTimer = setInterval(() => {
    const n2 = nowMs();
    const s = S.sim?.sample(n2, S.A?.modelNow, S.cfg.location, n2);
    if (s) S.tel.push(s);
  }, 2000);
  recompute({ panel: true });
  toast('Simulated telemetry started. Not for real operations.', 1);
}
function stopSimTimer() { if (simTimer) { clearInterval(simTimer); simTimer = null; } }
function simStop() { stopSimTimer(); S.sim = null; S.tel.items = S.tel.items.filter((s) => s.source !== 'SIM'); S.lastLearn = 0; recompute({ panel: true }); }

// edge polling
let edgeTimer = null;
function startEdge() {
  clearInterval(edgeTimer); edgeTimer = null; S.edge = { ok: false, since: Date.now() - 4 * 3600e3 };
  if (!S.cfg.edge.url) return;
  const poll = async () => {
    try {
      const arr = await pollTelemetry(S.cfg, S.edge.since, Date.now());
      for (const s of arr) { S.tel.push(s); S.edge.since = Math.max(S.edge.since, s.ts + 1); }
      S.edge.ok = true;
    } catch { S.edge.ok = false; }
  };
  poll(); edgeTimer = setInterval(poll, 5000);
}

async function act(name, arg) {
  switch (name) {
    case 'mission': if (['scout', 'spray', 'seed', 'sample'].includes(arg)) { S.cfg.mission = arg; saveConfig(S.cfg); recompute({ panel: true }); } break;
    case 'tab': if (TABS.some(([id]) => id === arg)) { S.cfg.tab = arg; saveConfig(S.cfg); render({ panel: true }); $('#panel').scrollTop = 0; } break;
    case 'cursor': { const t = Number(arg); S.cursorT = S.A && t === S.A.rows[S.A.i0]?.t ? null : t; render({ panel: true }); break; }
    case 'now': S.cursorT = null; render({ panel: true }); break;
    case 'range': S.range = Number(arg) || 72; render({ panel: true }); break;
    case 'refresh': toast('Refreshing…'); await fetchAll(true); break;
    case 'units': S.cfg.units = SYSTEMS.includes(arg) ? arg : cycle(SYSTEMS, S.cfg.units); saveConfig(S.cfg); render({ panel: true }); break;
    case 'theme': S.cfg.theme = cycle(['night', 'sun', 'red', 'auto'], S.cfg.theme); saveConfig(S.cfg); render({ panel: true }); toast(`Theme: ${S.cfg.theme}`); break;
    case 'audio': S.cfg.audio = !S.cfg.audio; if (S.cfg.audio) { enableAudio(); chime('info'); } saveConfig(S.cfg); renderTop(); break;
    case 'settings': openSettings(S, (c, ch) => { if (ch.includes('reset')) { wipeAll(); location.reload(); return; } if (c.audio) enableAudio(); applyConfig(c, ch); }, arg); break;
    case 'palette': openPalette(S, act); break;
    case 'help': infoDialog('Keyboard shortcuts', html`<table class="table"><tbody>
      ${[['1 – 4', 'Select mission (scout, spray, seed, sample)'], ['[  ]', 'Previous / next tab'], ['N', 'Jump to now'], ['R', 'Refresh weather'], ['U', 'Cycle units'], ['T', 'Cycle theme'], [',', 'Settings'], ['Ctrl/⌘ K', 'Command palette and place search'], ['?', 'This help'], ['Esc', 'Close dialogs']].map(([k, d]) => html`<tr><td><kbd class="mono">${k}</kbd></td><td>${d}</td></tr>`)}</tbody></table>
      <p class="note">The verdict is the worst of every rule over the whole mission duration. A missing critical input is a CAUTION, never a silent GO. Forecast older than 6 h is CAUTION, older than 24 h or sample data is NO-GO. Decision support only: the operator remains responsible.</p>
      <p class="note">Data: Open-Meteo.com (CC BY 4.0), RainViewer radar, OpenStreetMap, CARTO, Esri and OpenTopoMap tiles, Leaflet, SunCalc, IBM Plex fonts.</p>`); break;
    case 'mvar': S.mvar = arg; render({ panel: true }); break;
    case 'radar': document.querySelector('[data-map="radar"]')?.click(); window.scrollTo(0, 0); break;
    case 'ack': S.alerts.ackAll(); S.active = S.alerts.active(); renderAlert(); break;
    case 'simstart': simStart('normal'); break;
    case 'simstop': simStop(); break;
    case 'clearTel': S.tel.items = []; if (S.sim) S.sim = null, stopSimTimer(); recompute({ panel: true }); break;
    case 'toast': toast(arg, 1); break;
    case 'setLocation': {
      const l = arg; const name = l.name || `${l.lat.toFixed(3)}, ${l.lon.toFixed(3)}`;
      const next = sanitize({ ...S.cfg, location: { lat: l.lat, lon: l.lon, name }, activeZone: null });
      applyConfig(next, ['location']); toast(`Location: ${next.location.name}`); break;
    }
    case 'addZone': {
      const name = await promptDialog('New field', 'Field name', `Field ${S.cfg.zones.length + 1}`);
      if (name === null) break;
      const [lat, lon] = centroid(arg);
      const z = sanitizeZone({ id: `z${Date.now().toString(36)}`, name: name.trim() || 'Field', lat, lon, poly: arg, crop: S.cfg.crop.id, sowDate: S.cfg.crop.sowDate });
      if (!z) { toast('Invalid field', 2); break; }
      S.cfg.zones.push(z); S.cfg = sanitize({ ...S.cfg, zones: S.cfg.zones }); saveConfig(S.cfg); render({ panel: true }); S.map?.update(); toast(`Field "${z.name}" saved`); break;
    }
    case 'zone': {
      const z = S.cfg.zones.find((q) => q.id === arg); if (!z) break;
      const next = sanitize({ ...S.cfg, activeZone: z.id, location: { lat: z.lat, lon: z.lon, name: z.name }, crop: { ...S.cfg.crop, id: z.crop, sowDate: z.sowDate } });
      applyConfig(next, ['location', 'crop.sowDate']); S.map?.fit(z.poly); break;
    }
    case 'zoneEdit': {
      const z = S.cfg.zones.find((q) => q.id === arg); if (!z) break;
      const name = await promptDialog('Edit field', 'Name', z.name); if (name === null) break;
      const sow = await promptDialog('Edit field', 'Sowing date (YYYY-MM-DD, blank for none)', z.sowDate); if (sow === null) break;
      const nz = sanitizeZone({ ...z, name: name.trim() || z.name, sowDate: sow.trim() });
      if (nz) { Object.assign(z, nz, { id: z.id }); S.cfg = sanitize(S.cfg); saveConfig(S.cfg); render({ panel: true }); S.map?.update(); }
      break;
    }
    case 'zoneDel': {
      const z = S.cfg.zones.find((q) => q.id === arg); if (!z) break;
      if (await confirmDialog('Delete field?', `"${z.name}" will be removed from this device.`, { ok: 'Delete', danger: true })) {
        S.cfg = sanitize({ ...S.cfg, zones: S.cfg.zones.filter((q) => q.id !== arg), activeZone: S.cfg.activeZone === arg ? null : S.cfg.activeZone }); saveConfig(S.cfg); render({ panel: true }); S.map?.update();
      }
      break;
    }
    case 'logNote': {
      const t = await promptDialog('Add log note', 'Note (kept on this device)', '', { placeholder: 'e.g. Sprayed block B at 07:30' });
      if (t && t.trim()) { S.log = appendLog({ t: nowMs(), mission: S.cfg.mission, level: null, text: '', note: t.trim().slice(0, 200) }); render({ panel: true }); }
      break;
    }
    case 'exportLog': download(`agrowx-log-${new Date().toISOString().slice(0, 10)}.csv`, logCSV(S.log)); break;
    case 'clearLog': if (await confirmDialog('Clear decision log?', 'This removes all stored entries from this device.', { ok: 'Clear', danger: true })) { clearLog(); S.log = []; render({ panel: true }); } break;
    case 'exportForecast': if (S.A) download(`agrowx-forecast-${new Date().toISOString().slice(0, 10)}.csv`, forecastCSV(S.A)); break;
    case 'copy': {
      const text = arg === 'gate' ? JSON.stringify(buildGate(S.A, S.cfg.mission), null, 2) : briefLine(S.A, S.cfg);
      try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Copy failed: select the text manually', 1); }
      break;
    }
    case 'print': if (S.A) { setHTML($('#printsheet'), printSheet(S.A, S.cfg)); window.print(); } break;
    default: break;
  }
}

// ---------- events ----------
document.addEventListener('click', (ev) => {
  const t = ev.target instanceof Element ? ev.target.closest('[data-act]') : null;
  if (t) act(t.dataset.act, t.dataset.arg);
});
document.addEventListener('change', (ev) => {
  const t = ev.target;
  if (t instanceof Element && t.matches('[data-sel="scenario"]') && S.sim) { simStart(t.value); }
});
document.addEventListener('keydown', (ev) => {
  const tag = ev.target instanceof Element ? ev.target.tagName : '';
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') { ev.preventDefault(); if (!$('#overlay').children.length) act('palette'); return; }
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || $('#overlay').children.length) return;
  const k = ev.key;
  if (['1', '2', '3', '4', '[', ']', 'n', 'N', 'r', 'R', 'u', 'U', 't', 'T', ',', '?'].includes(k)) ev.preventDefault(); // keep the key out of any input the action focuses
  if (k >= '1' && k <= '4') act('mission', MISSIONS[Number(k) - 1].id);
  else if (k === '[' || k === ']') { const i = TABS.findIndex(([id]) => id === S.cfg.tab); act('tab', TABS[(i + (k === ']' ? 1 : TABS.length - 1)) % TABS.length][0]); }
  else if (k === 'n' || k === 'N') act('now');
  else if (k === 'r' || k === 'R') act('refresh');
  else if (k === 'u' || k === 'U') act('units');
  else if (k === 't' || k === 'T') act('theme');
  else if (k === ',') act('settings');
  else if (k === '?') act('help');
});
window.addEventListener('resize', () => { if (S.A) renderTimeline($('#timeline'), S); });
matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => {});

// ---------- boot ----------
async function boot() {
  S.tel.items = loadTelemetry(Date.now());
  const h = loadHyst(); for (const mi of MISSIONS) if (h[mi.id]) S.hyst[mi.id] = VerdictHysteresis.from({}, h[mi.id]);
  applyTheme();
  mountTimeline($('#timeline'), S, act);
  S.map = createMap($('#map'), S, act);
  render({ panel: true });
  $('#boot').classList.add('done');
  startEdge();
  await fetchAll(false);
  setInterval(() => { S.tick = (S.tick ?? 0) + 1; recompute({ panel: S.tick % 6 === 0 || S.cfg.tab === 'sensors' }); }, 10000);
  setInterval(() => { if (Date.now() - S.net.last > 5 * 60000 && !S.sample && !S.net.loading) fetchAll(false); }, 60000);
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) navigator.serviceWorker.register('sw.js').catch(() => {});
}
boot().catch((e) => { console.error(e); $('#boot').textContent = `Startup failed: ${e.message}`; });
