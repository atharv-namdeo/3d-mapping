// Minimal SVG time-series charts: lines, bars, steps, areas, percentile bands, threshold lines, night shading,
// a "now" marker and a shared cursor. Single y-axis by design (easier to read under stress).
import { esc } from './dom.js';
import { fmtHM, fmtDay } from '../core/timefmt.js';

const M = { l: 38, r: 8, t: 16, b: 20 };
let uid = 0;

export function niceScale(min, max, n = 4) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1, step: 0.25 };
  if (max - min < 1e-9) { max = min + 1; }
  const raw = (max - min) / n;
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  return { min: Math.floor(min / step) * step, max: Math.ceil(max / step) * step, step };
}

function xTicks(t0, t1, off) {
  const span = t1 - t0;
  const step = span <= 30 * 3600 ? 3 * 3600 : span <= 60 * 3600 ? 6 * 3600 : span <= 5 * 86400 ? 12 * 3600 : 86400;
  const out = [];
  const first = Math.ceil((t0 + off) / step) * step - off;
  for (let t = first; t <= t1; t += step) out.push(t);
  return out;
}

/** Build the SVG markup for a chart. */
export function chartSVG(w, spec) {
  const h = spec.h ?? 160;
  const off = spec.off ?? 0;
  const pw = Math.max(40, w - M.l - M.r);
  const ph = h - M.t - M.b;
  const { t0, t1 } = spec;
  const X = (t) => M.l + ((t - t0) / (t1 - t0)) * pw;

  // y domain
  let lo = spec.y?.min;
  let hi = spec.y?.max;
  if (lo === undefined || hi === undefined) {
    let mn = Infinity; let mx = -Infinity;
    const eat = (v) => { if (Number.isFinite(v)) { if (v < mn) mn = v; if (v > mx) mx = v; } };
    for (const s of spec.series ?? []) for (const [t, v] of s.data) if (t >= t0 && t <= t1) eat(v);
    for (const b of spec.bands ?? []) b.t.forEach((t, i) => { if (t >= t0 && t <= t1) { eat(b.lo[i]); eat(b.hi[i]); } });
    for (const l of spec.lines ?? []) if (spec.y?.includeLines !== false) eat(l.y);
    if (!Number.isFinite(mn)) { mn = 0; mx = 1; }
    if (spec.y?.zero) mn = Math.min(mn, 0);
    const sc = niceScale(mn, mx, 4);
    lo = lo ?? sc.min; hi = hi ?? sc.max;
  }
  if (hi - lo < 1e-9) hi = lo + 1;
  const sc = niceScale(lo, hi, 4);
  const step = spec.y?.step ?? sc.step;
  const Y = (v) => M.t + ph - ((v - lo) / (hi - lo)) * ph;
  const clip = `c${++uid}`;
  const fmtY = spec.yFmt ?? ((v) => (Math.abs(v) >= 100 ? v.toFixed(0) : Number(v.toFixed(2)).toString()));

  const g = [];
  g.push(`<defs><clipPath id="${clip}"><rect x="${M.l}" y="${M.t}" width="${pw}" height="${ph}"/></clipPath></defs>`);
  // night shading
  for (const [a, b] of spec.night ?? []) {
    const x0 = Math.max(M.l, X(a)); const x1 = Math.min(M.l + pw, X(b));
    if (x1 > x0) g.push(`<rect class="ch-night" x="${x0.toFixed(1)}" y="${M.t}" width="${(x1 - x0).toFixed(1)}" height="${ph}"/>`);
  }
  // horizontal grid + labels
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) {
    const y = Y(v);
    g.push(`<line class="ch-grid" x1="${M.l}" x2="${M.l + pw}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>`);
    g.push(`<text class="ch-ylab" x="${M.l - 5}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${esc(fmtY(v))}</text>`);
  }
  if (spec.unit) g.push(`<text class="ch-unit" x="${M.l - 5}" y="10" text-anchor="end">${esc(spec.unit)}</text>`);
  // x ticks
  for (const t of xTicks(t0, t1, off)) {
    const x = X(t);
    if (x < M.l - 1 || x > M.l + pw + 1) continue;
    const midnight = Math.round(t + off) % 86400 === 0;
    g.push(`<line class="ch-tick${midnight ? ' ch-tick-day' : ''}" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${M.t}" y2="${M.t + ph}"/>`);
    g.push(`<text class="ch-xlab${midnight ? ' ch-xlab-day' : ''}" x="${x.toFixed(1)}" y="${h - 6}" text-anchor="middle">${esc(midnight ? fmtDay(t, off) : fmtHM(t, off))}</text>`);
  }
  g.push(`<g clip-path="url(#${clip})">`);
  // horizontal bands
  for (const b of spec.hbands ?? []) {
    const ya = Y(Math.min(hi, b.y1)); const yb = Y(Math.max(lo, b.y0));
    g.push(`<rect x="${M.l}" y="${ya.toFixed(1)}" width="${pw}" height="${Math.max(0, yb - ya).toFixed(1)}" fill="${b.color}" opacity="${b.opacity ?? 0.12}"/>`);
  }
  // percentile bands
  for (const b of spec.bands ?? []) {
    const up = []; const dn = [];
    b.t.forEach((t, i) => { if (Number.isFinite(b.hi[i]) && Number.isFinite(b.lo[i])) { up.push(`${X(t).toFixed(1)},${Y(b.hi[i]).toFixed(1)}`); dn.push(`${X(t).toFixed(1)},${Y(b.lo[i]).toFixed(1)}`); } });
    if (up.length > 1) g.push(`<polygon points="${up.join(' ')} ${dn.reverse().join(' ')}" fill="${b.color}" opacity="${b.opacity ?? 0.2}"/>`);
  }
  // series
  const bw = (s) => {
    const d = s.data; if (d.length < 2) return 6;
    return Math.max(1.5, (Math.abs(X(d[1][0]) - X(d[0][0])) - 1.5));
  };
  for (const s of spec.series ?? []) {
    const pts = s.data.filter(([, v]) => Number.isFinite(v));
    if (!pts.length) continue;
    const col = s.color ?? 'var(--accent)';
    if (s.type === 'bar') {
      const w1 = bw(s); const base = Y(Math.max(lo, 0));
      for (const [t, v] of pts) {
        if (t < t0 - 3600 || t > t1) continue;
        const y = Y(v); const top = Math.min(y, base); const hh = Math.abs(base - y);
        if (hh < 0.4) continue;
        g.push(`<rect x="${(X(t) - w1 / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${w1.toFixed(1)}" height="${hh.toFixed(1)}" fill="${s.colorFn ? s.colorFn(v, t) : col}" opacity="${s.opacity ?? 0.85}"/>`);
      }
    } else {
      let d = '';
      let prev = null;
      for (const [t, v] of pts) {
        const x = X(t).toFixed(1); const y = Y(v).toFixed(1);
        if (s.type === 'step' && prev !== null) d += `L${x},${prev}`;
        d += `${d ? 'L' : 'M'}${x},${y}`;
        prev = y;
      }
      if (s.type === 'area') {
        const x0 = X(pts[0][0]).toFixed(1); const x1 = X(pts[pts.length - 1][0]).toFixed(1); const yb = Y(Math.max(lo, 0)).toFixed(1);
        g.push(`<path d="${d}L${x1},${yb}L${x0},${yb}Z" fill="${col}" opacity="${s.fillOpacity ?? 0.16}"/>`);
      }
      g.push(`<path d="${d}" fill="none" stroke="${col}" stroke-width="${s.width ?? 1.8}" ${s.dash ? `stroke-dasharray="${s.dash}"` : ''} stroke-linejoin="round" stroke-linecap="round" opacity="${s.opacity ?? 1}"/>`);
    }
  }
  g.push('</g>');
  // threshold lines
  for (const l of spec.lines ?? []) {
    if (l.y < lo || l.y > hi) continue;
    const y = Y(l.y);
    g.push(`<line x1="${M.l}" x2="${M.l + pw}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${l.color ?? 'var(--nogo)'}" stroke-dasharray="${l.dash ?? '5 4'}" stroke-width="1.2"/>`);
    if (l.label) g.push(`<text class="ch-limlab" x="${M.l + pw - 3}" y="${(y - 3).toFixed(1)}" text-anchor="end" fill="${l.color ?? 'var(--nogo)'}">${esc(l.label)}</text>`);
  }
  // now + cursor
  if (spec.nowT >= t0 && spec.nowT <= t1) g.push(`<line class="ch-now" x1="${X(spec.nowT).toFixed(1)}" x2="${X(spec.nowT).toFixed(1)}" y1="${M.t}" y2="${M.t + ph}"/>`);
  if (spec.cursorT !== null && spec.cursorT !== undefined && spec.cursorT >= t0 && spec.cursorT <= t1) g.push(`<line class="ch-cursor" x1="${X(spec.cursorT).toFixed(1)}" x2="${X(spec.cursorT).toFixed(1)}" y1="${M.t}" y2="${M.t + ph}"/>`);
  g.push(`<rect class="ch-hit" x="${M.l}" y="${M.t}" width="${pw}" height="${ph}" fill="transparent"/>`);
  return { svg: `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(spec.title ?? 'chart')}">${g.join('')}</svg>`, X, M, pw, ph, h, t0, t1 };
}

function nearest(data, t) {
  let lo = 0; let hi = data.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (data[m][0] <= t) lo = m; else hi = m; }
  return Math.abs(data[hi][0] - t) < Math.abs(data[lo][0] - t) ? hi : lo;
}

/** Render every `.chart[data-chart]` under root using specs[id]; keeps charts responsive and wires hover + click. */
export function hydrateCharts(root, specs, { onPick, getOff } = {}) {
  for (const el of root.querySelectorAll('.chart[data-chart]')) {
    const spec = specs[el.dataset.chart];
    if (!spec) continue;
    const tip = document.createElement('div');
    tip.className = 'ch-tip';
    tip.hidden = true;
    const draw = () => {
      const w = Math.floor(el.clientWidth);
      if (w < 60) return;
      const r = chartSVG(w, spec);
      el.querySelectorAll('svg').forEach((s) => s.remove());
      el.insertAdjacentHTML('afterbegin', r.svg);
      el._geom = r;
    };
    el.appendChild(tip);
    draw();
    const ro = new ResizeObserver(() => { draw(); });
    ro.observe(el);
    const timeAt = (ev) => {
      const g = el._geom; if (!g) return null;
      const rect = el.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      if (x < g.M.l || x > g.M.l + g.pw) return null;
      return g.t0 + ((x - g.M.l) / g.pw) * (g.t1 - g.t0);
    };
    el.addEventListener('pointermove', (ev) => {
      const t = timeAt(ev);
      if (t === null) { tip.hidden = true; return; }
      const rows = [];
      let tt = null;
      for (const s of spec.series ?? []) {
        if (!s.data.length || s.noTip) continue;
        const i = nearest(s.data, t);
        const [st, v] = s.data[i];
        tt = tt ?? st;
        if (Number.isFinite(v)) rows.push(`<span class="ch-tip-row"><i style="background:${s.color ?? 'var(--accent)'}"></i>${esc(s.label ?? '')} <b>${esc(s.fmt ? s.fmt(v) : Number(v.toFixed(2)))}</b></span>`);
      }
      if (tt === null) { tip.hidden = true; return; }
      const off = spec.off ?? 0;
      tip.innerHTML = `<div class="ch-tip-t">${esc(fmtDay(tt, off))} ${esc(fmtHM(tt, off))}</div>${rows.join('')}`;
      tip.hidden = false;
      const g = el._geom;
      const x = g.X(tt);
      tip.style.left = `${Math.min(Math.max(4, x + 10), el.clientWidth - 150)}px`;
      tip.style.top = '4px';
    });
    el.addEventListener('pointerleave', () => { tip.hidden = true; });
    if (onPick) el.addEventListener('click', (ev) => { const t = timeAt(ev); if (t !== null) onPick(t); });
  }
}
