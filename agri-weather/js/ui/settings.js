// Settings drawer. Inputs are shown in the operator's unit system and converted back to SI on save; untouched inputs are never
// rewritten, so a Save cannot silently change a limit through unit round-off. Every value passes through sanitize() afterwards,
// and anything it rejects is reported instead of being dropped silently.
import { html, raw, setHTML, $ } from './dom.js';
import { conv, unitLabel } from '../core/units.js';
import { sanitize } from '../core/config.js';
import { CROPS, SOILS, PRODUCTS } from '../core/crops.js';
import { isNum } from '../core/stats.js';
import { ICON } from './icons.js';
import { pingEdge } from '../edge.js';
import { toast, confirmDialog } from './dialog.js';

const getp = (o, p) => p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
const setp = (o, p, v) => { const ks = p.split('.'); let c = o; for (let i = 0; i < ks.length - 1; i++) c = c[ks[i]]; c[ks[ks.length - 1]] = v; };

export function toSI(sys, kind, x) {
  if (!kind) return x;
  if (kind === 'temp') return sys === 'imperial' ? ((x - 32) * 5) / 9 : x;
  if (kind === 'dtemp') return sys === 'imperial' ? (x * 5) / 9 : x;
  return x / conv(sys, kind, 1);
}
const show = (sys, kind, v) => (isNum(v) ? String(Number((kind ? conv(sys, kind, v) : v).toFixed(kind ? 2 : 5))) : '');

const N = (path, label, kind, unit, o = {}) => ({ path, label, kind, unit, type: 'num', ...o });
const GROUPS = (sys) => [
  ['location', 'Location and display', [
    N('location.lat', 'Latitude', null, '°'), N('location.lon', 'Longitude', null, '°'),
    { path: 'units', label: 'Units', type: 'select', options: [['metric', 'Metric'], ['imperial', 'Imperial'], ['knots', 'Knots']] },
    { path: 'theme', label: 'Theme', type: 'select', options: [['night', 'Night'], ['sun', 'Sunlight'], ['red', 'Red night vision'], ['auto', 'Auto']] },
    { path: 'audio', label: 'Alert sounds', type: 'check' },
  ]],
  ['vehicle', 'Vehicle limits (caution / stop)', [
    { path: 'vehicle.name', label: 'Vehicle name', type: 'text' },
    N('vehicle.windCaution', 'Wind: caution', 'speed', unitLabel(sys, 'speed')), N('vehicle.windStop', 'Wind: stop', 'speed', unitLabel(sys, 'speed')),
    N('vehicle.gustCaution', 'Gust: caution', 'speed', unitLabel(sys, 'speed')), N('vehicle.gustStop', 'Gust: stop', 'speed', unitLabel(sys, 'speed')),
    N('vehicle.rainCaution', 'Rain rate: caution', 'rate', unitLabel(sys, 'rate')), N('vehicle.rainStop', 'Rain rate: stop', 'rate', unitLabel(sys, 'rate')),
    N('vehicle.tAmbCaution', 'Heat: caution', 'temp', unitLabel(sys, 'temp')), N('vehicle.tAmbStop', 'Heat: stop', 'temp', unitLabel(sys, 'temp')),
    N('vehicle.tColdCaution', 'Cold: caution', 'temp', unitLabel(sys, 'temp')), N('vehicle.tColdStop', 'Cold: stop', 'temp', unitLabel(sys, 'temp')),
    N('vehicle.visCaution', 'Visibility: caution', 'dist', unitLabel(sys, 'dist')), N('vehicle.visStop', 'Visibility: stop', 'dist', unitLabel(sys, 'dist')),
    N('vehicle.trafCaution', 'Trafficability: caution', null, '0–100'), N('vehicle.trafStop', 'Trafficability: stop', null, '0–100'),
    N('vehicle.massKg', 'Mass', null, 'kg'), N('vehicle.groundPressureKpa', 'Ground pressure', null, 'kPa'),
    N('vehicle.speedMs', 'Working speed', 'speed', unitLabel(sys, 'speed')),
    N('vehicle.headingDeg', 'Heading (blank = unknown)', null, '° from N', { nullable: true, hint: 'Needed for sun glare and head/cross wind. Leave empty if the rover turns around often.' }),
    { path: 'vehicle.camNav', label: 'Camera navigation', type: 'check', hint: 'Adds visibility, glare and darkness rules.' },
    { path: 'vehicle.nightOps', label: 'Night operations equipped', type: 'check', hint: 'When off, darkness is a CAUTION for camera-navigated vehicles.' },
  ]],
  ['battery', 'Battery, solar and loads', [
    N('battery.capWh', 'Battery capacity', null, 'Wh'), N('battery.reservePct', 'Reserve', null, '%'),
    N('battery.tCaution', 'Battery temp: caution', 'temp', unitLabel(sys, 'temp')), N('battery.tStop', 'Battery temp: stop', 'temp', unitLabel(sys, 'temp')),
    N('panel.areaM2', 'Panel area', null, 'm²'), N('panel.eff', 'Panel efficiency', null, '0–1', { hint: 'e.g. 0.20 for 20 %.' }), N('panel.tiltDeg', 'Panel tilt', null, '°'), N('panel.azDeg', 'Panel azimuth', null, '° (0 = south)'),
    N('loads.hotelW', 'Hotel load (always on)', null, 'W'), N('loads.scoutW', 'Scouting load', null, 'W'), N('loads.sprayW', 'Spraying load', null, 'W'), N('loads.seedW', 'Seeding load', null, 'W'), N('loads.sampleW', 'Sampling load', null, 'W'),
    N('mission_h.scout', 'Scout duration', null, 'h'), N('mission_h.spray', 'Spray duration', null, 'h'), N('mission_h.seed', 'Seed duration', null, 'h'), N('mission_h.sample', 'Sample duration', null, 'h'),
  ]],
  ['crop', 'Crop, soil and product', [
    { path: 'crop.id', label: 'Crop', type: 'select', options: Object.entries(CROPS).map(([k, v]) => [k, v.name]) },
    { path: 'crop.sowDate', label: 'Sowing date', type: 'date' },
    N('crop.tbase', 'GDD base temp (override)', 'temp', unitLabel(sys, 'temp'), { nullable: true }), N('crop.gddMat', 'GDD to maturity (override)', null, '°C·d', { nullable: true }),
    N('crop.frostCrit', 'Frost critical (override)', 'temp', unitLabel(sys, 'temp'), { nullable: true }), N('crop.heatC', 'Heat threshold (override)', 'temp', unitLabel(sys, 'temp'), { nullable: true }),
    N('crop.soilTempMin', 'Min soil temp to seed (override)', 'temp', unitLabel(sys, 'temp'), { nullable: true }),
    { path: 'soil.id', label: 'Soil type', type: 'select', options: Object.entries(SOILS).map(([k, v]) => [k, v.name]) },
    { path: 'soil.irrigStartDate', label: 'Water balance start (full profile)', type: 'date', hint: 'Date the root zone was last at field capacity. Blank = 14 days ago.' },
    { path: 'product.id', label: 'Spray product profile', type: 'select', options: Object.entries(PRODUCTS).map(([k, v]) => [k, v.name]) },
    N('product.rainfastH', 'Rain-fast time (override)', null, 'h', { nullable: true }),
  ]],
  ['edge', 'Rover edge service', [
    { path: 'edge.url', label: 'Service URL', type: 'text', hint: 'e.g. http://192.168.1.20:8787. Leave empty to run standalone.' },
    { path: 'edge.token', label: 'Access token', type: 'password' },
  ]],
];

export function openSettings(S, onApply, section) {
  const host = $('#overlay');
  const sys = S.cfg.units;
  const groups = GROUPS(sys);
  const prev = document.activeElement;
  const wrap = document.createElement('div');
  host.appendChild(wrap);
  const field = (f) => {
    const id = `st-${f.path.replace(/\./g, '-')}`;
    const v = getp(S.cfg, f.path);
    if (f.type === 'check') return html`<div class="fld"><label for="${id}">${f.label}</label><input type="checkbox" id="${id}" data-path="${f.path}" ${v ? 'checked' : ''}>${f.hint ? html`<span class="hint">${f.hint}</span>` : ''}</div>`;
    if (f.type === 'select') return html`<div class="fld"><label for="${id}">${f.label}</label><select class="inp" id="${id}" data-path="${f.path}">${f.options.map(([k, l]) => html`<option value="${k}" ${v === k ? 'selected' : ''}>${l}</option>`)}</select></div>`;
    if (f.type === 'num') {
      const sv = show(sys, f.kind, v);
      return html`<div class="fld"><label for="${id}">${f.label} <span class="faint">${f.unit}</span></label><input class="inp" id="${id}" data-path="${f.path}" data-kind="${f.kind ?? ''}" data-init="${sv}" data-nullable="${f.nullable ? 1 : 0}" inputmode="decimal" value="${sv}" ${f.nullable ? 'placeholder="default"' : ''}>${f.hint ? html`<span class="hint">${f.hint}</span>` : ''}</div>`;
    }
    return html`<div class="fld"><label for="${id}">${f.label}</label><input class="inp" id="${id}" data-path="${f.path}" data-init="${v ?? ''}" type="${f.type === 'date' ? 'date' : f.type === 'password' ? 'password' : 'text'}" value="${v ?? ''}" ${f.type === 'text' || f.type === 'password' ? 'style="font-family:var(--font-ui)" autocomplete="off"' : ''}>${f.hint ? html`<span class="hint">${f.hint}</span>` : ''}</div>`;
  };
  setHTML(wrap, html`<div class="scrim" data-s="close"></div><aside class="drawer" role="dialog" aria-modal="true" aria-label="Settings">
    <header><h2>Settings</h2><button class="btn iconbtn" data-s="close" aria-label="Close settings">${raw(ICON.close)}</button></header>
    <div class="body">${groups.map(([id, title, fs]) => html`<fieldset id="grp-${id}"><legend>${title}</legend>${fs.map(field)}${id === 'edge' ? html`<div class="row"><button class="btn sm" data-s="test">Test connection</button><span id="edge-test" class="muted"></span></div>` : ''}</fieldset>`)}
      <fieldset><legend>Data</legend><div class="row"><button class="btn sm" data-s="export">Export settings</button><button class="btn sm" data-s="import">Import settings</button><button class="btn sm danger" data-s="reset">Erase all local data</button><input type="file" accept="application/json" id="st-file" hidden></div></fieldset></div>
    <footer><button class="btn" data-s="close">Cancel</button><button class="btn primary" data-s="save">Save</button></footer></aside>`);
  const close = () => { wrap.remove(); if (prev && prev.focus) prev.focus(); };
  const root = wrap.querySelector('.drawer');
  if (section) wrap.querySelector(`#grp-${section}`)?.scrollIntoView({ block: 'start' });
  root.querySelector('input,select')?.focus();

  function collect() {
    const next = JSON.parse(JSON.stringify(S.cfg));
    const changed = [];
    for (const el of root.querySelectorAll('[data-path]')) {
      const path = el.dataset.path;
      if (el.type === 'checkbox') { if (getp(next, path) !== el.checked) { setp(next, path, el.checked); changed.push(path); } continue; }
      if ('init' in el.dataset) {
        if (el.value === el.dataset.init) continue;
        if (el.dataset.nullable === '1' && el.value.trim() === '') { setp(next, path, null); changed.push(path); continue; }
        if (el.classList.contains('inp') && el.dataset.kind !== undefined && el.getAttribute('inputmode') === 'decimal') {
          const x = Number(el.value.replace(',', '.'));
          if (!Number.isFinite(x)) { toast(`"${el.value}" is not a number`, 1); return null; }
          setp(next, path, toSI(sys, el.dataset.kind || null, x)); changed.push(path); continue;
        }
        setp(next, path, el.value); changed.push(path);
      } else if (getp(next, path) !== el.value) { setp(next, path, el.value); changed.push(path); }
    }
    return { next, changed };
  }
  root.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') close(); });
  wrap.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-s]'); if (!b) return;
    const a = b.dataset.s;
    if (a === 'close') close();
    else if (a === 'save') {
      const c = collect(); if (!c) return;
      const clean = sanitize(c.next);
      const rejected = c.changed.filter((p) => {
        const want = getp(c.next, p); const got = getp(clean, p);
        return typeof want === 'number' ? !(isNum(got) && Math.abs(got - want) < 1e-9) : want !== got && !(want === '' && got === '');
      });
      if (rejected.length) toast(`Ignored (invalid or out of range): ${rejected.map((p) => p.split('.').pop()).join(', ')}`, 1, 7000);
      close();
      onApply(clean, c.changed.filter((p) => !rejected.includes(p)));
    } else if (a === 'test') {
      const out = wrap.querySelector('#edge-test');
      const url = wrap.querySelector('[data-path="edge.url"]').value.trim().replace(/\/+$/, '');
      if (!/^https?:\/\//.test(url)) { out.textContent = 'Enter an http(s) URL first'; return; }
      out.textContent = 'testing…';
      try { const j = await pingEdge({ edge: { url, token: wrap.querySelector('[data-path="edge.token"]').value } }); out.textContent = `OK · ${j.service ?? 'edge'} ${j.version ?? ''}`; } catch (e) { out.textContent = `Failed: ${e.message}`; }
    } else if (a === 'export') {
      const { download } = await import('./briefing.js');
      const safe = JSON.parse(JSON.stringify(S.cfg)); safe.edge.token = '';
      download('agrowx-settings.json', JSON.stringify(safe, null, 2), 'application/json');
    } else if (a === 'import') wrap.querySelector('#st-file').click();
    else if (a === 'reset') {
      if (await confirmDialog('Erase all local data?', 'Settings, fields, decision log, learned sensor bias and cached weather will be removed from this device.', { ok: 'Erase', danger: true })) { close(); onApply(null, ['reset']); }
    }
  });
  wrap.querySelector('#st-file').addEventListener('change', async (ev) => {
    const f = ev.target.files[0]; if (!f) return;
    try {
      if (f.size > 1e6) throw new Error('file too large');
      const j = JSON.parse(await f.text());
      close(); onApply(sanitize(j), ['import']);
    } catch (e) { toast(`Import failed: ${e.message}`, 2); }
  });
}
