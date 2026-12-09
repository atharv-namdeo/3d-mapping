// Orchestrator: raw data + config → everything the UI (and the edge service) needs. Pure; time is injected.
import { isNum, mean, max as maxOf, min as minOf, sum } from './stats.js';
import { effectiveCrop, effectiveProduct } from './config.js';
import { getSoil } from './crops.js';
import { derive } from './derive.js';
import { indexAt, dayKey } from './series.js';
import { rulesFor, ensembleChecks, MISSIONS, LEVELS } from './gates.js';
import { hourlyVerdicts, lookahead, findWindows } from './planner.js';
import { consensus, overallConfidence, modelDeviation } from './consensus.js';
import { makeEnsemble } from './ensemble.js';
import { rainEta } from './nowcast.js';
import { dewPoint, seaLevelPressure } from './thermo.js';
import { compactionRisk, drydownEta } from './soil.js';
import { dailyStats, blightRisk, powderyMildew, frostOutlook, heatOutlook, plantingWindow, gddSeries, stageAt, kcAt } from './agro.js';
import { waterBalance } from './water.js';
import { projectSoC, solarWh, missionEnergyWh } from './energy.js';
import { tendency3h, outlook, tendencyClass, frontSignals } from './baro.js';
import { qualityFlags } from './sensors.js';

export const FRESH = { warnS: 3600, staleS: 6 * 3600, deadS: 24 * 3600 };

const civilKey = (iso) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86400000);

/** Telemetry fields that may override the model for "right now" and the row fields they replace. */
function applyLive(row, snap, flags, cur) {
  const used = [];
  const set = (k, v, tag) => { row[k] = v; used.push(tag); };
  if (cur && Math.abs(cur.t - row.t) <= 5400) {
    for (const [src, dst] of [['t2', 't2'], ['rh', 'rh'], ['w10', 'w10'], ['wdir', 'wdir'], ['gust', 'gust'], ['pmsl', 'pmsl'], ['cloud', 'cloud'], ['wcode', 'wcode']]) {
      if (isNum(cur[src])) row[dst] = cur[src];
    }
    row.td = null;
  }
  if (snap) {
    const ok = (k) => isNum(snap[k]) && flags[k] === 'good';
    if (ok('t')) { set('t2', snap.t, 'air temp'); row.td = null; }
    if (ok('rh')) { set('rh', snap.rh, 'humidity'); row.td = null; }
    if (ok('wind')) set('w10', snap.wind, 'wind'); // anemometer height is treated as 10 m-equivalent
    if (ok('gust')) set('gust', snap.gust, 'gust');
    if (ok('wdir')) set('wdir', snap.wdir, 'wind dir');
    if (ok('soilT')) set('ts6', snap.soilT, 'soil temp');
    if (ok('soilM')) { row.sm1 = row.sm3 = row.sm9 = snap.soilM; used.push('soil moisture'); }
    if (ok('ghi')) set('ghi', snap.ghi, 'irradiance');
  }
  return used;
}

/**
 * @param {object} inp
 *   cfg        sanitised config
 *   fc         normalizeForecast() result (required)
 *   models     { models, skipped, t } from normalizeModels() merge (optional)
 *   ens        { byModel } (optional)
 *   daily      normalizeDaily() (optional); archive: normalizeDaily() for older seasons (optional)
 *   air        { pm25, pm10, dust, aqi } (optional)
 *   telemetry  TelemetryBuffer items (optional); bias: BiasEMA (optional)
 *   sample     true when fc comes from the bundled demo file (never fit for decisions)
 *   nowMs      current time
 */
export function analyze(inp) {
  const { cfg, nowMs } = inp;
  const nowT = Math.floor(nowMs / 1000);
  const { lat, lon } = cfg.location;
  const soil = getSoil(cfg.soil.id);
  const crop = effectiveCrop(cfg);
  const product = effectiveProduct(cfg);
  const utcOffset = inp.fc.meta.utcOffset;
  const rows = inp.fc.rows.map((r) => ({ ...r }));
  const i0 = indexAt(rows, nowT);

  // ---- live sensors ----
  const hist = inp.telemetry ?? [];
  const flags = hist.length ? qualityFlags(hist, nowMs, {}) : {};
  const snap = (() => {
    const o = {};
    for (let i = hist.length - 1; i >= 0; i--) {
      const s = hist[i];
      if (nowMs - s.ts > 120000) break;
      for (const k of Object.keys(s)) if (!(k in o)) o[k] = s[k];
    }
    return Object.keys(o).length ? o : null;
  })();
  const modelNow = i0 >= 0 ? { ...rows[i0] } : null;
  let liveFields = [];
  if (i0 >= 0) liveFields = applyLive(rows[i0], snap, flags, inp.fc.current);

  derive(rows, { lat, lon, soil, vehicle: cfg.vehicle, battery: cfg.battery, panel: cfg.panel, heading: cfg.vehicle.headingDeg });

  // rain right now: take the worst of model hour, 15-min nowcast and rover gauge
  if (i0 >= 0) {
    const slots = inp.fc.m15.filter((s) => isNum(s.precip) && s.t > nowT - 900 && s.t <= nowT + 900);
    const r15 = slots.length ? Math.max(...slots.map((s) => s.precip * 4)) : 0;
    const gauge = snap && isNum(snap.rain) && flags.rain === 'good' ? snap.rain : 0;
    rows[i0].pr = Math.max(rows[i0].pr ?? 0, r15, gauge);
    if (gauge > 0) liveFields.push('rain gauge');
    if (snap && isNum(snap.battT) && flags.battT === 'good') { rows[i0].tbat = snap.battT; liveFields.push('battery temp'); }
  }

  // ---- data freshness ----
  const ageS = Math.max(0, nowT - Math.floor(inp.fc.meta.fetchedAt / 1000));
  const fresh = inp.sample
    ? { level: 2, grade: 'sample', ageS, text: 'SAMPLE DATA: bundled demo file, never use for operations' }
    : i0 < 0
      ? { level: 2, grade: 'dead', ageS, text: 'Forecast does not cover the current time' }
      : ageS > FRESH.deadS ? { level: 2, grade: 'dead', ageS, text: `Forecast is ${Math.round(ageS / 3600)} h old` }
      : ageS > FRESH.staleS ? { level: 1, grade: 'stale', ageS, text: `Forecast is ${Math.round(ageS / 3600)} h old` }
      : ageS > FRESH.warnS ? { level: 0, grade: 'aging', ageS, text: `Forecast is ${Math.round(ageS / 60)} min old` }
      : { level: 0, grade: 'fresh', ageS, text: 'Forecast is current' };

  // ---- models, confidence, ensemble ----
  const cons = inp.models && Object.keys(inp.models.models).length ? consensus(inp.models.models) : null;
  const mi0 = cons ? Math.max(0, cons.t.findIndex((t) => t >= Math.floor(nowT / 3600) * 3600)) : 0;
  const conf = cons ? overallConfidence(inp.models.models, cons, mi0, 24) : { grade: 'n/a', lowShare: 0, hours: [] };
  const margin = conf.grade === 'low' ? 1.25 : 1;
  const ens = inp.ens && inp.ens.byModel ? makeEnsemble(inp.ens.byModel) : null;
  const deviations = cons ? modelDeviation(inp.models.models, cons, mi0) : [];

  // ---- missions ----
  const missions = {};
  for (const m of MISSIONS) {
    const rules = rulesFor(m.id, cfg);
    const checks = ensembleChecks(m.id, cfg);
    const hourly = hourlyVerdicts(rows, rules, { m: margin, ens, checks });
    const strictHourly = hourlyVerdicts(rows, rules, { m: margin, ens, checks, tight: 0.05 });
    const dur = cfg.mission_h[m.id];
    const look = lookahead(hourly, i0, dur);
    const lookStrict = lookahead(strictHourly, i0, dur);
    let level = look.level;
    let strict = lookStrict.level;
    const reasons = look.reasons.slice();
    if (fresh.level > 0) {
      level = Math.max(level, fresh.level);
      strict = Math.max(strict, fresh.level);
      reasons.unshift({ id: 'data', label: 'Data freshness', field: 'data', kind: 'none', type: 'level', value: fresh.level, level: fresh.level, fill: 1, unknown: false, why: fresh.text, text: fresh.text });
    }
    const windows = findWindows(hourly, i0 < 0 ? 0 : i0, dur, { maxLevel: 0 });
    const cautionWindows = findWindows(hourly, i0 < 0 ? 0 : i0, dur, { maxLevel: 1 });
    missions[m.id] = { id: m.id, label: m.label, rules, hourly, look, level, strictLevel: strict, reasons, durationH: dur, windows, cautionWindows };
  }

  // ---- agronomy ----
  const days = dailyStats(rows, utcOffset);
  const blight = blightRisk(days);
  const mildew = powderyMildew(days);
  const biasT = inp.bias && inp.bias.samples() > 20 ? inp.bias.meanBias() : 0;
  const frost = frostOutlook(rows, utcOffset, crop, nowT, biasT);
  const heat = heatOutlook(days, rows, crop);
  const planting = plantingWindow(rows, utcOffset, crop, nowT);
  const todayKey = dayKey(nowT, utcOffset);

  // merged daily list: archive (old) + 92-day-past/16-day-future daily
  const dayMap = new Map();
  const addDays = (d) => { if (d) for (const x of d.days) dayMap.set(dayKey(x.t, d.utcOffset ?? utcOffset), x); };
  addDays(inp.archive);
  addDays(inp.daily);
  const dailyList = [...dayMap.entries()].sort((a, b) => a[0] - b[0]).map(([, x]) => x);

  let gdd = null;
  if (cfg.crop.sowDate && dailyList.length) {
    const sowKey = civilKey(cfg.crop.sowDate);
    const sowT = sowKey * 86400 - utcOffset + 43200;
    const firstKey = dayKey(dailyList[0].t, utcOffset);
    const series = gddSeries(dailyList, sowT, crop, utcOffset);
    const todayRow = series.find((s) => dayKey(s.t, utcOffset) === todayKey);
    const upTo = series.filter((s) => dayKey(s.t, utcOffset) < todayKey);
    const cumToDate = upTo.length ? upTo[upTo.length - 1].cum : 0;
    gdd = {
      series, cumToDate, today: todayRow?.gdd ?? null,
      stage: stageAt(cumToDate, crop),
      projected: series.filter((s) => dayKey(s.t, utcOffset) >= todayKey),
      complete: sowKey >= firstKey,
      daysSinceSow: Math.max(0, todayKey - sowKey),
      futureSow: sowKey > todayKey,
    };
  }

  let water = null;
  if (dailyList.length) {
    const startKey = cfg.soil.irrigStartDate ? civilKey(cfg.soil.irrigStartDate) : todayKey - 14;
    const gddByDay = gdd ? new Map(gdd.series.map((s) => [dayKey(s.t, utcOffset), s.cum])) : null;
    water = waterBalance(dailyList, { crop, soil, startT: startKey * 86400 - utcOffset + 43200, nowT, utcOffset, gddByDay });
    water.startKey = startKey;
    water.flooded = !!crop.flooded;
    const past = dailyList.filter((d) => dayKey(d.t, utcOffset) < todayKey);
    const last30 = past.slice(-30);
    water.rain30 = sum(last30.map((d) => d.precip));
    water.et030 = sum(last30.map((d) => d.et0));
    water.aridity = water.et030 > 0 ? water.rain30 / water.et030 : null;
    water.forecastRain7 = sum(dailyList.filter((d) => dayKey(d.t, utcOffset) >= todayKey).slice(0, 7).map((d) => d.precip));
  }

  // ---- rover: soil, energy ----
  const now = i0 >= 0 ? rows[i0] : null;
  const traf = now ? {
    index: now.traf, rel: now.smRel, theta: now.sm,
    compaction: compactionRisk(now.sm, soil, cfg.vehicle.groundPressureKpa),
    dry: drydownEta(rows, i0, cfg.vehicle.trafCaution),
  } : null;
  const selId = cfg.mission;
  const selM = missions[selId];
  const socTel = snap && isNum(snap.soc) && flags.soc === 'good' ? snap.soc : null;
  const soc0 = socTel ?? 80;
  let energy = null;
  if (i0 >= 0) {
    const bestWin = selM.windows.find((w) => w.best) ?? selM.windows[0] ?? null;
    energy = {
      soc0, socAssumed: socTel === null,
      nowPlan: projectSoC(rows, i0, { soc0, startT: rows[i0].t, durationH: selM.durationH, missionId: selId, cfg }),
      bestWindow: bestWin,
      windowPlan: bestWin ? projectSoC(rows, i0, { soc0, startT: bestWin.startT, durationH: selM.durationH, missionId: selId, cfg }) : null,
      solarNext12: solarWh(rows, i0, 12, cfg.panel),
      missionWh: missionEnergyWh(cfg, selId, selM.durationH, now.w2 ?? 0),
    };
  }

  // ---- nowcast + barometer ----
  const nowcast = rainEta(inp.fc.m15, nowT);
  const elev = inp.fc.meta.elevation ?? 0;
  const mslOf = (s) => seaLevelPressure(s.p, elev, isNum(s.t) ? s.t : (now?.t2 ?? 15));
  const pSamples = hist.filter((s) => isNum(s.p) && flags.p !== 'bad').map((s) => ({ ts: s.ts, p: mslOf(s), temp: s.t, wind: s.wind, gust: s.gust, wdir: s.wdir }));
  const d3 = pSamples.length ? tendency3h(pSamples, nowMs, lat, lon) : null;
  const baro = pSamples.length ? {
    pMsl: pSamples[pSamples.length - 1].p,
    d3, cls: tendencyClass(d3), outlook: outlook(d3, pSamples[pSamples.length - 1].p),
    fronts: frontSignals(hist.map((s) => ({ ts: s.ts, p: isNum(s.p) ? mslOf(s) : undefined, temp: s.t, wind: s.wind, gust: s.gust, wdir: s.wdir })), nowMs),
  } : null;

  // ---- hazards (alert conditions) ----
  const hazards = [];
  const sel = selM;
  const nextH = (n) => (i0 >= 0 ? rows.slice(i0, i0 + n + 1) : []);
  const nx2 = nextH(2);
  if (nx2.some((r) => r.light === 2)) hazards.push({ key: 'lightning', severity: 'critical', title: 'Thunderstorm risk', detail: 'Lightning / severe convection forecast within 2 h. Recall the rover to shelter.' });
  else if (nx2.some((r) => r.light === 1)) hazards.push({ key: 'convection', severity: 'warn', title: 'Convective instability', detail: 'CAPE and lifted index favour thunderstorms. Monitor the radar.' });
  const gStop = cfg.vehicle.gustStop;
  const gmax = maxOf(nx2.map((r) => r.gust));
  if (isNum(gmax) && gmax >= gStop) hazards.push({ key: 'gust', severity: 'critical', title: 'Damaging gusts', detail: `Gusts up to ${gmax.toFixed(1)} m/s expected within 2 h (limit ${gStop}).` });
  if (nowcast.available && nowcast.raining) hazards.push({ key: 'rain-now', severity: 'warn', title: 'Rain now', detail: 'Rain is falling or imminent per the 15-minute nowcast.' });
  else if (nowcast.available && nowcast.etaMin !== null && nowcast.etaMin <= 60) hazards.push({ key: 'rain-soon', severity: 'warn', title: `Rain in ~${nowcast.etaMin} min`, detail: 'Rain expected within the hour (interpolated model nowcast, not radar).' });
  const tonight = frost.find((f) => f.level > 0);
  if (tonight) hazards.push({ key: 'frost', severity: tonight.level === 2 ? 'critical' : 'warn', title: tonight.level === 2 ? 'Frost damage risk' : 'Frost watch', detail: `Field minimum ≈ ${tonight.tField.toFixed(1)} °C (model ${tonight.tModel.toFixed(1)} °C${tonight.radiative ? ', radiative cooling' : ''}). ${crop.name} critical: ${crop.frostCrit} °C.` });
  const hotDay = heat.find((h) => h.t0 >= nowT - 86400 && h.level > 0);
  if (hotDay) hazards.push({ key: 'heat', severity: hotDay.level === 2 ? 'warn' : 'info', title: 'Crop heat stress', detail: `Max ${hotDay.tmax.toFixed(0)} °C exceeds the ${crop.name} threshold (${crop.heatC} °C).` });
  const bl = blight.slice(-9).find((b) => b.t0 >= nowT - 86400 && (b.smith || b.hutton));
  if (bl) hazards.push({ key: 'blight', severity: 'warn', title: bl.smith ? 'Smith period (late blight)' : 'Hutton criteria met', detail: 'Conditions favour late blight in potato / tomato. Consider protective fungicide.' });
  if (water && water.needsWaterNow && !crop.flooded) hazards.push({ key: 'irrigate', severity: 'info', title: 'Irrigation due', detail: `Root-zone depletion ${water.today.dr.toFixed(0)} mm ≥ readily available ${water.RAW.toFixed(0)} mm.` });
  if (fresh.level > 0) hazards.push({ key: 'stale', severity: fresh.level === 2 ? 'critical' : 'warn', title: 'Forecast data not fresh', detail: fresh.text });
  if (baro && baro.fronts.level > 0) hazards.push({ key: 'front', severity: baro.fronts.level === 2 ? 'critical' : 'warn', title: 'Front / squall signature at the rover', detail: baro.fronts.signals.map((s) => s.text).join('; ') });
  if (energy && !energy.nowPlan.reserveOk) hazards.push({ key: 'battery', severity: 'warn', title: 'Battery reserve at risk', detail: `Projected minimum SoC ${energy.nowPlan.minSoc.toFixed(0)} % is below the ${cfg.battery.reservePct} % reserve for this mission.` });
  if (conf.grade === 'low') hazards.push({ key: 'lowconf', severity: 'info', title: 'Low model agreement', detail: 'Forecast models disagree. Caution thresholds are widened by 25 %.' });
  for (const [k, f] of Object.entries(flags)) if (f === 'bad') hazards.push({ key: `sensor-${k}`, severity: 'warn', title: `Sensor fault: ${k}`, detail: 'Reading outside its physical range. The model value is used instead.' });

  const A = {
    nowT, nowMs, i0, rows, now, modelNow, utcOffset, meta: inp.fc.meta, current: inp.fc.current,
    crop, soil, product, fresh, sample: !!inp.sample,
    live: { fields: liveFields, snap, flags },
    missions, selected: selId,
    confidence: conf, margin, consensus: cons, ens, deviations, skipped: inp.models?.skipped ?? [], modelErrors: inp.models?.errors ?? [],
    agro: { days, blight, mildew, frost, heat, planting, gdd, water, dailyList },
    rover: { traf, energy },
    nowcast, baro, hazards, air: inp.air ?? null,
    metarData: null,
  };
  return A;
}

/** Machine-readable gate for the rover. Consumers MUST treat an expired `validUntil` as NO_GO. */
export function buildGate(A, missionId, o = {}) {
  const m = A.missions[missionId];
  const issued = A.nowT;
  const validForS = o.validForS ?? 900;
  const level = m.level;
  const nextGo = m.windows.find((w) => w.endT > A.nowT) ?? null;
  return {
    schema: 1,
    mission: missionId,
    verdict: ['GO', 'CAUTION', 'NO_GO'][level],
    level,
    issued,
    validUntil: issued + validForS,
    dataAgeS: A.fresh.ageS,
    dataGrade: A.fresh.grade,
    sample: A.sample,
    liveSensors: A.live.fields,
    confidence: A.confidence.grade,
    reasons: m.reasons.slice(0, 6).map((r) => ({ id: r.id, label: r.label, level: r.level, value: isNum(r.value) ? Number(r.value.toFixed(3)) : null })),
    nextWindow: nextGo ? { start: nextGo.startT, end: nextGo.endT, latestStart: nextGo.latestStartT, quality: nextGo.quality } : null,
    note: 'Treat the gate as NO_GO when validUntil has passed or the link to this service is lost.',
  };
}

export { LEVELS };
