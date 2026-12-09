// Left rail: the verdict, the key readings and the mission matrix. Everything here reads S.A (the analysis) and S.cfg.
import { html, raw } from './dom.js';
import { isNum } from '../core/stats.js';
import { LEVELS, SYMBOL, MISSIONS, missionById } from '../core/gates.js';
import { fmt, fmtU, unitLabel, compass16 } from '../core/units.js';
import { fmtHM, fmtDayHM, fmtDay, fmtAge } from '../core/timefmt.js';
import { indexAt } from '../core/series.js';
import { resultValue, resultLimits } from './fmtrule.js';

export const lvClass = (l) => `lv${isNum(l) ? l : 3}`;
const MSG = ['Clear to operate', 'Proceed with caution', 'Do not operate'];

/** Row index being inspected: the picked forecast hour, or "now". */
export function viewIndex(S) {
  const A = S.A;
  if (S.cursorT === null || S.cursorT === undefined) return A.i0;
  const i = indexAt(A.rows, S.cursorT);
  return i < 0 ? A.i0 : i;
}

function nextChange(m, vi, off) {
  const h = m.hourly;
  if (vi < 0 || vi >= h.length) return null;
  const base = h[vi].level;
  for (let i = vi + 1; i < h.length; i++) {
    if (h[i].level !== base) return { t: h[i].t, to: h[i].level, from: base, better: h[i].level < base };
  }
  return { t: null, to: base, from: base };
}

export function verdictCard(S) {
  const A = S.A; const cfg = S.cfg; const sys = cfg.units;
  const m = A.missions[cfg.mission];
  const mi = missionById(cfg.mission);
  const vi = viewIndex(S);
  const picked = S.cursorT !== null && S.cursorT !== undefined && vi !== A.i0;
  const hv = vi >= 0 ? m.hourly[vi] : null;
  const level = picked ? (hv ? hv.level : 2) : m.level;
  const results = picked ? (hv ? hv.results : []) : m.look.results.concat(m.reasons.filter((r) => r.id === 'data'));
  const bad = results.filter((r) => r.level > 0).sort((a, b) => b.level - a.level || b.fill - a.fill);
  const near = bad.length ? [] : results.filter((r) => !r.unknown && r.type !== 'level' && r.fill > 0).sort((a, b) => b.fill - a.fill).slice(0, 3);
  const nc = !picked && vi >= 0 ? nextChange(m, vi, A.utcOffset) : null;
  const off = A.utcOffset;
  const sub = picked
    ? `Forecast for ${fmtDayHM(A.rows[vi].t, off)} · single hour`
    : `${mi.long} · worst case of next ${m.durationH} h`;
  const held = !picked && m.rawLevel !== undefined && m.rawLevel < m.level;
  const row = (r, soft) => html`<div class="reason ${lvClass(soft ? 0 : r.level)}">
      <span class="sym">${soft ? '·' : SYMBOL[r.level]}</span><span class="nm">${r.label}</span><span class="val">${resultValue(r, sys)}</span>
      <span class="bar" aria-hidden="true"><i style="width:${Math.min(100, Math.round(Math.min(r.fill ?? 0, 1) * 100))}%"></i></span>
      <span class="lim">${resultLimits(r, sys)}${r.atT && !picked ? ` · worst at ${fmtDay(r.atT, off)} ${fmtHM(r.atT, off)}` : ''}</span></div>`;
  const rest = results.filter((r) => !bad.includes(r));
  return html`<div class="card hud verdict ${lvClass(level)}" aria-live="polite">
    <div class="vhead">
      <div class="vchip" role="status" aria-label="${LEVELS[level]}"><span class="sym">${SYMBOL[level]}</span><span class="word">${LEVELS[level]}</span></div>
      <div class="vmeta"><div class="m">${MSG[level]}</div><div class="sub">${sub}</div>
        ${nc ? html`<div class="sub">${nc.t === null ? `Unchanged through the forecast` : `${nc.better ? 'Improves' : 'Worsens'} to ${LEVELS[nc.to]} at ${fmtDayHM(nc.t, off)}`}</div>` : ''}
        ${held ? html`<div class="sub">Held at ${LEVELS[m.level]} by hysteresis (raw: ${LEVELS[m.rawLevel]})</div>` : ''}</div>
    </div>
    <div class="vbody">
      ${bad.length ? html`<div class="stack">${bad.slice(0, 5).map((r) => row(r))}</div>` : html`<div class="muted">No limit is exceeded. Closest to limit:</div><div class="stack">${near.map((r) => row(r, true))}</div>`}
      <details class="all"><summary>All ${results.length} checks</summary><div class="stack" style="margin-top:6px">
        ${bad.slice(5).concat(rest).map((r) => html`<div class="reason ${lvClass(r.level)}"><span class="sym">${r.level ? SYMBOL[r.level] : '·'}</span><span class="nm">${r.label}</span><span class="val">${resultValue(r, sys)}</span><span class="lim">${resultLimits(r, sys)}</span></div>`)}</div></details>
      <div class="sub muted" style="font-size:12px">${A.fresh.text} · model agreement ${A.confidence.grade}${A.live.fields.length ? ` · live: ${A.live.fields.join(', ')}` : ' · no rover sensors'}</div>
    </div></div>`;
}

const lvOf = (m, vi, ...ids) => {
  const h = m.hourly[vi];
  if (!h) return null;
  let l = 0;
  for (const r of h.results) if (ids.includes(r.id) && r.level > l) l = r.level;
  return l;
};
const arrow = (a, b, eps) => (!isNum(a) || !isNum(b) ? '' : b - a > eps ? '↑' : b - a < -eps ? '↓' : '→');

export function tiles(S) {
  const A = S.A; const sys = S.cfg.units;
  const vi = viewIndex(S);
  const r = vi >= 0 ? A.rows[vi] : null;
  if (!r) return html`<div class="empty">No current-hour data</div>`;
  const prev = A.rows[Math.max(0, vi - 3)];
  const m = A.missions[S.cfg.mission];
  const t = (label, v, sub, lv, tr = '') => html`<div class="tile ${lvClass(lv ?? 0)}"><div class="lbl">${label}</div><div class="v">${v}${tr ? html`<span class="trend" title="3 h trend">${tr}</span>` : ''}</div><div class="s">${sub}</div></div>`;
  const nc = A.nowcast;
  const rainSub = nc.available ? (nc.raining ? 'raining or imminent' : nc.etaMin !== null ? `rain in ~${nc.etaMin} min` : `dry ≥ ${Math.round(r.dryAhead ?? 0)} h`) : `dry ≥ ${Math.round(r.dryAhead ?? 0)} h`;
  const baro = A.baro;
  return html`<div class="tiles">
    ${t('Air temp', html`${fmt(sys, 'temp', r.t2)}<span class="u">${unitLabel(sys, 'temp')}</span>`, `feels ${fmtU(sys, 'temp', r.tapp)}`, lvOf(m, vi, 'hot', 'cold'), arrow(prev.t2, r.t2, 0.6))}
    ${t('Wind 10 m', html`${fmt(sys, 'speed', r.w10)}<span class="u">${unitLabel(sys, 'speed')}</span>`, `${compass16(r.wdir)} · gust ${fmtU(sys, 'speed', r.gust)}`, lvOf(m, vi, 'wind', 'gust', 'sgust', 'wind2'), arrow(prev.w10, r.w10, 0.8))}
    ${t('Rain rate', html`${fmt(sys, 'rate', r.pr, sys === 'imperial' ? 2 : 1)}<span class="u">${unitLabel(sys, 'rate')}</span>`, rainSub, lvOf(m, vi, 'rain', 'pop', 'rainfast'))}
    ${t('Humidity', html`${isNum(r.rh) ? Math.round(r.rh) : '–'}<span class="u">%</span>`, `dew point ${fmtU(sys, 'temp', r.td)}`, lvOf(m, vi, 'srh'), arrow(prev.rh, r.rh, 4))}
    ${t('Delta-T', html`${fmt(sys, 'dtemp', r.dT, 1)}<span class="u">${unitLabel(sys, 'dtemp')}</span>`, `wet bulb ${fmtU(sys, 'temp', r.tw)}`, lvOf(m, vi, 'dT'))}
    ${t('Trafficability', html`${isNum(r.traf) ? Math.round(r.traf) : '–'}<span class="u">/100</span>`, `soil ${isNum(r.sm) ? (r.sm * 100).toFixed(0) : '–'} % vol · ${fmtU(sys, 'temp', r.ts6)}`, lvOf(m, vi, 'traf'))}
    ${t('Pressure', html`${fmt(sys, 'pressure', baro ? baro.pMsl : r.pmsl)}<span class="u">${unitLabel(sys, 'pressure')}</span>`, baro && isNum(baro.d3) ? `3 h Δ ${baro.d3 >= 0 ? '+' : ''}${baro.d3.toFixed(1)} hPa · ${baro.cls.label ?? baro.cls}` : 'model MSL', null, baro && isNum(baro.d3) ? arrow(0, baro.d3, 0.5) : '')}
    ${t('Sun', html`${isNum(r.sunElev) ? Math.round(r.sunElev) : '–'}<span class="u">° elev</span>`, `UV ${isNum(r.uv) ? r.uv.toFixed(0) : '–'} · cloud ${isNum(r.cloud) ? Math.round(r.cloud) : '–'} %`, lvOf(m, vi, 'glare', 'dark'))}
  </div>`;
}

export function matrix(S) {
  const A = S.A; const off = A.utcOffset;
  return html`<div class="card matrix-card"><div class="lbl"><span>Missions</span><span class="faint">1–4</span></div><div class="matrix">
    ${MISSIONS.map((mi, k) => {
    const m = A.missions[mi.id];
    const w = m.windows.find((x) => x.endT > A.nowT) ?? null;
    const nx = w ? (w.inProgress && m.level === 0 ? `clear until ${fmtHM(w.endT, off)}` : `window ${fmtDay(w.startT, off)} ${fmtHM(w.startT, off)}–${fmtHM(w.endT, off)}`) : (m.cautionWindows[0] ? `caution window ${fmtDay(m.cautionWindows[0].startT, off)} ${fmtHM(m.cautionWindows[0].startT, off)}` : 'no window in forecast');
    return html`<button class="mrow ${lvClass(m.level)}" data-act="mission" data-arg="${mi.id}" aria-pressed="${S.cfg.mission === mi.id}" title="${mi.hint}">
        <span class="nm">${k + 1} ${mi.label}</span><span class="pill">${SYMBOL[m.level]} ${LEVELS[m.level]}</span><span class="nx">${nx}</span></button>`;
  })}</div></div>`;
}

export function banners(S) {
  const A = S.A;
  const out = [];
  if (A.sample) out.push(html`<div class="note bad"><b>SAMPLE DATA</b>: bundled demo forecast from a past capture. Never use it for operations. ${raw('')}<button class="btn sm" data-act="refresh" style="margin-left:6px">Retry live data</button></div>`);
  if (A.simulated) out.push(html`<div class="note warn"><b>SIMULATED TELEMETRY</b>: the rover sensors shown are generated by the built-in simulator.</div>`);
  if (S.net.error && !A.sample) out.push(html`<div class="note warn">${S.net.error}</div>`);
  return out;
}

export function renderRail(S) {
  if (!S.A) return html`<div class="empty">Loading forecast…</div>`;
  return html`${banners(S)}${verdictCard(S)}${tiles(S)}${matrix(S)}
    <div class="card"><div class="lbl">Data</div><dl class="kv">
      <dt>Forecast age</dt><dd>${fmtAge(S.A.fresh.ageS)}</dd><dt>Model agreement</dt><dd>${S.A.confidence.grade}</dd>
      <dt>Ensemble members</dt><dd>${S.A.ens ? S.A.ens.nMembers('gust') : '–'}</dd><dt>Models</dt><dd>${S.A.consensus ? S.A.consensus.n : '–'}</dd></dl></div>`;
}
