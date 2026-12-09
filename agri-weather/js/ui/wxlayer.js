// Weather field on the map: real model values at a grid of points (Open-Meteo), drawn as wind arrows or value chips.
// Wind is coloured by the ROVER's own limits (green < caution < amber < stop < red) so the map reads in operational terms.
import { getGrid, gridAt } from '../api/wxgrid.js';
import { isNum, clamp } from '../core/stats.js';
import { fmt, unitLabel } from '../core/units.js';
import { fmtDay, fmtHM } from '../core/timefmt.js';

export const WX_VARS = [['off', 'Off'], ['wind', 'Wind'], ['temp', 'Temp'], ['rain', 'Rain'], ['cloud', 'Cloud'], ['rh', 'RH']];
const TITLE = { wind: 'Wind 10 m', temp: 'Air temperature', rain: 'Rain rate', cloud: 'Cloud cover', rh: 'Relative humidity' };
const MAX_ZOOM = 11; // beyond this the model grid (~10 km) is coarser than the view: the overlay would be a wall of identical numbers

const lvColor = (v, c, s) => (!isNum(v) ? '#7a8791' : v >= s ? '#ff5c39' : v >= c ? '#f0b429' : '#2fd6a3');
const hsl = (h, s, l) => `hsl(${Math.round(h)} ${s}% ${l}%)`;
const ARROW = (deg, len = 18) => `<svg viewBox="-12 -12 24 24" width="24" height="24"><g transform="rotate(${Math.round(deg)})"><line x1="0" y1="${len / 2 - 3}" x2="0" y2="${-len / 2}" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><path d="M0 ${-len / 2 - 5} l-5 8 h10z" fill="currentColor"/></g></svg>`;

/** One marker's { color, text, arrow? } for a variable. Pure: easy to test. */
export function styleFor(v, p, cfg) {
  const sys = cfg.units;
  if (v === 'wind') return { color: lvColor(p.w, cfg.vehicle.windCaution, cfg.vehicle.windStop), text: isNum(p.w) ? fmt(sys, 'speed', p.w, 0) : '–', arrow: isNum(p.wd) ? (p.wd + 180) % 360 : null };
  if (v === 'temp') return { color: isNum(p.t2) ? hsl(240 - 240 * clamp((p.t2 + 5) / 50, 0, 1), 70, 42) : '#7a8791', text: isNum(p.t2) ? fmt(sys, 'temp', p.t2, 0) : '–' };
  if (v === 'rain') return { color: !isNum(p.pr) || p.pr < 0.05 ? '#4a5560' : hsl(205, 85, clamp(52 - p.pr * 6, 25, 52)), text: !isNum(p.pr) ? '–' : p.pr < 0.05 ? '0' : fmt(sys, 'rate', p.pr, sys === 'imperial' ? 2 : 1) };
  if (v === 'cloud') return { color: isNum(p.cloud) ? hsl(210, 8, 22 + 38 * (p.cloud / 100)) : '#7a8791', text: isNum(p.cloud) ? `${Math.round(p.cloud)}%` : '–' };
  if (v === 'rh') return { color: isNum(p.rh) ? hsl(35 + 165 * (p.rh / 100), 65, 40) : '#7a8791', text: isNum(p.rh) ? `${Math.round(p.rh)}%` : '–' };
  return { color: '#7a8791', text: '' };
}

export function createWxLayer(map, S, act) {
  const group = L.layerGroup().addTo(map);
  const st = { v: 'wind', grid: null, key: '', loading: false, error: '', timer: null, gen: 0, hint: '' };
  const subscribers = [];
  const emit = () => subscribers.forEach((f) => f());

  function bounds() {
    const b = map.getBounds();
    // snap outward to 0.25° so small pans reuse the cached request
    const q = 0.25;
    return { south: Math.floor(b.getSouth() / q) * q, west: Math.floor(b.getWest() / q) * q, north: Math.ceil(b.getNorth() / q) * q, east: Math.ceil(b.getEast() / q) * q };
  }
  async function load() {
    if (st.v === 'off') return;
    if (map.getZoom() > MAX_ZOOM) { st.hint = 'Zoom out to see the regional weather field (model resolution ≈ 10 km).'; group.clearLayers(); emit(); return; }
    st.hint = '';
    const size = map.getSize();
    const cols = clamp(Math.round(size.x / 170), 3, 5); const rows = clamp(Math.round(size.y / 110), 2, 4);
    const b = bounds();
    const key = `${b.south},${b.west},${b.north},${b.east},${cols},${rows}`;
    if (key === st.key && st.grid) { render(); return; }
    const gen = ++st.gen;
    st.loading = true; st.error = ''; emit();
    try {
      const r = await getGrid(b, cols, rows);
      if (gen !== st.gen) return;
      st.grid = r.data; st.key = key; st.stale = r.stale;
      if (r.stale) st.error = 'Live request failed: showing cached values';
    } catch (e) {
      if (gen !== st.gen) return;
      st.error = /429|limit/i.test(e.message) ? 'Open-Meteo request limit reached; try again later' : `Weather field unavailable: ${e.message}`;
    }
    st.loading = false;
    render();
  }

  function render() {
    group.clearLayers();
    if (st.v === 'off' || !st.grid) { emit(); return; }
    const t = isNum(S.cursorT) ? S.cursorT : (S.A ? S.A.nowT : Math.floor(Date.now() / 1000));
    const g = gridAt(st.grid, t);
    st.at = g ? g.t : null;
    if (g) {
      const bnd = map.getBounds().pad(-0.04);
      for (const p of g.pts) {
        if (!bnd.contains([p.lat, p.lon])) continue;
        const s = styleFor(st.v, p, S.cfg);
        const html = `<div class="wxm" style="--c:${s.color};color:${s.color}">${s.arrow !== null && s.arrow !== undefined ? ARROW(s.arrow) : ''}<span class="wxv">${s.text}</span></div>`;
        L.marker([p.lat, p.lon], { icon: L.divIcon({ className: 'wxm-wrap', iconSize: [0, 0], html }), interactive: false, keyboard: false }).addTo(group);
      }
    }
    emit();
  }

  map.on('moveend', () => { if (st.v === 'off') return; clearTimeout(st.timer); st.timer = setTimeout(load, 700); });

  return {
    state: () => st,
    onChange: (f) => subscribers.push(f),
    setVar(v) { st.v = WX_VARS.some(([k]) => k === v) ? v : 'off'; if (st.v === 'off') { st.gen++; st.loading = false; st.hint = ''; group.clearLayers(); emit(); } else load(); },
    refresh: render,
    reload() { st.key = ''; return load(); },
    load,
    label() {
      if (st.v === 'off') return '';
      const when = st.at && S.A ? `${fmtDay(st.at, S.A.utcOffset)} ${fmtHM(st.at, S.A.utcOffset)}` : '';
      const u = st.v === 'wind' ? unitLabel(S.cfg.units, 'speed') : st.v === 'temp' ? unitLabel(S.cfg.units, 'temp') : st.v === 'rain' ? unitLabel(S.cfg.units, 'rate') : '';
      return `${TITLE[st.v]}${u ? ` (${u})` : ''}${when ? ` · ${when}` : ''}`;
    },
  };
}
