// Leaflet map: basemaps, RainViewer radar loop, rover marker with wind arrow, field polygons, field drawing and location picking.
// Leaflet (BSD-2) is loaded as a classic script and exposed as the global `L`.
import { html, setHTML, $ } from './dom.js';
import { ICON } from './icons.js';
import { raw } from './dom.js';
import { fmtHM } from '../core/timefmt.js';
import { fmtU, fmt, unitLabel, compass16 } from '../core/units.js';
import { isNum } from '../core/stats.js';
import { createWxLayer, WX_VARS } from './wxlayer.js';
import { getProbe } from '../api/wxgrid.js';

// Keyless, CORS-enabled tile sources. (CARTO's dark_all now answers "API KEY REQUIRED" tiles, so the dark base is Esri's Dark Gray canvas.)
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const BASES = {
  dark: { label: 'Dark', url: `${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, o: { maxNativeZoom: 16, maxZoom: 19, attribution: 'Tiles © Esri, HERE, Garmin, © OpenStreetMap contributors' }, labels: `${ESRI}/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}` },
  sat: { label: 'Satellite', url: `${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`, o: { maxNativeZoom: 19, maxZoom: 19, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' } },
  topo: { label: 'Terrain', url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', o: { subdomains: 'abc', maxNativeZoom: 17, maxZoom: 19, attribution: '© OpenStreetMap contributors, SRTM · style © OpenTopoMap (CC-BY-SA)' } },
  osm: { label: 'Streets', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', o: { maxZoom: 19, attribution: '© OpenStreetMap contributors' } },
};

export function createMap(el, S, act) {
  if (typeof L === 'undefined') { setHTML(el, html`<div class="empty" style="margin:20px">Map library failed to load. Verdicts are unaffected.</div>`); return { update() {}, resize() {} }; }
  const map = L.map(el, { zoomControl: true, attributionControl: true, worldCopyJump: true, zoomSnap: 0.5 }).setView([S.cfg.location.lat, S.cfg.location.lon], 10);
  let baseKey = 'dark';
  let base = null; let labels = null;
  const setBase = (k) => {
    baseKey = k;
    if (base) map.removeLayer(base);
    if (labels) { map.removeLayer(labels); labels = null; }
    base = L.tileLayer(BASES[k].url, BASES[k].o).addTo(map); base.bringToBack(); S.baseKey = k;
    if (BASES[k].labels) labels = L.tileLayer(BASES[k].labels, { ...BASES[k].o, attribution: '', zIndex: 4, pane: 'overlayPane' }).addTo(map);
    draw();
  };
  const wx = createWxLayer(map, S, act);
  wx.onChange(() => renderControls());

  // ---- radar ----
  const radar = { on: false, frames: [], idx: 0, layer: null, timer: null, host: '', playing: true, loadedAt: 0 };
  async function loadRadar() {
    const res = await fetch('https://api.rainviewer.com/public/weather-maps.json', { cache: 'no-store' });
    if (!res.ok) throw new Error(`RainViewer HTTP ${res.status}`);
    const j = await res.json();
    radar.host = j.host || 'https://tilecache.rainviewer.com';
    radar.frames = [...(j.radar?.past ?? []), ...(j.radar?.nowcast ?? [])].filter((f) => f && f.path && isNum(f.time));
    radar.nowcastFrom = (j.radar?.past ?? []).length;
    if (!radar.frames.length) throw new Error('No radar frames');
    radar.idx = Math.max(0, (j.radar?.past ?? []).length - 1);
    radar.loadedAt = Date.now();
  }
  const frameURL = (f) => `${radar.host}${f.path}/256/{z}/{x}/{y}/2/1_1.png`;
  function showFrame(i) {
    radar.idx = (i + radar.frames.length) % radar.frames.length;
    const f = radar.frames[radar.idx];
    if (!radar.layer) radar.layer = L.tileLayer(frameURL(f), { opacity: 0.65, maxNativeZoom: 7, maxZoom: 19, attribution: 'Radar © RainViewer', zIndex: 5 }).addTo(map);
    else radar.layer.setUrl(frameURL(f));
    draw();
  }
  function play() {
    clearInterval(radar.timer);
    if (!radar.on || !radar.playing || radar.frames.length < 2) return;
    radar.timer = setInterval(() => showFrame(radar.idx + 1), 700);
  }
  async function setRadar(on) {
    radar.on = on;
    if (!on) { clearInterval(radar.timer); if (radar.layer) { map.removeLayer(radar.layer); radar.layer = null; } draw(); return; }
    try { await loadRadar(); showFrame(radar.idx); play(); } catch (e) { radar.on = false; act('toast', `Radar unavailable: ${e.message}`); draw(); }
  }

  // ---- overlays ----
  const roverLayer = L.layerGroup().addTo(map);
  const zoneLayer = L.layerGroup().addTo(map);
  const drawLayer = L.layerGroup().addTo(map);
  let drawing = null; // array of [lat, lon] while drawing a field
  let picking = false;
  let followed = `${S.cfg.location.lat},${S.cfg.location.lon}`;

  function roverIcon() {
    const A = S.A; const n = A?.now;
    const sys = S.cfg.units;
    const dir = isNum(n?.wdir) ? (n.wdir + 180) % 360 : null;
    const sp = n?.w10 ?? 0;
    const len = Math.max(14, Math.min(36, 14 + sp * 2.2));
    const arrow = dir === null ? '' : `<g transform="rotate(${dir.toFixed(0)} 42 42)"><line x1="42" y1="${42 + 4}" x2="42" y2="${42 - len}" stroke="var(--caution)" stroke-width="3" stroke-linecap="round"/><path d="M42 ${42 - len - 7} l-6 10 h12z" fill="var(--caution)"/></g>`;
    const head = isNum(S.cfg.vehicle.headingDeg) ? `<g transform="rotate(${S.cfg.vehicle.headingDeg} 42 42)"><path d="M42 30 v-8" stroke="var(--text)" stroke-width="2.5" stroke-linecap="round"/></g>` : '';
    const lv = A ? A.missions[S.cfg.mission].level : 3;
    const col = ['var(--go)', 'var(--caution)', 'var(--nogo)', 'var(--faint)'][lv];
    const label = n ? `${fmtU(sys, 'speed', n.w10)} ${compass16(n.wdir)}` : '';
    return L.divIcon({ className: 'rover-ico', iconSize: [84, 84], iconAnchor: [42, 42], html: `<svg viewBox="0 0 84 84" width="84" height="84">${arrow}<circle cx="42" cy="42" r="10" fill="${col}" stroke="#000" stroke-opacity=".6" stroke-width="2"/>${head}</svg><span class="wlab">${label}</span>` });
  }

  function draw() {
    roverLayer.clearLayers();
    const { lat, lon, name } = S.cfg.location;
    L.marker([lat, lon], { icon: roverIcon(), keyboard: false, title: name }).addTo(roverLayer);
    zoneLayer.clearLayers();
    for (const z of S.cfg.zones) {
      const active = z.id === S.cfg.activeZone;
      const style = { color: active ? 'var(--accent)' : '#8aa0b2', weight: active ? 3 : 2, fillOpacity: active ? 0.18 : 0.1 };
      const c = z.poly.length >= 3 ? L.polygon(z.poly, style) : L.circleMarker([z.lat, z.lon], { radius: 7, ...style });
      c.bindTooltip(z.name, { sticky: true });
      c.on('click', () => { if (!drawing && !picking) act('zone', z.id); });
      c.addTo(zoneLayer);
    }
    drawLayer.clearLayers();
    if (drawing && drawing.length) {
      L.polyline(drawing, { color: 'var(--caution)', weight: 3, dashArray: '6 4' }).addTo(drawLayer);
      drawing.forEach((p) => L.circleMarker(p, { radius: 4, color: 'var(--caution)', fillOpacity: 1 }).addTo(drawLayer));
    }
    renderControls();
  }

  // ---- controls ----
  function wxStatus() {
    const w = wx.state();
    if (w.v === 'off') return '';
    const msg = w.hint || w.error;
    const lab = wx.label();
    return html`<div class="mapctl br"><div class="radarbar wxbar" role="status">${w.loading ? html`<span class="spin" aria-hidden="true"></span>` : ''}<span>${msg || (w.loading && !lab ? 'Loading weather field…' : lab)}</span>${!w.loading && w.error ? html`<button class="btn sm" data-map="wxretry">Retry</button>` : ''}</div></div>`;
  }
  const ctl = $('#mapctl');
  function renderControls() {
    if (!ctl) return;
    const A = S.A;
    const f = radar.frames[radar.idx];
    const isNow = f && radar.idx >= (radar.nowcastFrom ?? 1e9);
    setHTML(ctl, html`
      <div class="mapctl tl"><div class="seg" role="group" aria-label="Basemap">${Object.entries(BASES).map(([k, b]) => html`<button data-map="base" data-arg="${k}" aria-pressed="${baseKey === k}">${b.label}</button>`)}</div></div>
      <div class="mapctl tl2"><div class="seg" role="group" aria-label="Weather field">${WX_VARS.map(([k, l]) => html`<button data-map="wx" data-arg="${k}" aria-pressed="${wx.state().v === k}">${l}</button>`)}</div></div>
      ${wxStatus()}
      <div class="mapctl tr">
        <button class="btn iconbtn" data-map="radar" aria-pressed="${radar.on}" title="Radar (RainViewer)" aria-label="Toggle radar" style="${radar.on ? 'border-color:var(--accent);color:var(--accent)' : ''}">${raw(ICON.radar)}</button>
        <button class="btn iconbtn" data-map="locate" title="Use my position" aria-label="Use my position">${raw(ICON.locate)}</button>
        <button class="btn iconbtn" data-map="pick" title="Pick location on map" aria-label="Pick location" style="${picking ? 'border-color:var(--caution);color:var(--caution)' : ''}">${raw(ICON.layers)}</button>
        <button class="btn iconbtn" data-map="draw" title="Draw a field" aria-label="Draw a field" style="${drawing ? 'border-color:var(--caution);color:var(--caution)' : ''}">${raw(ICON.polygon)}</button></div>
      ${radar.on && radar.frames.length ? html`<div class="mapctl bl"><div class="radarbar"><button class="btn sm" data-map="play" aria-label="${radar.playing ? 'Pause' : 'Play'}">${radar.playing ? '❚❚' : '▶'}</button>
        <input type="range" min="0" max="${radar.frames.length - 1}" value="${radar.idx}" data-map="scrub" aria-label="Radar frame">
        <span>${f ? fmtHM(f.time, A ? A.utcOffset : 0) : ''}${isNow ? ' fcst' : ''}</span><span class="legend" title="light → heavy"></span></div></div>` : ''}
      ${drawing ? html`<div class="mapctl bl" style="bottom:56px"><div class="radarbar"><span>Click the map to add corners (${drawing.length})</span><button class="btn sm primary" data-map="finish" ${drawing.length >= 3 ? '' : 'disabled'}>Finish</button><button class="btn sm" data-map="cancel">Cancel</button></div></div>` : ''}
      ${picking ? html`<div class="mapctl bl" style="bottom:56px"><div class="radarbar"><span>Click the map to set the rover location</span><button class="btn sm" data-map="cancel">Cancel</button></div></div>` : ''}`);
  }
  ctl?.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-map]'); if (!b) return;
    const a = b.dataset.map;
    if (a === 'base') setBase(b.dataset.arg);
    else if (a === 'radar') setRadar(!radar.on);
    else if (a === 'wx') { const v = b.dataset.arg; wx.setVar(v); renderControls(); }
    else if (a === 'wxretry') wx.reload();
    else if (a === 'play') { radar.playing = !radar.playing; play(); draw(); }
    else if (a === 'locate') {
      if (!navigator.geolocation) { act('toast', 'Geolocation is not available'); return; }
      navigator.geolocation.getCurrentPosition((p) => act('setLocation', { lat: +p.coords.latitude.toFixed(5), lon: +p.coords.longitude.toFixed(5), name: 'My position' }), (e) => act('toast', `Position unavailable: ${e.message}`), { enableHighAccuracy: true, timeout: 10000 });
    } else if (a === 'pick') { picking = !picking; drawing = null; draw(); }
    else if (a === 'draw') { drawing = drawing ? null : []; picking = false; draw(); }
    else if (a === 'cancel') { drawing = null; picking = false; draw(); }
    else if (a === 'finish') {
      if (drawing && drawing.length >= 3) { const poly = drawing.slice(); drawing = null; draw(); act('addZone', poly); }
    }
  });
  ctl?.addEventListener('input', (ev) => {
    const b = ev.target.closest('[data-map="scrub"]'); if (!b) return;
    radar.playing = false; clearInterval(radar.timer); showFrame(Number(b.value));
  });
  map.on('click', (e) => {
    const p = [Number(e.latlng.lat.toFixed(5)), Number(e.latlng.lng.toFixed(5))];
    if (drawing) { drawing.push(p); draw(); }
    else if (picking) { picking = false; draw(); act('setLocation', { lat: p[0], lon: p[1], name: '' }); }
    else probe(e.latlng);
  });
  async function probe(ll) {
    const lat = +ll.lat.toFixed(4); const lon = +ll.lng.toFixed(4);
    const pop = L.popup({ className: 'wxpop', maxWidth: 260 }).setLatLng(ll).setContent('<div class="wxp">Reading model…</div>').openOn(map);
    try {
      const c = await getProbe(lat, lon); const sys = S.cfg.units; const u = (k) => unitLabel(sys, k);
      const row = (l, v) => `<tr><td>${l}</td><td>${v}</td></tr>`;
      pop.setContent(`<div class="wxp"><b>${lat.toFixed(3)}, ${lon.toFixed(3)}</b><table>
        ${row('Temp', `${fmt(sys, 'temp', c.t2, 1)} ${u('temp')}`)}${row('Wind', `${fmt(sys, 'speed', c.w, 0)} ${u('speed')} ${compass16(c.wd)}`)}
        ${row('Gust', `${fmt(sys, 'speed', c.gust, 0)} ${u('speed')}`)}${row('Rain', `${fmt(sys, 'rate', c.pr, 1)} ${u('rate')}`)}
        ${row('Cloud', isNum(c.cloud) ? `${Math.round(c.cloud)}%` : '–')}${row('RH', isNum(c.rh) ? `${Math.round(c.rh)}%` : '–')}</table>
        <button class="btn sm primary" data-use="1">Use as rover location</button></div>`);
      pop.getElement()?.querySelector('[data-use]')?.addEventListener('click', () => { map.closePopup(); act('setLocation', { lat, lon, name: '' }); });
    } catch (err) { pop.setContent(`<div class="wxp">Reading unavailable: ${String(err.message).replace(/[<>&]/g, '')}</div>`); }
  }
  map.on('contextmenu', (e) => { act('setLocation', { lat: +e.latlng.lat.toFixed(5), lon: +e.latlng.lng.toFixed(5), name: '' }); });

  new ResizeObserver(() => map.invalidateSize()).observe(el);
  setBase('dark');
  wx.setVar('wind');

  return {
    update() {
      const key = `${S.cfg.location.lat},${S.cfg.location.lon}`;
      if (key !== followed) { followed = key; map.setView([S.cfg.location.lat, S.cfg.location.lon], Math.max(map.getZoom(), 12)); }
      draw(); wx.refresh();
    },
    fit(poly) { if (poly && poly.length) map.fitBounds(L.latLngBounds(poly), { maxZoom: 17, padding: [30, 30] }); },
    resize() { map.invalidateSize(); },
    setBase,
  };
}
