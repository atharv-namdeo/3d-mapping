// Detail tabs. Each panel returns { html, charts } where charts maps a chart id to a spec for hydrateCharts().
import { html, raw } from './dom.js';
import { isNum, mean } from '../core/stats.js';
import { MISSIONS, LEVELS, SYMBOL, missionById } from '../core/gates.js';
import { conv, fmt, fmtU, unitLabel, compass16 } from '../core/units.js';
import { fmtHM, fmtDay, fmtDayHM, fmtDate, fmtAge, fmtDur } from '../core/timefmt.js';
import { riskLabel } from '../core/agro.js';
import { relativeWind } from '../core/thermo.js';
import { FIELDS } from '../core/sensors.js';
import { buildGate, FRESH } from '../core/analysis.js';
import { MODEL_LIST } from '../api/openmeteo.js';
import { nightRuns } from './timeline.js';
import { viewIndex, lvClass } from './verdict.js';
import { fmtVal, resultValue, resultLimits } from './fmtrule.js';
import { SCENARIOS } from '../sim.js';
import { briefLine } from './briefing.js';

export const TABS = [
  ['overview', 'Overview'], ['spray', 'Spray'], ['crop', 'Crop'], ['water', 'Water'], ['rover', 'Rover'],
  ['models', 'Models'], ['nowcast', 'Nowcast'], ['sensors', 'Sensors'], ['fields', 'Fields'], ['log', 'Log'],
];

// ---------- helpers ----------
const card = (title, body, o = {}) => html`<div class="card ${o.cls ?? ''} ${o.span ? 'span2' : ''}"><div class="lbl"><span>${title}</span>${o.right ?? ''}</div>${body}</div>`;
const kv = (pairs) => html`<dl class="kv">${pairs.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>`;
const note = (t, cls = '') => html`<p class="note ${cls}">${t}</p>`;
const tag = (text, lv) => html`<span class="tag ${lvClass(lv)}">${text}</span>`;
const empty = (t) => html`<div class="empty">${t}</div>`;
const chartBox = (id, h = 170, title = '') => html`<div class="chart" data-chart="${id}" style="height:${h}px" aria-label="${title}"></div>`;
const legend = (items) => html`<div class="legendrow">${items.map(([c, l]) => html`<span><i style="background:${c}"></i>${l}</span>`)}</div>`;

function base(S, over = {}) {
  const A = S.A;
  const a = Math.max(0, A.i0 - 6);
  const t0 = A.rows[a].t;
  const t1 = Math.min(A.rows[A.rows.length - 1].t + 3600, t0 + Math.max(S.range, 48) * 3600);
  return { t0, t1, off: A.utcOffset, nowT: A.nowT, night: nightRuns(A.rows), cursorT: S.cursorT ?? null, h: 160, ...over };
}
const ser = (S, key, kind, o = {}) => S.A.rows.map((r) => [r.t + (o.shift ?? 0), isNum(r[key]) ? (kind ? conv(S.cfg.units, kind, r[key]) : r[key]) : null]);
const cl = (S, kind, v) => conv(S.cfg.units, kind, v);
const yfmt = (kind) => (kind === 'precip' || kind === 'rate' ? (v) => Number(v.toFixed(2)).toString() : undefined);

// ---------- overview ----------
function overview(S) {
  const A = S.A; const sys = S.cfg.units; const v = S.cfg.vehicle; const off = A.utcOffset;
  const charts = {
    temp: { ...base(S, { title: 'Temperature', unit: unitLabel(sys, 'temp') }), series: [{ data: ser(S, 't2', 'temp'), color: 'var(--c-temp)', label: 'Air', fmt: (x) => x.toFixed(1) }, { data: ser(S, 'td', 'temp'), color: 'var(--c-dew)', label: 'Dew pt', fmt: (x) => x.toFixed(1), width: 1.4 }], lines: [{ y: cl(S, 'temp', 0), label: 'frost', color: 'var(--c-dew)', dash: '2 3' }], y: { includeLines: false } },
    wind: { ...base(S, { title: 'Wind', unit: unitLabel(sys, 'speed') }), series: [{ data: ser(S, 'gust', 'speed'), color: 'var(--c-gust)', label: 'Gust', fmt: (x) => x.toFixed(0), width: 1.3 }, { data: ser(S, 'w10', 'speed'), color: 'var(--c-wind)', label: 'Wind', fmt: (x) => x.toFixed(0) }], lines: [{ y: cl(S, 'speed', v.windCaution), color: 'var(--caution)', label: 'caution' }, { y: cl(S, 'speed', v.gustStop), color: 'var(--nogo)', label: 'stop' }], y: { zero: true } },
    rain: { ...base(S, { title: 'Rain rate', unit: unitLabel(sys, 'rate') }), series: [{ type: 'bar', data: ser(S, 'pr', 'rate', { shift: 1800 }), color: 'var(--c-rain)', label: 'Rain', fmt: (x) => x.toFixed(2) }], lines: [{ y: cl(S, 'rate', v.rainCaution), color: 'var(--caution)', label: 'caution' }], y: { zero: true, includeLines: false }, yFmt: yfmt('rate') },
    sun: { ...base(S, { title: 'Solar and cloud', unit: 'W/m²' }), series: [{ type: 'area', data: ser(S, 'ghi'), color: 'var(--c-solar)', label: 'GHI', fmt: (x) => x.toFixed(0) }], y: { zero: true, min: 0 } },
  };
  const days = A.agro.days.filter((d) => d.t0 >= A.nowT - 43200).slice(0, 7);
  return {
    charts,
    html: html`<div class="grid wide">
      ${card('Hazards', A.hazards.length ? html`<div class="stack">${A.hazards.map((h) => html`<div class="${lvClass(h.severity === 'critical' ? 2 : h.severity === 'warn' ? 1 : 3)}">${tag(h.severity.toUpperCase(), h.severity === 'critical' ? 2 : h.severity === 'warn' ? 1 : 3)} <b>${h.title}</b><div class="muted" style="font-size:12.5px;margin-top:2px">${h.detail}</div></div>`)}</div>` : html`<div class="muted">${SYMBOL[0]} No active hazards in the next hours.</div>`, { span: true })}
      ${card('Temperature', html`${chartBox('temp', 170, 'Temperature')}${legend([['var(--c-temp)', 'Air'], ['var(--c-dew)', 'Dew point']])}`)}
      ${card('Wind and gusts', html`${chartBox('wind', 170, 'Wind')}${legend([['var(--c-wind)', 'Mean'], ['var(--c-gust)', 'Gust']])}`)}
      ${card('Rain', html`${chartBox('rain', 150, 'Rain')}`, { right: html`<span class="faint">mm/h, model; click a chart to pick the hour</span>` })}
      ${card('Solar irradiance', html`${chartBox('sun', 150, 'Solar')}`)}
      ${card('Next days', days.length ? html`<table class="table"><thead><tr><th>Day</th><th class="num">Min</th><th class="num">Max</th><th class="num">Rain</th><th class="num">RH</th></tr></thead><tbody>
        ${days.map((d) => html`<tr><td>${fmtDay(d.t0, off)}</td><td class="num">${fmt(sys, 'temp', d.tmin)}</td><td class="num">${fmt(sys, 'temp', d.tmax)}</td><td class="num">${fmt(sys, 'precip', d.precip)} ${unitLabel(sys, 'precip')}</td><td class="num">${isNum(d.rhMean) ? Math.round(d.rhMean) : '–'}%</td></tr>`)}</tbody></table>` : empty('No daily data'), { span: true })}
      ${A.air ? card('Air quality', kv([['PM2.5', `${A.air.pm25 ?? '–'} µg/m³`], ['PM10', `${A.air.pm10 ?? '–'} µg/m³`], ['Dust', `${A.air.dust ?? '–'} µg/m³`], ['US AQI', A.air.aqi ?? '–']])) : ''}
    </div>`,
  };
}

// ---------- spray ----------
function winTable(S, m) {
  const off = S.A.utcOffset;
  const list = m.windows.length ? m.windows : [];
  const cw = m.cautionWindows.filter((w) => !m.windows.some((g) => g.startT === w.startT));
  const rows = [...list.map((w) => [w, 0]), ...cw.map((w) => [w, 1])].sort((a, b) => a[0].startT - b[0].startT).slice(0, 8);
  if (!rows.length) return empty(`No ${m.durationH} h window in the forecast. Limits are never relaxed to create one.`);
  return html`<table class="table"><thead><tr><th>Window</th><th>Start between</th><th class="num">Length</th><th class="num">Quality</th></tr></thead><tbody>
    ${rows.map(([w, lv]) => html`<tr class="click ${lvClass(lv)}" data-act="cursor" data-arg="${w.startT}"><td>${tag(LEVELS[lv], lv)} ${fmtDay(w.startT, off)} ${fmtHM(w.startT, off)}–${fmtHM(w.endT, off)}${w.best ? html` <b title="highest quality">★</b>` : ''}</td>
      <td class="mono">${fmtHM(w.startT, off)}–${fmtHM(w.latestStartT, off)}</td><td class="num">${w.hours} h${w.truncated ? '+' : ''}</td><td class="num">${w.quality}</td></tr>`)}</tbody></table>
    ${note(`A window fits the ${m.durationH} h mission plus a 20 % margin. Quality is distance from the limits (100 = ideal). Click a row to inspect the hour.`)}`;
}

function spray(S) {
  const A = S.A; const sys = S.cfg.units; const m = A.missions.spray; const prod = A.product;
  const charts = {
    dT: { ...base(S, { title: 'Delta-T', unit: unitLabel(sys, 'dtemp') }), series: [{ data: ser(S, 'dT', 'dtemp'), color: 'var(--c-temp)', label: 'ΔT', fmt: (x) => x.toFixed(1) }], hbands: [{ y0: cl(S, 'dtemp', 2), y1: cl(S, 'dtemp', 8), color: 'var(--go)', opacity: 0.14 }], lines: [{ y: cl(S, 'dtemp', 10), color: 'var(--nogo)', label: 'stop' }], y: { zero: true } },
    w2: { ...base(S, { title: 'Wind at boom height', unit: unitLabel(sys, 'speed') }), series: [{ data: ser(S, 'w2', 'speed'), color: 'var(--c-wind)', label: '2 m', fmt: (x) => x.toFixed(1) }, { data: ser(S, 'gust', 'speed'), color: 'var(--c-gust)', label: 'Gust', fmt: (x) => x.toFixed(1), width: 1.2 }], hbands: [{ y0: cl(S, 'speed', 0.83), y1: cl(S, 'speed', 4.17), color: 'var(--go)', opacity: 0.14 }], lines: [{ y: cl(S, 'speed', 6.9), color: 'var(--nogo)', label: 'gust stop' }], y: { zero: true } },
    st: { ...base(S, { title: 'Temperature and humidity', unit: unitLabel(sys, 'temp') }), series: [{ data: ser(S, 't2', 'temp'), color: 'var(--c-temp)', label: 'Air', fmt: (x) => x.toFixed(1) }], lines: [{ y: cl(S, 'temp', prod.tMax), color: 'var(--caution)', label: 'product max' }] },
    rh: { ...base(S, { title: 'Relative humidity', unit: '%' }), series: [{ data: ser(S, 'rh'), color: 'var(--c-dew)', label: 'RH', fmt: (x) => x.toFixed(0) }], lines: [{ y: 50, color: 'var(--caution)', label: '50 %' }, { y: 30, color: 'var(--nogo)', label: '30 %' }], y: { min: 0, max: 100 } },
  };
  const n = A.now;
  return {
    charts,
    html: html`<div class="grid wide">
      ${card('Spray windows', winTable(S, m), { span: true, right: tag(LEVELS[m.level], m.level) })}
      ${card('Evaporation (Delta-T)', html`${chartBox('dT', 160, 'Delta-T')}${note('Green band is the target range (≈ 2–8). Above 10 °C droplets evaporate before landing; below 2 they run off.')}`)}
      ${card('Drift (wind at 2 m)', html`${chartBox('w2', 160, 'Wind at 2 m')}${note('Boom-height wind is the 10 m wind scaled with the log law. Target ≈ 3–15 km/h; calmer air risks an inversion.')}`)}
      ${card('Temperature', html`${chartBox('st', 150, 'Temperature')}`)}
      ${card('Humidity', html`${chartBox('rh', 150, 'Humidity')}`)}
      ${card('Product and conditions', html`${kv([['Product profile', prod.name], ['Max spray temperature', fmtU(sys, 'temp', prod.tMax)], ['Rain-fast time', `${prod.rainfastH} h`], ['Dry hours ahead', n ? (n.dryAhead >= 47.5 ? '≥ 48 h' : `${Math.round(n.dryAhead)} h`) : '–'], ['Inversion (T80 − T2)', n && isNum(n.t80) ? `${(n.t80 - n.t2).toFixed(1)} °C ${n.inv ? '→ ' + ['', 'possible', 'likely'][n.inv] : ''}` : '–']])}
        ${note('Product limits are generic defaults. Always follow the label of the product you actually apply.', 'warn')}`, { span: true })}
    </div>`,
  };
}

// ---------- crop ----------
function crop(S) {
  const A = S.A; const sys = S.cfg.units; const c = A.crop; const ag = A.agro; const off = A.utcOffset;
  const g = ag.gdd;
  const charts = {};
  if (g && g.series.length) {
    charts.gdd = { t0: g.series[0].t, t1: g.series[g.series.length - 1].t + 86400, off, nowT: A.nowT, h: 150, title: 'Accumulated GDD', unit: '°C·d', series: [{ type: 'area', data: g.series.map((s) => [s.t, s.cum]), color: 'var(--c-solar)', label: 'GDD', fmt: (x) => x.toFixed(0) }], lines: [{ y: c.gddMat, color: 'var(--go)', label: 'maturity' }], y: { zero: true } };
  }
  const frost = ag.frost;
  return {
    charts,
    html: html`<div class="grid wide">
      ${card(`${c.name} · growth`, g ? html`<div class="row" style="justify-content:space-between"><div><div class="big">${g.stage.name}</div><div class="muted">${Math.round(g.cumToDate)} of ${c.gddMat} GDD · day ${g.daysSinceSow} after sowing</div></div><div class="big mono">${g.stage.pct}%</div></div>
        <div class="gauge"><i style="width:${g.stage.pct}%"></i></div>${chartBox('gdd', 150, 'GDD')}
        ${g.complete ? '' : note('Season data before the archive window is incomplete: GDD may be underestimated.', 'warn')}
        ${note(`Modified GDD (base ${fmtU(sys, 'temp', c.tbase)}, cap ${fmtU(sys, 'temp', c.tcap)}). Stage boundaries are fractions of ${c.gddMat} GDD to maturity: generic values, calibrate per cultivar.`)}`
        : html`${empty('Set a sowing date to track growth stage and GDD.')}<div style="margin-top:8px"><button class="btn primary" data-act="settings" data-arg="crop">Crop settings</button></div>`)}
      ${card('Frost watch', frost.length ? html`<table class="table"><thead><tr><th>Night</th><th class="num">Model min</th><th class="num">Field est.</th><th>Risk</th></tr></thead><tbody>
        ${frost.map((f) => html`<tr><td>${fmtDay(f.startT, off)}</td><td class="num">${fmt(sys, 'temp', f.tModel, 1)}</td><td class="num">${fmt(sys, 'temp', f.tField, 1)}</td><td>${tag(['None', 'Watch', 'Damage'][f.level], f.level || 3)}${f.radiative ? html` <span class="faint" title="clear, calm night: cold pooling">radiative</span>` : ''}</td></tr>`)}</tbody></table>
        ${note(`Critical temperature for ${c.name}: ${fmtU(sys, 'temp', c.frostCrit)}. Field minimum = model minimum minus a radiative-cooling allowance (clear, calm nights).`)}` : empty('No night in the forecast.'))}
      ${card('Heat stress', ag.heat.length ? html`<table class="table"><thead><tr><th>Day</th><th class="num">Max</th><th class="num">Hours above</th><th>Risk</th></tr></thead><tbody>
        ${ag.heat.filter((h) => h.t0 >= A.nowT - 86400).slice(0, 7).map((h) => html`<tr><td>${fmtDay(h.t0, off)}</td><td class="num">${fmt(sys, 'temp', h.tmax)}</td><td class="num">${h.hoursAbove}</td><td>${tag(['None', 'Watch', 'Stress'][h.level], h.level || 3)}</td></tr>`)}</tbody></table>
        ${note(`Threshold for ${c.name}: ${fmtU(sys, 'temp', c.heatC)}.`)}` : empty('No data'))}
      ${card('Disease pressure', html`<table class="table"><thead><tr><th>Day</th><th>Late blight</th><th>Powdery mildew</th></tr></thead><tbody>
        ${ag.blight.filter((b) => b.t0 >= A.nowT - 86400).slice(0, 7).map((b, i) => {
    const mi = ag.mildew.find((x) => x.key === b.key);
    return html`<tr><td>${fmtDay(b.t0, off)}</td><td>${b.smith ? tag('Smith period', 1) : b.hutton ? tag('Hutton', 1) : tag('–', 3)}</td><td>${mi ? `${riskLabel(mi.index)} ${mi.index}` : '–'}</td></tr>`;
  })}</tbody></table>${note('Smith and Hutton periods are the standard UK/US late-blight criteria (potato, tomato). The mildew index is a simplified model, an indicator rather than a prediction.')}`)}
      ${card('Planting window', html`${kv([['Soil temperature (6 cm) ready', ag.planting.readyNow ? tag('Yes', 0) : tag('Not yet', 1)], ['Needs', `≥ ${fmtU(sys, 'temp', c.soilTempMin)} on 3 consecutive days`], ['First ready', ag.planting.firstReady ? fmtDay(ag.planting.firstReady, off) : 'not in forecast']])}`)}
      ${card('Parameters in use', html`${kv([['Crop', c.name], ['Base / cap', `${fmtU(sys, 'temp', c.tbase)} / ${fmtU(sys, 'temp', c.tcap)}`], ['GDD to maturity', c.gddMat], ['Frost critical', fmtU(sys, 'temp', c.frostCrit)], ['Heat threshold', fmtU(sys, 'temp', c.heatC)]])}${note('Crop, soil and product values are generic reference values, not agronomic advice for your cultivar. Override them in Settings.', 'warn')}<button class="btn sm" data-act="settings" data-arg="crop" style="margin-top:8px">Edit</button>`)}
    </div>`,
  };
}

// ---------- water ----------
function water(S) {
  const A = S.A; const sys = S.cfg.units; const w = A.agro.water; const off = A.utcOffset;
  if (!w) return { charts: {}, html: html`<div class="grid">${card('Water balance', empty('Daily weather history is not loaded yet.'))}</div>` };
  const dl = A.agro.dailyList;
  const todayIdx = dl.findIndex((d) => d.t >= A.nowT - 43200);
  const lo = Math.max(0, (todayIdx < 0 ? dl.length : todayIdx) - 14); const hi = Math.min(dl.length, lo + 24);
  const seg = dl.slice(lo, hi);
  const charts = {
    dr: { t0: w.series[0].t, t1: w.series[w.series.length - 1].t + 86400, off, nowT: A.nowT, h: 160, title: 'Root zone depletion', unit: unitLabel(sys, 'precip'), series: [{ type: 'area', data: w.series.map((s) => [s.t, cl(S, 'precip', s.dr)]), color: 'var(--c-soil)', label: 'Depletion', fmt: (x) => x.toFixed(sys === 'imperial' ? 2 : 0) }], lines: [{ y: cl(S, 'precip', w.RAW), color: 'var(--caution)', label: 'irrigate (RAW)' }, { y: cl(S, 'precip', w.TAW), color: 'var(--nogo)', label: 'wilting (TAW)' }], y: { zero: true } },
    et: { t0: seg[0]?.t ?? A.nowT, t1: (seg[seg.length - 1]?.t ?? A.nowT) + 86400, off, nowT: A.nowT, h: 150, title: 'Rain and ET0', unit: unitLabel(sys, 'precip'), series: [{ type: 'bar', data: seg.map((d) => [d.t + 43200, isNum(d.precip) ? cl(S, 'precip', d.precip) : null]), color: 'var(--c-rain)', label: 'Rain', fmt: (x) => x.toFixed(1) }, { data: seg.map((d) => [d.t + 43200, isNum(d.et0) ? cl(S, 'precip', d.et0) : null]), color: 'var(--c-solar)', label: 'ET0', fmt: (x) => x.toFixed(1) }], y: { zero: true }, yFmt: yfmt('precip') },
  };
  const t = w.today;
  return {
    charts,
    html: html`<div class="grid wide">
      ${card('Irrigation', html`<div class="row" style="justify-content:space-between;align-items:flex-end"><div><div class="big">${fmt(sys, 'precip', t.dr, sys === 'imperial' ? 2 : 0)}<span class="u">${unitLabel(sys, 'precip')}</span></div><div class="muted">root-zone depletion today</div></div>
        <div>${w.needsWaterNow && !w.flooded ? tag('IRRIGATE', 1) : tag('OK', 0)}</div></div>
        <div class="gauge ${lvClass(w.needsWaterNow ? 1 : 0)}"><i style="width:${Math.min(100, w.pctOfRaw)}%"></i></div>
        ${kv([['Readily available (RAW)', fmtU(sys, 'precip', w.RAW, 0)], ['Total available (TAW)', fmtU(sys, 'precip', w.TAW, 0)], ['Refill needed', fmtU(sys, 'precip', w.refillMm, 0)], ['Irrigation due', w.flooded ? 'n/a (flooded crop)' : w.needsWaterNow ? 'now' : w.due ? fmtDay(w.due.t, off) : 'beyond forecast'], ['Crop coefficient Kc', t.kc.toFixed(2)], ['Stress factor Ks', t.ks.toFixed(2)]])}`)}
      ${card('Season context', kv([['Rain, last 30 d', fmtU(sys, 'precip', w.rain30, 0)], ['ET0, last 30 d', fmtU(sys, 'precip', w.et030, 0)], ['Aridity (rain ÷ ET0)', isNum(w.aridity) ? w.aridity.toFixed(2) : '–'], ['Rain, next 7 d', fmtU(sys, 'precip', w.forecastRain7, 0)]]))}
      ${card('Root-zone depletion', html`${chartBox('dr', 160, 'Depletion')}${note(w.note + (w.assumedKcMid ? ' No sowing date set, so mid-season Kc is assumed.' : ''), w.assumedKcMid ? 'warn' : '')}`, { span: true })}
      ${card('Rain and reference ET', html`${chartBox('et', 150, 'Rain and ET0')}${legend([['var(--c-rain)', 'Rain'], ['var(--c-solar)', 'ET0']])}`, { span: true })}
    </div>`,
  };
}

// ---------- rover ----------
function compassSVG(S) {
  const n = S.A.now; const hd = S.cfg.vehicle.headingDeg;
  const wd = isNum(n?.wdir) ? n.wdir : null;
  return html`<svg viewBox="-60 -60 120 120" width="150" height="150" role="img" aria-label="Wind relative to vehicle heading"><circle r="50" fill="none" stroke="var(--line-2)"/>
    ${['N', 'E', 'S', 'W'].map((d, i) => html`<text x="${Math.round(Math.sin((i * Math.PI) / 2) * 56)}" y="${Math.round(-Math.cos((i * Math.PI) / 2) * 56) + 3}" text-anchor="middle" font-size="9" fill="var(--muted)">${d}</text>`)}
    ${isNum(hd) ? html`<g transform="rotate(${hd})"><rect x="-8" y="-16" width="16" height="32" rx="3" fill="var(--surface-3)" stroke="var(--text)"/><path d="M0 -22 l5 8 h-10z" fill="var(--text)"/></g>` : ''}
    ${wd !== null ? html`<g transform="rotate(${(wd + 180) % 360})"><line x1="0" y1="42" x2="0" y2="-34" stroke="var(--caution)" stroke-width="3"/><path d="M0 -42 l-6 11 h12z" fill="var(--caution)"/></g>` : ''}</svg>`;
}

function rover(S) {
  const A = S.A; const sys = S.cfg.units; const off = A.utcOffset; const T = A.rover.traf; const E = A.rover.energy; const n = A.now; const cfg = S.cfg;
  const charts = {};
  if (E) {
    const s1 = E.nowPlan.series; const s2 = E.windowPlan?.series ?? [];
    charts.soc = { t0: s1[0].t, t1: Math.max(s1[s1.length - 1].t, s2.length ? s2[s2.length - 1].t : 0) + 3600, off, nowT: A.nowT, h: 160, title: 'State of charge', unit: '%', y: { min: 0, max: 100, step: 25 }, series: [{ data: s1.map((s) => [s.t, s.soc]), color: 'var(--c-batt)', label: 'Start now', fmt: (x) => `${x.toFixed(0)} %` }, ...(s2.length ? [{ data: s2.map((s) => [s.t, s.soc]), color: 'var(--c-solar)', label: 'Best window', fmt: (x) => `${x.toFixed(0)} %`, dash: '4 3' }] : [])], lines: [{ y: cfg.battery.reservePct, color: 'var(--nogo)', label: 'reserve' }] };
  }
  charts.traf = { ...base(S, { title: 'Trafficability', unit: 'index' }), series: [{ data: ser(S, 'traf'), color: 'var(--c-soil)', label: 'Index', fmt: (x) => x.toFixed(0), type: 'area' }], lines: [{ y: cfg.vehicle.trafCaution, color: 'var(--caution)', label: 'caution' }, { y: cfg.vehicle.trafStop, color: 'var(--nogo)', label: 'stop' }], y: { min: 0, max: 100, step: 25 } };
  const rw = n && isNum(cfg.vehicle.headingDeg) && isNum(n.wdir) ? relativeWind(n.w10, n.wdir, cfg.vehicle.headingDeg) : null;
  return {
    charts,
    html: html`<div class="grid wide">
      ${card('Soil trafficability', T ? html`<div class="row" style="justify-content:space-between;align-items:flex-end"><div><div class="big">${Math.round(T.index)}<span class="u">/100</span></div><div class="muted">relative saturation ${(T.rel * 100).toFixed(0)} % of field capacity</div></div>${tag(['Good', 'Marginal', 'Poor'][T.index >= cfg.vehicle.trafCaution ? 0 : T.index >= cfg.vehicle.trafStop ? 1 : 2], T.index >= cfg.vehicle.trafCaution ? 0 : T.index >= cfg.vehicle.trafStop ? 1 : 2)}</div>
        ${chartBox('traf', 150, 'Trafficability')}
        ${kv([['Compaction risk', T.compaction.text], ['Ground pressure', `${cfg.vehicle.groundPressureKpa} kPa`], ['Reaches caution threshold', T.dry ? (T.dry.hours === 0 ? 'already above' : `in ${T.dry.hours} h`) : 'not within forecast']])}
        ${note('Index from soil moisture (model, or the rover probe when connected) relative to field capacity, shifted by ground pressure and rain. A planning aid: probe the soil before heavy work.')}` : empty('No soil data'))}
      ${card(`Energy · ${missionById(cfg.mission).label}`, E ? html`${kv([['Start SoC', `${E.soc0.toFixed(0)} %${E.socAssumed ? ' (assumed, no telemetry)' : ''}`], ['Mission energy', `${(E.missionWh / 1000).toFixed(2)} kWh`], ['Solar next 12 h', `${(E.solarNext12 / 1000).toFixed(2)} kWh`], ['Minimum SoC (start now)', html`<span class="${lvClass(E.nowPlan.reserveOk ? 0 : 1)}" style="color:var(--c)">${E.nowPlan.minSoc.toFixed(0)} %</span>`], ['Reserve', `${cfg.battery.reservePct} %`], ['Best window', E.bestWindow ? `${fmtDay(E.bestWindow.startT, off)} ${fmtHM(E.bestWindow.startT, off)}` : 'none']])}${chartBox('soc', 160, 'State of charge')}${legend([['var(--c-batt)', 'Start now'], ['var(--c-solar)', 'Best window']])}
        ${note('Panel output uses NOCT cell temperature; drive power uses rolling and aerodynamic resistance with the headwind from the forecast. Calibrate loads in Settings with measured values.', 'warn')}` : empty('No forecast'))}
      ${card('Wind vs heading', html`<div class="row" style="align-items:center">${compassSVG(S)}<div style="flex:1;min-width:150px">${isNum(cfg.vehicle.headingDeg) ? kv([['Heading', `${Math.round(cfg.vehicle.headingDeg)}° ${compass16(cfg.vehicle.headingDeg)}`], ['Wind from', n ? `${Math.round(n.wdir)}° ${compass16(n.wdir)}` : '–'], ['Head / tail', rw ? `${fmtU(sys, 'speed', Math.abs(rw.head))} ${rw.head >= 0 ? 'head' : 'tail'}` : '–'], ['Cross', rw ? fmtU(sys, 'speed', Math.abs(rw.cross)) : '–']]) : html`<div class="muted">Set the vehicle heading in Settings to see head/cross wind and sun glare.</div>`}</div></div>`)}
      ${card('Thermal and light', kv([['Battery temp (est.)', n ? fmtU(sys, 'temp', n.tbat) : '–'], ['Battery limits', `${fmtU(sys, 'temp', cfg.battery.tCaution)} / ${fmtU(sys, 'temp', cfg.battery.tStop)}`], ['Sun elevation', n ? `${n.sunElev.toFixed(0)}° az ${Math.round(n.sunAz)}°` : '–'], ['Sun glare', n ? ['none', 'possible', 'severe'][n.glare ?? 0] : '–'], ['Darkness', n ? (n.dark ? (cfg.vehicle.nightOps ? 'night ops enabled' : 'camera navigation limited') : 'daylight') : '–'], ['Visibility', n ? fmtU(sys, 'dist', n.vis) : '–']]))}
    </div>`,
  };
}

// ---------- models ----------
const MVARS = { t2: ['Temperature', 'temp', 1], w10: ['Wind', 'speed', 1], gust: ['Gust', 'speed', 1], precip: ['Rain / h', 'precip', 1], cloud: ['Cloud', null, 0] };
const PAL = ['#5aa9e6', '#7fb069', '#e6aa68', '#c97c9e', '#9a8cff', '#58c4c4', '#d9d27a', '#e07a5f', '#8fa3b5'];

function models(S) {
  const A = S.A; const sys = S.cfg.units; const mv = S.mvar in MVARS ? S.mvar : 't2'; const [label, kind] = MVARS[mv];
  const charts = {};
  const c = A.consensus;
  if (c && S.models) {
    const cv = (x) => (isNum(x) ? (kind ? conv(sys, kind, x) : x) : null);
    const t = c.t;
    const sel = t.map((x, i) => i).filter((i) => t[i] >= base(S).t0 && t[i] <= base(S).t1);
    const vars = c.vars[mv];
    charts.cons = {
      ...base(S, { title: label, h: 200, unit: kind ? unitLabel(sys, kind) : '%' }),
      bands: [{ t: sel.map((i) => t[i]), lo: sel.map((i) => cv(vars.lo[i])), hi: sel.map((i) => cv(vars.hi[i])), color: 'var(--accent)', opacity: 0.18 }],
      series: [
        ...c.ids.map((id, k) => ({ data: t.map((x, i) => [x, cv(S.models.models[id][mv]?.[i])]), color: PAL[k % PAL.length], width: 1, opacity: 0.55, label: (MODEL_LIST.find((m) => m.id === id)?.label ?? id), noTip: false, fmt: (x) => x.toFixed(1) })),
        { data: t.map((x, i) => [x, cv(vars.med[i])]), color: 'var(--text)', width: 2.4, label: 'Consensus', fmt: (x) => x.toFixed(1) },
      ],
      y: { zero: mv !== 't2' },
    };
  }
  if (A.ens) {
    const fg = A.ens.fan('gust'); const fp = A.ens.fan('precip');
    const mk = (f, kind2, id, unit, title) => ({ ...base(S, { title, h: 150, unit }), bands: [{ t: f.t, lo: f.series[0].map((x) => (isNum(x) ? conv(sys, kind2, x) : null)), hi: f.series[2].map((x) => (isNum(x) ? conv(sys, kind2, x) : null)), color: 'var(--accent)', opacity: 0.22 }], series: [{ data: f.t.map((x, i) => [x, isNum(f.series[1][i]) ? conv(sys, kind2, f.series[1][i]) : null]), color: 'var(--accent)', label: 'Median', fmt: (v) => v.toFixed(1) }], y: { zero: true } });
    if (fg) charts.efan = mk(fg, 'speed', 'efan', unitLabel(sys, 'speed'), 'Gust ensemble');
    if (fp) charts.epr = mk(fp, 'rate', 'epr', unitLabel(sys, 'rate'), 'Rain ensemble');
  }
  const conf = A.confidence;
  const labelOf = (id) => MODEL_LIST.find((m) => m.id === id) ?? { label: id, kind: '' };
  const maxP = (varKey, thr, hours) => {
    if (!A.ens) return null;
    let mx = 0;
    for (let i = A.i0; i < Math.min(A.rows.length, A.i0 + hours); i++) { const p = A.ens.prob(varKey, thr, A.rows[i].t); if (isNum(p) && p > mx) mx = p; }
    return mx;
  };
  return {
    charts,
    html: html`<div class="grid wide">
      ${card('Multi-model consensus', c ? html`<div class="row" style="margin-bottom:8px"><span class="seg" role="group" aria-label="Variable">${Object.entries(MVARS).map(([k, v]) => html`<button data-act="mvar" data-arg="${k}" aria-pressed="${mv === k}">${v[0]}</button>`)}</span>
        <span>Agreement ${tag(String(conf.grade).toUpperCase(), conf.grade === 'high' ? 0 : conf.grade === 'med' ? 1 : conf.grade === 'low' ? 2 : 3)}</span></div>
        ${chartBox('cons', 200, label)}${legend([['var(--text)', 'Median of models'], ['var(--accent)', 'Min–max range']])}
        ${note('When models disagree the verdict is not hidden: low agreement widens the caution limits for wind, gust and rain by 25 %.')}` : empty('Multi-model data not available.'), { span: true })}
      ${card('Model scorecard', c ? html`<table class="table"><thead><tr><th>Model</th><th>Type</th><th class="num">ΔT °C</th><th class="num">Δwind</th><th class="num">Δrain mm</th></tr></thead><tbody>
        ${A.deviations.map((d) => html`<tr><td>${labelOf(d.id).label}</td><td>${labelOf(d.id).kind}</td><td class="num">${isNum(d.t2) ? d.t2.toFixed(1) : '–'}</td><td class="num">${isNum(d.w10) ? fmt(sys, 'speed', d.w10, 1) : '–'}</td><td class="num">${isNum(d.precip) ? d.precip.toFixed(2) : '–'}</td></tr>`)}
        ${A.skipped.map((id) => html`<tr class="faint"><td>${labelOf(id).label}</td><td>${labelOf(id).kind}</td><td colspan="3">no data for this location</td></tr>`)}</tbody></table>
        ${note('Mean absolute deviation from the consensus over 48 h. A model far from the others is not wrong by definition, but is worth a second look. AI models (AIFS) are included alongside physics models.')}` : empty('–'))}
      ${card('Ensemble risk (next 24 h)', A.ens ? html`${kv([['Members', `${A.ens.nMembers('gust')} (${A.ens.models.join(' + ')})`], [`P(gust > ${fmtU(sys, 'speed', S.cfg.vehicle.gustStop)})`, `${Math.round(100 * maxP('gust', S.cfg.vehicle.gustStop, 24))} %`], [`P(wind > ${fmtU(sys, 'speed', S.cfg.vehicle.windStop)})`, `${Math.round(100 * maxP('w10', S.cfg.vehicle.windStop, 24))} %`], ['P(rain > 0.2 mm/h)', `${Math.round(100 * maxP('precip', 0.2, 24))} %`]])}
        ${chartBox('efan', 150, 'Gust ensemble')}${chartBox('epr', 150, 'Rain ensemble')}${note('Shaded area is the 10–90 % range of all ensemble members. Probabilities feed the verdict: ≥ 10 % → caution, ≥ 30 % → no-go.')}` : empty('Ensemble data not available.'))}
    </div>`,
  };
}

// ---------- nowcast ----------
function nowcast(S) {
  const A = S.A; const sys = S.cfg.units; const nc = A.nowcast; const off = A.utcOffset;
  const m15 = S.fc ? S.fc.m15.filter((s) => s.t >= A.nowT - 3600 && s.t <= A.nowT + 6 * 3600) : [];
  const charts = {
    m15: { t0: A.nowT - 3600, t1: A.nowT + 6 * 3600, off, nowT: A.nowT, h: 150, title: '15-minute rain', unit: unitLabel(sys, 'rate'), series: [{ type: 'bar', data: m15.map((s) => [s.t - 450, isNum(s.precip) ? cl(S, 'rate', s.precip * 4) : null]), color: 'var(--c-rain)', label: 'Rate', fmt: (x) => x.toFixed(2) }], y: { zero: true }, yFmt: yfmt('rate') },
    cape: { ...base(S, { title: 'CAPE', unit: 'J/kg' }), series: [{ type: 'area', data: ser(S, 'cape'), color: 'var(--c-gust)', label: 'CAPE', fmt: (x) => x.toFixed(0) }], lines: [{ y: 1000, color: 'var(--caution)', label: '1000' }, { y: 2500, color: 'var(--nogo)', label: '2500' }], y: { zero: true } },
  };
  const msg = !nc.available ? 'No 15-minute data' : nc.raining ? 'Raining or imminent' : nc.etaMin !== null ? `Rain in about ${nc.etaMin} min` : nc.dryThroughHorizon ? 'Dry for the whole nowcast horizon' : 'Dry for now';
  return {
    charts,
    html: html`<div class="grid wide">
      ${card('Rain nowcast', html`<div class="big">${msg}</div>${kv([['Next hour', fmtU(sys, 'precip', nc.next1h)], ['Next 3 h', fmtU(sys, 'precip', nc.next3h)], ['Peak rate', nc.peakRate ? fmtU(sys, 'rate', nc.peakRate) : '–'], ['Rain clears', nc.clearAtT ? fmtHM(nc.clearAtT, off) : '–']])}${chartBox('m15', 150, '15-minute rain')}
        ${note('This 15-minute series is model output (interpolated outside central Europe, North America and Japan), not measured radar. Use the radar loop on the map for what is actually falling, and remember radar is delayed by ~10 minutes.', 'warn')}
        <button class="btn" data-act="radar" style="margin-top:8px">Show radar on map</button>`)}
      ${card('Convection and lightning', html`${chartBox('cape', 150, 'CAPE')}${kv([['Now', A.now ? ['No signal', 'Instability: watch', 'Thunderstorm risk'][A.now.light ?? 0] : '–'], ['CAPE', A.now && isNum(A.now.cape) ? `${Math.round(A.now.cape)} J/kg` : '–'], ['Lifted index', A.now && isNum(A.now.li) ? A.now.li.toFixed(1) : '–']])}
        ${note('The rover has no lightning detector. The signal is inferred from CAPE, lifted index and weather codes: absence of a warning here does not guarantee no lightning.', 'warn')}`)}
    </div>`,
  };
}

// ---------- sensors ----------
function sensors(S) {
  const A = S.A; const sys = S.cfg.units; const snap = A.live.snap; const flags = A.live.flags; const now = A.nowMs;
  const items = S.tel.items.filter((s) => now - s.ts <= 3 * 3600e3);
  const sm = (k, kind) => items.filter((s) => isNum(s[k])).map((s) => [s.ts / 1000, kind ? conv(sys, kind, s[k]) : s[k]]);
  const t1 = now / 1000;
  const sb = (title, series, unit, extra = {}) => ({ t0: t1 - 3 * 3600, t1, off: A.utcOffset, nowT: t1, h: 130, title, unit, series, ...extra });
  const charts = {
    stT: sb('Air temp', [{ data: sm('t', 'temp'), color: 'var(--c-temp)', label: 'Rover', fmt: (x) => x.toFixed(1) }, { data: A.rows.filter((r) => r.t >= t1 - 3 * 3600 && r.t <= t1 + 3600).map((r) => [r.t, isNum(r.t2) ? conv(sys, 'temp', r.t === A.rows[A.i0]?.t && A.modelNow ? A.modelNow.t2 : r.t2) : null]), color: 'var(--muted)', label: 'Model', dash: '3 3', width: 1.2, fmt: (x) => x.toFixed(1) }], unitLabel(sys, 'temp')),
    stP: sb('Pressure (station)', [{ data: sm('p'), color: 'var(--c-dew)', label: 'p', fmt: (x) => x.toFixed(1) }], 'hPa'),
    stW: sb('Wind', [{ data: sm('gust', 'speed'), color: 'var(--c-gust)', label: 'Gust', fmt: (x) => x.toFixed(1) }, { data: sm('wind', 'speed'), color: 'var(--c-wind)', label: 'Wind', fmt: (x) => x.toFixed(1) }], unitLabel(sys, 'speed'), { y: { zero: true } }),
  };
  const baro = A.baro;
  const bi = S.bias;
  const vs = (k) => bi.ver[k].stats();
  const src = S.sim ? html`${tag('SIMULATOR', 1)} ${SCENARIOS[S.sim.scenario]}` : S.edge.ok ? html`${tag('EDGE', 0)} ${S.cfg.edge.url}` : S.cfg.edge.url ? html`${tag('EDGE OFFLINE', 2)} ${S.cfg.edge.url}` : tag('NO SOURCE', 3);
  return {
    charts,
    html: html`<div class="grid wide">
      ${card('Telemetry source', html`<div style="margin-bottom:8px">${src}</div>
        <div class="row">${S.sim ? html`<select class="inp" style="width:auto" data-sel="scenario" aria-label="Scenario">${Object.entries(SCENARIOS).map(([k, v]) => html`<option value="${k}" ${S.sim.scenario === k ? 'selected' : ''}>${v}</option>`)}</select><button class="btn danger" data-act="simstop">Stop simulation</button>`
          : html`<button class="btn" data-act="simstart">Start simulator</button><button class="btn" data-act="settings" data-arg="edge">Connect edge service</button>`}
          <button class="btn" data-act="clearTel">Clear buffer</button></div>
        ${note('Live sensors override the model for the current hour only when the reading passes quality control (range, step, flat-line). A sensor marked bad is ignored and flagged. Simulated readings must never be used for real operations.', S.sim ? 'warn' : '')}`)}
      ${card('Live readings', snap ? html`<table class="table"><thead><tr><th>Sensor</th><th class="num">Value</th><th>QC</th><th>Used</th></tr></thead><tbody>
        ${Object.entries(FIELDS).filter(([k]) => isNum(snap[k])).map(([k, f]) => html`<tr><td>${f.label}</td><td class="num">${Number(snap[k].toFixed(k === 'p' ? 1 : 2))} ${f.unit}</td><td>${tag(flags[k] ?? '–', flags[k] === 'good' ? 0 : flags[k] === 'bad' ? 2 : 1)}</td><td>${A.live.fields.some((u) => u.toLowerCase().includes(f.label.split(' ')[0].toLowerCase())) ? '✓' : ''}</td></tr>`)}</tbody></table>` : empty('No live sensor data in the last 2 minutes.'))}
      ${card('Barometer', baro ? html`<div class="big">${fmt(sys, 'pressure', baro.pMsl, sys === 'imperial' ? 2 : 1)}<span class="u">${unitLabel(sys, 'pressure')} MSL</span></div>
        ${kv([['3 h tendency (tide-corrected)', isNum(baro.d3) ? `${baro.d3 >= 0 ? '+' : ''}${baro.d3.toFixed(1)} hPa` : 'needs 3 h of data'], ['Class', baro.cls.label], ['Outlook', baro.outlook.text], ['Fronts / squalls', baro.fronts.signals.length ? baro.fronts.signals.map((x) => x.text).join('; ') : 'none detected']])}
        ${note('The outlook is a rule-of-thumb heuristic from pressure trend, shown as an offline cross-check. It is not a calibrated forecast.')}` : empty('Needs a pressure sensor.'))}
      ${card('Forecast verification', html`<table class="table"><thead><tr><th>Variable</th><th class="num">Samples</th><th class="num">Bias</th><th class="num">MAE</th><th class="num">RMSE</th></tr></thead><tbody>
        ${[['t', 'Air temp °C'], ['rh', 'Humidity %'], ['w10', 'Wind m/s']].map(([k, l]) => { const s = vs(k); return html`<tr><td>${l}</td><td class="num">${s.n}</td><td class="num">${isNum(s.bias) ? s.bias.toFixed(2) : '–'}</td><td class="num">${isNum(s.mae) ? s.mae.toFixed(2) : '–'}</td><td class="num">${isNum(s.rmse) ? s.rmse.toFixed(2) : '–'}</td></tr>`; })}</tbody></table>
        ${note('Bias = model minus rover sensor. After 20+ samples the temperature bias adjusts the frost outlook. Verification only covers the period the rover was reporting.')}`)}
      ${items.length > 3 ? card('Last 3 hours', html`${chartBox('stT', 130, 'Air temp')}${chartBox('stP', 120, 'Pressure')}${chartBox('stW', 130, 'Wind')}`, { span: true }) : ''}
    </div>`,
  };
}

// ---------- fields ----------
function fields(S) {
  const cfg = S.cfg;
  return {
    charts: {},
    html: html`<div class="grid">${card('Fields', cfg.zones.length ? html`<table class="table"><thead><tr><th>Name</th><th>Crop</th><th>Sown</th><th></th></tr></thead><tbody>
      ${cfg.zones.map((z) => html`<tr><td>${z.id === cfg.activeZone ? html`<b style="color:var(--accent)">●</b> ` : ''}${z.name}<div class="faint mono" style="font-size:11px">${z.lat.toFixed(4)}, ${z.lon.toFixed(4)}</div></td><td>${z.crop}</td><td>${z.sowDate || '–'}</td>
        <td style="white-space:nowrap"><button class="btn sm" data-act="zone" data-arg="${z.id}">Use</button> <button class="btn sm" data-act="zoneEdit" data-arg="${z.id}">Edit</button> <button class="btn sm danger" data-act="zoneDel" data-arg="${z.id}">Delete</button></td></tr>`)}</tbody></table>` : empty('No fields yet. Use the polygon tool on the map to draw one.'), { right: html`<span class="faint">${cfg.zones.length}/50</span>` })}
      ${card('How fields work', html`${note('Choosing a field moves the forecast point to the field centre and applies its crop and sowing date. Fields are stored in this browser only.')}${note('Right-click the map to move the rover location without selecting a field.')}`)}</div>`,
  };
}

// ---------- log ----------
function logTab(S) {
  const A = S.A; const off = A.utcOffset;
  const log = S.log.slice().reverse().slice(0, 100);
  const gate = JSON.stringify(buildGate(A, S.cfg.mission), null, 2);
  return {
    charts: {},
    html: html`<div class="grid wide">
      ${card('Field brief', html`<div class="metar" id="briefline">${briefLine(A, S.cfg)}</div><div class="row" style="margin-top:8px"><button class="btn" data-act="copy" data-arg="brief">Copy</button><button class="btn" data-act="print">${raw('')}Print briefing</button><button class="btn" data-act="exportForecast">Forecast CSV</button></div>`, { span: true })}
      ${card('Decision log', html`<div class="row" style="margin-bottom:8px"><button class="btn" data-act="logNote">Add note</button><button class="btn" data-act="exportLog">Export CSV</button><button class="btn danger" data-act="clearLog">Clear</button></div>
        ${log.length ? html`<table class="table"><thead><tr><th>Time</th><th>Mission</th><th>Verdict</th><th>Detail</th></tr></thead><tbody>${log.map((e) => html`<tr><td class="mono">${fmtDay(e.t / 1000, off)} ${fmtHM(e.t / 1000, off)}</td><td>${missionById(e.mission).label}</td><td>${tag(LEVELS[e.level] ?? 'NOTE', e.level ?? 3)}</td><td>${e.note || e.text || ''}</td></tr>`)}</tbody></table>` : empty('Verdict changes are logged here automatically (kept on this device, last 500).')}`, { span: true })}
      ${card('Rover gate (JSON)', html`<pre class="metar" style="white-space:pre-wrap;user-select:all;max-height:300px;overflow:auto">${gate}</pre><div class="row" style="margin-top:8px"><button class="btn" data-act="copy" data-arg="gate">Copy</button></div>
        ${note('Machine-readable go / no-go for the vehicle controller. The consumer must treat an expired validUntil, or loss of the link, as NO_GO. The edge service publishes the same document over HTTP.', 'warn')}`, { span: true })}
    </div>`,
  };
}

const PANELS = { overview, spray, crop, water, rover, models, nowcast, sensors, fields, log: logTab };
export function renderPanel(S) {
  if (!S.A) return { html: html`<div class="empty">Loading…</div>`, charts: {} };
  const f = PANELS[S.cfg.tab] ?? overview;
  try { return f(S); } catch (e) {
    console.error('panel failed', S.cfg.tab, e);
    return { html: html`<div class="card"><div class="lbl">Panel error</div><p class="note bad">This view could not be rendered: ${e.message}. The verdict is unaffected.</p></div>`, charts: {} };
  }
}
export const tabsHTML = (S) => html`${TABS.map(([id, label]) => html`<button class="tab" role="tab" id="tab-${id}" aria-selected="${S.cfg.tab === id}" data-act="tab" data-arg="${id}">${label}</button>`)}`;
