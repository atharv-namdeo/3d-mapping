// Go / Caution / No-Go rule engine. Pure functions over derived hourly rows.
//
// Levels: 0 = GO, 1 = CAUTION, 2 = NO-GO. The verdict for an hour is the worst level of any rule.
// Fail-safe: a missing *critical* input (wind, gust, rain) yields CAUTION and says so, never a silent GO.
import { isNum, clamp } from './stats.js';
import { effectiveCrop, effectiveProduct } from './config.js';
import { getSoil } from './crops.js';

export const LEVELS = ['GO', 'CAUTION', 'NO-GO'];
export const SYMBOL = ['●', '▲', '■'];

export const MISSIONS = [
  { id: 'scout', label: 'Scout', long: 'Scouting / imaging', hint: 'Driving, cameras, no implement' },
  { id: 'spray', label: 'Spray', long: 'Spraying', hint: 'Drift, evaporation and rain-fastness matter' },
  { id: 'seed', label: 'Seed', long: 'Seeding / planting', hint: 'Soil temperature, moisture and rain' },
  { id: 'sample', label: 'Soil sample', long: 'Soil sampling', hint: 'Soil must not be frozen or saturated' },
];
export const missionById = (id) => MISSIONS.find((m) => m.id === id) || MISSIONS[0];

const max = (id, label, field, caution, stop, o = {}) => ({ id, label, field, type: 'max', caution, stop, ...o });
const min = (id, label, field, caution, stop, o = {}) => ({ id, label, field, type: 'min', caution, stop, ...o });
const band = (id, label, field, goLo, goHi, stopLo, stopHi, o = {}) => ({ id, label, field, type: 'band', goLo, goHi, stopLo, stopHi, ...o });
const lvl = (id, label, field, o = {}) => ({ id, label, field, type: 'level', ...o });

/** Build the rule list for one mission from the (sanitised) configuration. */
export function rulesFor(missionId, cfg) {
  const v = cfg.vehicle;
  const crop = effectiveCrop(cfg);
  const prod = effectiveProduct(cfg);
  const rules = [];

  // ----- shared safety rules -----
  rules.push(
    max('wind', 'Wind (10 m)', 'w10', v.windCaution, v.windStop, { kind: 'speed', critical: true, widen: true, why: 'Sustained wind loads the vehicle and implement.' }),
    max('gust', 'Gust', 'gust', v.gustCaution, v.gustStop, { kind: 'speed', critical: true, widen: true, why: 'Gusts cause tip-over and implement damage.' }),
    lvl('light', 'Lightning / convection', 'light', { critical: true, why: 'CAPE, lifted index and thunderstorm weather codes. Recall on NO-GO.' }),
    max('hot', 'Air temperature', 't2', v.tAmbCaution, v.tAmbStop, { kind: 'temp', ref: 25, why: 'Motor and battery derating, operator safety.' }),
    min('cold', 'Cold', 't2', v.tColdCaution, v.tColdStop, { kind: 'temp', ref: 20, why: 'Frost, ice and battery charge limits.' }),
    lvl('ice', 'Ice / frost', 'ice', { why: 'Freezing rain or ground frost: poor traction, icing.' }),
  );
  if (cfg.battery) {
    rules.push(max('bat', 'Battery temp (est.)', 'tbat', cfg.battery.tCaution, cfg.battery.tStop, { kind: 'temp', ref: 25, why: 'Estimated pack temperature = ambient + self-heating + sun load. Replaced by the live sensor when connected.' }));
  }
  if (v.camNav) {
    rules.push(
      min('vis', 'Visibility', 'vis', v.visCaution, v.visStop, { kind: 'dist', ref: 10000, why: 'Camera / lidar navigation degrades in fog and dust.' }),
      lvl('glare', 'Sun glare', 'glare', { why: 'Low sun ahead blinds the cameras. Set the vehicle heading in Settings.' }),
    );
    if (!v.nightOps) rules.push(lvl('dark', 'Darkness', 'dark', { why: 'Camera navigation needs daylight or lighting. Enable "Night operations" in Settings if the rover is equipped.' }));
  }

  // rain: mission specific
  if (missionId === 'spray') {
    rules.push(max('rain', 'Rain rate', 'pr', 0.1, 0.2, { kind: 'rate', critical: true, widen: true, why: 'Rain washes product off the leaf and causes runoff.' }));
  } else if (missionId === 'seed') {
    rules.push(max('rain', 'Rain rate', 'pr', 0.1, 1.0, { kind: 'rate', critical: true, widen: true, why: 'Rain during seeding crusts and washes seed.' }));
  } else {
    rules.push(max('rain', 'Rain rate', 'pr', v.rainCaution, v.rainStop, { kind: 'rate', critical: true, widen: true, why: 'Rain reduces traction and sensor quality.' }));
  }
  rules.push(min('traf', 'Soil trafficability', 'traf', v.trafCaution, v.trafStop, { kind: 'idx', ref: 100, why: 'Wet soil means wheel slip, rutting and compaction (index 0–100).' }));

  // ----- mission specific -----
  if (missionId === 'spray') {
    rules.push(
      band('wind2', 'Wind at boom height (2 m)', 'w2', 0.83, 4.17, 0.5, 5.56, { kind: 'speed', why: 'Too calm risks an inversion; too windy causes drift. Target ≈ 3–15 km/h.' }),
      max('sgust', 'Gust (spray limit)', 'gust', 5.5, 6.9, { kind: 'speed', widen: true, why: 'Gusts above ≈ 25 km/h make drift unpredictable.' }),
      band('dT', 'Delta-T', 'dT', 2, 8, 1, 10, { kind: 'dtemp', why: 'T − wet-bulb. Above ≈ 8–10 °C droplets evaporate before landing; below 2 they run off.' }),
      band('stemp', 'Spray temperature', 't2', 5, prod.tMax, 2, prod.tMax + 4, { kind: 'temp', why: 'Product-specific upper limit (volatility, evaporation).' }),
      min('srh', 'Relative humidity', 'rh', 50, 30, { kind: 'pct', ref: 90, why: 'Dry air evaporates fine droplets.' }),
      lvl('inv', 'Temperature inversion', 'inv', { why: 'Warm air aloft traps fine droplets near the ground and carries them off-target.' }),
      min('rainfast', `Rain-free hours ahead (need ≥ ${prod.rainfastH} h)`, 'dryAhead', prod.rainfastH, prod.rainfastH / 2, { kind: 'hours', ref: prod.rainfastH + 6, widen: true, why: 'Product needs this long to become rain-fast.' }),
      max('pop', 'Rain probability', 'pop', 40, 70, { kind: 'pct', why: 'Model probability of precipitation.' }),
    );
  } else if (missionId === 'seed') {
    rules.push(
      min('stemp6', 'Soil temp (6 cm)', 'ts6', crop.soilTempMin, crop.soilTempMin - 3, { kind: 'temp', ref: crop.soilTempMin + 8, why: `${crop.name} needs ≥ ${crop.soilTempMin} °C for reliable germination.` }),
      min('sdry', 'Seedbed moisture (÷ field capacity)', 'smRel', 0.5, null, { kind: 'ratio', ref: 1, why: 'Dry seedbed → poor, uneven emergence. Advisory only.' }),
      max('rain24', 'Rain in next 24 h', 'rain24', 15, 40, { kind: 'precip', why: 'Heavy rain after seeding washes out seed and crusts the surface.' }),
      max('pop', 'Rain probability', 'pop', 40, 70, { kind: 'pct', why: 'Model probability of precipitation.' }),
    );
  } else if (missionId === 'sample') {
    rules.push(min('sfrozen', 'Soil temp (6 cm)', 'ts6', 2, 0, { kind: 'temp', ref: 15, why: 'Frozen soil cannot be sampled and damages the probe.' }));
  }
  return rules;
}

// ---------- evaluation ----------
const tightMax = (thr, t) => (isNum(thr) ? thr - t * Math.abs(thr) : thr);
const tightMin = (thr, t) => (isNum(thr) ? thr + t * Math.abs(thr) : thr);

/**
 * Evaluate one rule against one row.
 * opts.m    ≥ 1: low-confidence margin factor — loosens the CAUTION trigger on rules flagged `widen`.
 * opts.tight 0..0.2: tighten every threshold by this fraction (used for hysteresis "clearly better" checks).
 */
export function evalRule(rule, row, opts = {}) {
  const m = opts.m ?? 1;
  const t = opts.tight ?? 0;
  const raw = row[rule.field];
  const res = { id: rule.id, label: rule.label, field: rule.field, kind: rule.kind || 'none', type: rule.type, why: rule.why || '', value: null, level: 0, fill: 0, unknown: false };
  if (rule.type === 'level') {
    if (!isNum(raw)) { res.unknown = true; res.level = rule.critical ? 1 : 0; return res; }
    res.value = raw;
    res.level = clamp(Math.round(raw), 0, 2);
    res.fill = res.level / 2;
    return res;
  }
  if (!isNum(raw)) {
    res.unknown = true;
    res.level = rule.critical ? 1 : 0;
    Object.assign(res, limitsOf(rule));
    return res;
  }
  res.value = raw;
  if (rule.type === 'max') {
    let c = tightMax(rule.caution, t);
    const s = tightMax(rule.stop, t);
    if (rule.widen && m > 1 && isNum(c) && c > 0) c = c / m;
    res.caution = c; res.stop = s;
    res.level = isNum(s) && raw >= s ? 2 : isNum(c) && raw >= c ? 1 : 0;
    const ref = rule.ref ?? 0;
    const top = isNum(s) ? s : isNum(c) ? c * 1.5 : ref + 1;
    res.fill = clamp((raw - ref) / (top - ref || 1), 0, 1.5);
  } else if (rule.type === 'min') {
    let c = tightMin(rule.caution, t);
    const s = tightMin(rule.stop, t);
    if (rule.widen && m > 1 && isNum(c) && c > 0) c = c * m;
    res.caution = c; res.stop = s;
    res.level = isNum(s) && raw <= s ? 2 : isNum(c) && raw <= c ? 1 : 0;
    const ref = rule.ref ?? (isNum(c) ? c * 2 : 1);
    const bottom = isNum(s) ? s : isNum(c) ? c - Math.abs(c) * 0.5 - 1 : ref - 1;
    res.fill = clamp((ref - raw) / (ref - bottom || 1), 0, 1.5);
  } else if (rule.type === 'band') {
    const hw = (rule.goHi - rule.goLo) / 2;
    const sh = t * hw;
    const goLo = rule.goLo + sh;
    const goHi = rule.goHi - sh;
    res.goLo = goLo; res.goHi = goHi; res.stopLo = rule.stopLo; res.stopHi = rule.stopHi;
    if (raw < rule.stopLo || raw > rule.stopHi) res.level = 2;
    else if (raw < goLo || raw > goHi) res.level = 1;
    const c = (goLo + goHi) / 2;
    if (raw >= goLo && raw <= goHi) res.fill = 0.4 * Math.abs(raw - c) / (hw || 1);
    else if (raw < goLo) res.fill = 0.4 + (0.6 * (goLo - raw)) / (goLo - rule.stopLo || 1);
    else res.fill = 0.4 + (0.6 * (raw - goHi)) / (rule.stopHi - goHi || 1);
    res.fill = clamp(res.fill, 0, 1.5);
  }
  return res;
}

function limitsOf(rule) {
  if (rule.type === 'band') return { goLo: rule.goLo, goHi: rule.goHi, stopLo: rule.stopLo, stopHi: rule.stopHi };
  return { caution: rule.caution, stop: rule.stop };
}

/** Evaluate all rules for a row. Returns { level, results } with results sorted worst-first. */
export function evalRules(rules, row, opts = {}) {
  const results = rules.map((r) => evalRule(r, row, opts));
  let level = 0;
  for (const r of results) if (r.level > level) level = r.level;
  results.sort((a, b) => b.level - a.level || b.fill - a.fill);
  return { level, results };
}

// ---------- probabilistic (ensemble) gates ----------
/** Ensemble exceedance-probability thresholds → level. P ≥ 30 % = NO-GO, P ≥ 10 % = CAUTION. */
export const probLevel = (p) => (!isNum(p) ? 0 : p >= 0.3 ? 2 : p >= 0.1 ? 1 : 0);

/** Which ensemble exceedance checks apply to a mission. variable keys follow normalizeEnsemble(). */
export function ensembleChecks(missionId, cfg) {
  const v = cfg.vehicle;
  const checks = [
    { id: 'e_gust', label: `P(gust > ${v.gustStop} m/s)`, varKey: 'gust', thr: v.gustStop },
    { id: 'e_wind', label: `P(wind > ${v.windStop} m/s)`, varKey: 'w10', thr: v.windStop },
  ];
  if (missionId === 'spray') checks.push({ id: 'e_rain', label: 'P(rain > 0.2 mm/h)', varKey: 'precip', thr: 0.2 });
  else if (missionId === 'seed') checks.push({ id: 'e_rain', label: 'P(rain > 1 mm/h)', varKey: 'precip', thr: 1.0 });
  else checks.push({ id: 'e_rain', label: `P(rain > ${v.rainStop} mm/h)`, varKey: 'precip', thr: v.rainStop });
  if (missionId === 'spray') checks.push({ id: 'e_sgust', label: 'P(gust > 6.9 m/s)', varKey: 'gust', thr: 6.9 });
  return checks;
}

/** Soil preset for a config. */
export const soilOf = (cfg) => getSoil(cfg.soil.id);
