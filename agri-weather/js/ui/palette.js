// Command palette (Ctrl/Cmd+K): navigation, actions and place search (Open-Meteo geocoding).
import { html, setHTML, $, debounce } from './dom.js';
import { MISSIONS } from '../core/gates.js';
import { TABS } from './panels.js';
import { geocode } from '../api/openmeteo.js';

export function openPalette(S, act) {
  const host = $('#overlay');
  const prev = document.activeElement;
  const wrap = document.createElement('div');
  host.appendChild(wrap);
  const base = [
    ...MISSIONS.map((m, i) => ({ label: `Mission: ${m.long}`, hint: String(i + 1), run: () => act('mission', m.id) })),
    ...TABS.map(([id, l]) => ({ label: `Go to: ${l}`, hint: '', run: () => act('tab', id) })),
    { label: 'Refresh weather data', hint: 'R', run: () => act('refresh') },
    { label: 'Jump to now', hint: 'N', run: () => act('now') },
    { label: 'Cycle units', hint: 'U', run: () => act('units') },
    { label: 'Cycle theme', hint: 'T', run: () => act('theme') },
    { label: 'Open settings', hint: ',', run: () => act('settings') },
    { label: 'Show radar on map', hint: '', run: () => act('radar') },
    { label: S.sim ? 'Stop telemetry simulator' : 'Start telemetry simulator', hint: '', run: () => act(S.sim ? 'simstop' : 'simstart') },
    { label: 'Export forecast CSV', hint: '', run: () => act('exportForecast') },
    { label: 'Print briefing', hint: '', run: () => act('print') },
    { label: 'Keyboard shortcuts', hint: '?', run: () => act('help') },
    ...S.cfg.zones.map((z) => ({ label: `Field: ${z.name}`, hint: '', run: () => act('zone', z.id) })),
  ];
  let items = base; let sel = 0; let places = []; let q = '';
  const close = () => { wrap.remove(); if (prev && prev.focus) prev.focus(); };
  const draw = () => {
    const f = q.trim().toLowerCase();
    items = [...base.filter((i) => !f || i.label.toLowerCase().includes(f)), ...places.map((p) => ({ label: `Set location: ${p.name}`, hint: p.elevation ? `${Math.round(p.elevation)} m` : '', run: () => act('setLocation', { lat: p.lat, lon: p.lon, name: p.name }) }))];
    sel = Math.min(sel, Math.max(0, items.length - 1));
    setHTML($('#pal-list', wrap), html`${items.length ? items.slice(0, 40).map((it, i) => html`<li role="option" id="pal-${i}" aria-selected="${i === sel}" data-i="${i}"><span>${it.label}</span>${it.hint ? html`<kbd>${it.hint}</kbd>` : ''}</li>`) : html`<li class="muted">No matches. Type a place name to search.</li>`}`);
    $('#pal-in', wrap).setAttribute('aria-activedescendant', `pal-${sel}`);
  };
  setHTML(wrap, html`<div class="scrim" data-p="close"></div><div class="modal palette" style="top:12%" role="dialog" aria-modal="true" aria-label="Command palette">
    <input id="pal-in" role="combobox" aria-expanded="true" aria-controls="pal-list" placeholder="Type a command or a place name…" autocomplete="off" spellcheck="false"><ul id="pal-list" role="listbox"></ul></div>`);
  const input = $('#pal-in', wrap);
  const search = debounce(async () => {
    const term = q.trim();
    if (term.length < 3) { places = []; draw(); return; }
    try { places = (await geocode(term)).slice(0, 5); } catch { places = []; }
    if (q.trim() === term) draw();
  }, 350);
  input.addEventListener('input', () => { q = input.value; sel = 0; draw(); search(); });
  const run = (i) => { const it = items[i]; if (!it) return; close(); it.run(); };
  wrap.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { ev.preventDefault(); close(); }
    else if (ev.key === 'ArrowDown') { ev.preventDefault(); sel = Math.min(items.length - 1, sel + 1); draw(); $(`#pal-${sel}`, wrap)?.scrollIntoView({ block: 'nearest' }); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); sel = Math.max(0, sel - 1); draw(); $(`#pal-${sel}`, wrap)?.scrollIntoView({ block: 'nearest' }); }
    else if (ev.key === 'Enter') { ev.preventDefault(); run(sel); }
  });
  wrap.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-p="close"]')) close();
    const li = ev.target.closest('li[data-i]'); if (li) run(Number(li.dataset.i));
  });
  draw();
  input.focus();
}
