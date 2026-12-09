// Operator briefing text: a METAR-style one-liner, a print sheet and CSV exports. Everything is derived from the same analysis the UI shows.
import { html } from './dom.js';
import { isNum } from '../core/stats.js';
import { fmtZ, fmtDayHM, fmtDate, fmtHM, utcOffsetLabel } from '../core/timefmt.js';
import { fmtU, compass16 } from '../core/units.js';
import { LEVELS, MISSIONS } from '../core/gates.js';
import { fmtVal } from './fmtrule.js';

const r0 = (v) => (isNum(v) ? String(Math.round(v)) : '//');
const pad3 = (v) => (isNum(v) ? String(Math.round(v) % 360 || 360).padStart(3, '0') : '///');

/** e.g. "NASHIK 091038Z 17004G10MS T32/D11 RH29 QNH1011 CLD0% | SCOUT GO · SPRAY NOGO · SEED GO · SAMPLE GO | CONF MED" (SI units on purpose: it is a log line) */
export function briefLine(A, cfg) {
  const n = A.now;
  const place = (cfg.location.name.split(',')[0] || 'FIELD').toUpperCase().slice(0, 16);
  const wind = n ? `${pad3(n.wdir)}${String(Math.round(n.w10 ?? 0)).padStart(2, '0')}${isNum(n.gust) && n.gust - (n.w10 ?? 0) >= 2 ? `G${Math.round(n.gust)}` : ''}MS` : '///////MS';
  const wx = n ? `T${r0(n.t2)}/D${r0(n.td)} RH${r0(n.rh)} QNH${r0(n.pmsl)} CLD${r0(n.cloud)}%` : 'NO DATA';
  const ms = MISSIONS.map((m) => `${m.label.toUpperCase().replace(' ', '')} ${LEVELS[A.missions[m.id].level].replace('-', '')}`).join(' · ');
  return `${place} ${fmtZ(A.nowT)} ${wind} ${wx} | ${ms} | CONF ${(A.confidence.grade || 'n/a').toUpperCase()}${A.sample ? ' | SAMPLE DATA' : ''}${A.simulated ? ' | SIM TELEMETRY' : ''}`;
}

export function printSheet(A, cfg) {
  const off = A.utcOffset;
  const sys = cfg.units;
  const rows = MISSIONS.map((m) => {
    const x = A.missions[m.id];
    const w = x.windows[0];
    return html`<tr><td>${m.long}</td><td><b>${LEVELS[x.level]}</b></td><td>${x.reasons.slice(0, 3).map((r) => r.label).join(', ') || '—'}</td><td>${w ? `${fmtDayHM(w.startT, off)} – ${fmtHM(w.endT, off)}` : 'none in forecast'}</td></tr>`;
  });
  const n = A.now;
  return html`<h1>AgroWX · Field briefing</h1>
    <p>${cfg.location.name} (${cfg.location.lat.toFixed(4)}, ${cfg.location.lon.toFixed(4)}) · issued ${fmtDate(A.nowT, off)} ${fmtHM(A.nowT, off)} ${utcOffsetLabel(off)} · data: ${A.fresh.text}${A.sample ? ' · SAMPLE DATA' : ''}</p>
    <p class="mono">${briefLine(A, cfg)}</p>
    <table class="table"><thead><tr><th>Mission</th><th>Verdict (next ${cfg.mission_h[cfg.mission]} h worst case)</th><th>Main limits</th><th>Next window</th></tr></thead><tbody>${rows}</tbody></table>
    ${n ? html`<p>Now: ${fmtU(sys, 'temp', n.t2)}, RH ${r0(n.rh)} %, wind ${fmtU(sys, 'speed', n.w10)} from ${compass16(n.wdir)} gusting ${fmtU(sys, 'speed', n.gust)}, rain ${fmtVal(sys, 'rate', n.pr)}, trafficability ${r0(n.traf)}/100.</p>` : ''}
    <p style="font-size:11px">Decision support only. Forecast data © Open-Meteo.com (CC BY 4.0) from ECMWF, NOAA, DWD, Météo-France, UK Met Office, JMA, CMA and others. The operator remains responsible for go/no-go decisions.</p>`;
}

const csvCell = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function toCSV(headers, rows) { return [headers.join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n'); }

export function forecastCSV(A) {
  const cols = ['t2', 'rh', 'td', 'dT', 'w10', 'w2', 'gust', 'wdir', 'precip', 'pop', 'pmsl', 'cloud', 'vis', 'ghi', 'ts6', 'sm', 'traf', 'light'];
  const head = ['time_utc', ...cols, ...MISSIONS.map((m) => `verdict_${m.id}`)];
  const rows = A.rows.map((r, i) => [new Date(r.t * 1000).toISOString(), ...cols.map((c) => (isNum(r[c]) ? Number(r[c].toFixed(3)) : '')), ...MISSIONS.map((m) => LEVELS[A.missions[m.id].hourly[i].level])]);
  return toCSV(head, rows);
}
export function logCSV(log) {
  return toCSV(['time_utc', 'mission', 'verdict', 'detail', 'note'], log.map((e) => [new Date(e.t).toISOString(), e.mission, LEVELS[e.level] ?? '', e.text ?? '', e.note ?? '']));
}
export function download(name, text, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
