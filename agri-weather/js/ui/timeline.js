// Forecast ribbon: one row per mission, one cell per hour, coloured by verdict. Click or drag to inspect any hour.
import { html, raw, setHTML, esc } from './dom.js';
import { isNum } from '../core/stats.js';
import { MISSIONS, LEVELS } from '../core/gates.js';
import { fmtHM, fmtDay, fmtDayHM } from '../core/timefmt.js';
import { indexAt } from '../core/series.js';

const ROW = 15; const GAP = 3; const TOP = 16; const LAB = 78; const BOT = 12;
const COL = ['var(--go)', 'var(--caution)', 'var(--nogo)'];

function span(S) {
  const A = S.A;
  const i = Math.max(0, A.i0 - 3);
  const t0 = A.rows[i].t;
  const hours = S.range;
  const t1 = Math.min(A.rows[A.rows.length - 1].t + 3600, t0 + hours * 3600);
  return { t0, t1 };
}

export function nightRuns(rows) {
  const runs = [];
  let a = null;
  rows.forEach((r, i) => {
    const night = r.isday === 0;
    if (night && a === null) a = r.t;
    if ((!night || i === rows.length - 1) && a !== null) { runs.push([a, night ? r.t + 3600 : r.t]); a = null; }
  });
  return runs;
}

export function timelineSVG(S, w) {
  const A = S.A; const off = A.utcOffset;
  const { t0, t1 } = span(S);
  const pw = Math.max(80, w - LAB - 6);
  const X = (t) => LAB + ((t - t0) / (t1 - t0)) * pw;
  const h = TOP + MISSIONS.length * (ROW + GAP) + BOT;
  const g = [];
  // night
  for (const [a, b] of nightRuns(A.rows)) {
    const x0 = Math.max(LAB, X(a)); const x1 = Math.min(LAB + pw, X(b));
    if (x1 > x0) g.push(`<rect x="${x0.toFixed(1)}" y="${TOP - 2}" width="${(x1 - x0).toFixed(1)}" height="${h - TOP - BOT + 4}" fill="var(--night-shade)"/>`);
  }
  // rows
  MISSIONS.forEach((mi, k) => {
    const y = TOP + k * (ROW + GAP);
    const m = A.missions[mi.id];
    const sel = S.cfg.mission === mi.id;
    g.push(`<text class="tl-miss${sel ? ' sel' : ''}" x="0" y="${y + ROW - 4}" data-mission="${mi.id}" style="cursor:pointer">${esc(mi.label)}</text>`);
    for (let i = 0; i < m.hourly.length; i++) {
      const hr = m.hourly[i];
      if (hr.t + 3600 <= t0 || hr.t >= t1) continue;
      const x = X(Math.max(hr.t, t0)); const x2 = X(Math.min(hr.t + 3600, t1));
      g.push(`<rect x="${x.toFixed(1)}" y="${y}" width="${Math.max(0.5, x2 - x - 0.6).toFixed(1)}" height="${ROW}" fill="${COL[hr.level]}" opacity="${sel ? 0.92 : 0.5}"/>`);
    }
    if (sel) {
      for (const win of m.windows) {
        const xa = X(Math.max(win.startT, t0)); const xb = X(Math.min(win.endT, t1));
        if (xb > xa) g.push(`<rect x="${xa.toFixed(1)}" y="${y - 1.5}" width="${(xb - xa).toFixed(1)}" height="${ROW + 3}" fill="none" stroke="var(--text)" stroke-width="${win.best ? 2 : 1}" ${win.best ? '' : 'stroke-dasharray="3 2"'}/>`);
      }
    }
  });
  // day ticks + hour labels
  const step = S.range <= 24 ? 3 * 3600 : S.range <= 72 ? 6 * 3600 : 12 * 3600;
  for (let t = Math.ceil((t0 + off) / step) * step - off; t < t1; t += step) {
    const x = X(t);
    const mid = Math.round(t + off) % 86400 === 0;
    g.push(`<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${TOP - 3}" y2="${h - BOT + 2}" stroke="var(--line-2)" stroke-width="${mid ? 1.2 : 0.6}" opacity="${mid ? 0.9 : 0.45}"/>`);
    g.push(`<text class="tl-lab${mid ? ' tl-lab-day' : ''}" x="${(x + 2).toFixed(1)}" y="${h - 2}">${esc(mid ? fmtDay(t, off) : fmtHM(t, off))}</text>`);
  }
  if (A.nowT >= t0 && A.nowT <= t1) {
    g.push(`<line x1="${X(A.nowT).toFixed(1)}" x2="${X(A.nowT).toFixed(1)}" y1="${TOP - 6}" y2="${h - BOT + 2}" stroke="var(--accent)" stroke-width="1.6"/>`);
    g.push(`<text x="${(X(A.nowT) + 3).toFixed(1)}" y="${TOP - 5}" class="tl-lab" style="fill:var(--accent)">NOW</text>`);
  }
  if (isNum(S.cursorT) && S.cursorT >= t0 && S.cursorT <= t1) {
    const cx = X(S.cursorT + 1800);
    g.push(`<line x1="${cx.toFixed(1)}" x2="${cx.toFixed(1)}" y1="${TOP - 6}" y2="${h - BOT + 2}" stroke="var(--text)" stroke-width="1.6"/>`);
  }
  return { svg: `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Forecast verdict ribbon">${g.join('')}</svg>`, t0, t1, pw, h };
}

export function renderTimeline(el, S) {
  if (!S.A) { setHTML(el, html`<div class="empty">No forecast</div>`); return; }
  const off = S.A.utcOffset;
  const picked = isNum(S.cursorT);
  const head = html`<div class="tl-head"><span class="lbl">Forecast ribbon <span class="faint">· ${S.A.confidence.grade === 'n/a' ? '' : `agreement ${S.A.confidence.grade}`}</span></span>
    <span class="at mono" id="tl-at">${picked ? fmtDayHM(S.cursorT, off) : 'hover or click an hour'}</span>
    <span class="row" style="gap:6px">
      <span class="seg" role="group" aria-label="Range">${[[24, '24 h'], [72, '3 d'], [168, '7 d']].map(([v, l]) => html`<button data-act="range" data-arg="${v}" aria-pressed="${S.range === v}">${l}</button>`)}</span>
      <button class="btn sm" data-act="now" ${picked ? '' : 'disabled'}>NOW</button></span></div>`;
  const w = Math.floor(el.clientWidth - 24) || 600;
  const r = timelineSVG(S, w);
  el._g = r;
  setHTML(el, html`${head}<div id="tl-svg">${raw(r.svg)}</div>`);
}

/** Wire pointer interaction once. `act(name,arg)` is the app's action dispatcher. */
export function mountTimeline(el, S, act) {
  const timeAt = (ev) => {
    const g = el._g; const svg = el.querySelector('#tl-svg svg');
    if (!g || !svg) return null;
    const rect = svg.getBoundingClientRect();
    const x = ((ev.clientX - rect.left) / rect.width) * (g.pw + LAB + 6) - LAB;
    if (x < 0 || x > g.pw) return null;
    const t = g.t0 + (x / g.pw) * (g.t1 - g.t0);
    const A = S.A;
    const i = indexAt(A.rows, t);
    return i < 0 ? null : A.rows[i].t;
  };
  let down = false;
  el.addEventListener('pointerdown', (ev) => {
    const lab = ev.target.closest && ev.target.closest('[data-mission]');
    if (lab) { act('mission', lab.dataset.mission); return; }
    if (!ev.target.closest('#tl-svg')) return;
    const t = timeAt(ev);
    if (t !== null) { down = true; el.setPointerCapture?.(ev.pointerId); act('cursor', t); }
  });
  el.addEventListener('pointermove', (ev) => {
    const t = timeAt(ev);
    const at = el.querySelector('#tl-at');
    if (t === null || !at || !S.A) return;
    if (down) { if (t !== S.cursorT) act('cursor', t); return; }
    const i = indexAt(S.A.rows, t);
    at.textContent = `${fmtDayHM(t, S.A.utcOffset)} · ${MISSIONS.map((m) => `${m.label} ${LEVELS[S.A.missions[m.id].hourly[i].level]}`).join(' · ')}`;
  });
  const up = () => { down = false; };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
}
