// Configuration defaults + sanitising. Anything loaded from storage / import / the network passes through sanitize()
// so unknown keys are dropped and out-of-range numbers fall back to the default.
import { isNum } from './stats.js';
import { CROPS, SOILS, PRODUCTS } from './crops.js';

export const DEFAULT_LOCATION = { lat: 19.9975, lon: 73.7898, name: 'Nashik, Maharashtra, India' };

export function defaults() {
  return {
    version: 1,
    location: { ...DEFAULT_LOCATION },
    units: 'metric', // metric | imperial | knots
    theme: 'night', // night | sun | red | auto
    mission: 'spray',
    audio: false,
    tab: 'overview',
    vehicle: {
      name: 'Rover-1',
      massKg: 120,
      groundPressureKpa: 35,
      crr: 0.08, // rolling resistance coefficient on soft soil
      cdA: 0.8, // drag area, m²
      speedMs: 1.0,
      headingDeg: null,
      camNav: true,
      nightOps: false, // false: darkness is a CAUTION for camera-navigated vehicles
      windCaution: 10, windStop: 14, // m/s sustained at 10 m
      gustCaution: 14, gustStop: 18,
      rainCaution: 0.5, rainStop: 2.5, // mm/h
      tAmbCaution: 40, tAmbStop: 48,
      tColdCaution: 2, tColdStop: -10,
      visCaution: 500, visStop: 200, // m
      trafCaution: 50, trafStop: 25, // index 0..100
    },
    battery: { capWh: 2000, reservePct: 20, tCaution: 45, tStop: 60, chargeMinC: 0, selfHeatK: 8, sunHeatK: 6 },
    panel: { areaM2: 1.0, eff: 0.2, pr: 0.85, noct: 45, gamma: -0.004, tiltDeg: 20, azDeg: 0 }, // azDeg: Open-Meteo convention, 0 = south
    loads: { hotelW: 30, scoutW: 40, sprayW: 120, seedW: 90, sampleW: 80, driveEff: 0.7 },
    mission_h: { scout: 2, spray: 2, seed: 3, sample: 2 },
    crop: { id: 'maize', sowDate: '', tbase: null, tcap: null, gddMat: null, soilTempMin: null, frostCrit: null, heatC: null },
    soil: { id: 'loam', irrigStartDate: '' },
    product: { id: 'contact_herbicide', rainfastH: null },
    zones: [], // fields: {id,name,lat,lon,poly:[[lat,lon]...],crop,sowDate}
    activeZone: null,
    edge: { url: '', token: '' },
  };
}

const NUM = {
  'vehicle.massKg': [1, 20000], 'vehicle.groundPressureKpa': [1, 500], 'vehicle.crr': [0.005, 0.5], 'vehicle.cdA': [0.01, 20],
  'vehicle.speedMs': [0.05, 15], 'vehicle.headingDeg': [0, 360, true],
  'vehicle.windCaution': [1, 60], 'vehicle.windStop': [1, 80], 'vehicle.gustCaution': [1, 80], 'vehicle.gustStop': [1, 100],
  'vehicle.rainCaution': [0, 50], 'vehicle.rainStop': [0, 100], 'vehicle.tAmbCaution': [10, 70], 'vehicle.tAmbStop': [10, 80],
  'vehicle.tColdCaution': [-40, 30], 'vehicle.tColdStop': [-60, 30], 'vehicle.visCaution': [10, 20000], 'vehicle.visStop': [10, 20000],
  'vehicle.trafCaution': [0, 100], 'vehicle.trafStop': [0, 100],
  'battery.capWh': [10, 1e6], 'battery.reservePct': [0, 90], 'battery.tCaution': [0, 80], 'battery.tStop': [0, 100],
  'battery.chargeMinC': [-30, 20], 'battery.selfHeatK': [0, 60], 'battery.sunHeatK': [0, 40],
  'panel.areaM2': [0, 100], 'panel.eff': [0.01, 0.5], 'panel.pr': [0.3, 1], 'panel.noct': [30, 70], 'panel.gamma': [-0.01, 0],
  'panel.tiltDeg': [0, 90], 'panel.azDeg': [-180, 180],
  'loads.hotelW': [0, 1e5], 'loads.scoutW': [0, 1e5], 'loads.sprayW': [0, 1e5], 'loads.seedW': [0, 1e5], 'loads.sampleW': [0, 1e5], 'loads.driveEff': [0.1, 1],
  'mission_h.scout': [0.5, 24], 'mission_h.spray': [0.5, 24], 'mission_h.seed': [0.5, 24], 'mission_h.sample': [0.5, 24],
  'crop.tbase': [-5, 30, true], 'crop.tcap': [10, 50, true], 'crop.gddMat': [100, 6000, true], 'crop.soilTempMin': [-5, 30, true],
  'crop.frostCrit': [-20, 10, true], 'crop.heatC': [20, 50, true], 'product.rainfastH': [0, 48, true],
};

const get = (o, path) => path.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
const set = (o, path, v) => {
  const ks = path.split('.');
  let cur = o;
  for (let i = 0; i < ks.length - 1; i++) cur = cur[ks[i]];
  cur[ks[ks.length - 1]] = v;
};

const validDate = (s) => typeof s === 'string' && (s === '' || (/^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))));
const str = (s, max = 80) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f<>]/g, '').slice(0, max) : '');

/** Merge an untrusted object onto defaults. Never throws; never returns out-of-range numbers. */
export function sanitize(input) {
  const out = defaults();
  const src = input && typeof input === 'object' ? input : {};
  for (const [path, [lo, hi, nullable]] of Object.entries(NUM)) {
    const v = get(src, path);
    if (v === null && nullable) set(out, path, null);
    else if (isNum(v) && v >= lo && v <= hi) set(out, path, v);
  }
  const l = src.location;
  if (l && isNum(l.lat) && isNum(l.lon) && Math.abs(l.lat) <= 90 && Math.abs(l.lon) <= 180) {
    out.location = { lat: l.lat, lon: l.lon, name: str(l.name, 120) || `${l.lat.toFixed(4)}, ${l.lon.toFixed(4)}` };
  }
  if (['metric', 'imperial', 'knots'].includes(src.units)) out.units = src.units;
  if (['night', 'sun', 'red', 'auto'].includes(src.theme)) out.theme = src.theme;
  if (['scout', 'spray', 'seed', 'sample'].includes(src.mission)) out.mission = src.mission;
  if (typeof src.audio === 'boolean') out.audio = src.audio;
  if (typeof src.tab === 'string' && /^[a-z]{3,12}$/.test(src.tab)) out.tab = src.tab;
  if (typeof src.vehicle?.camNav === 'boolean') out.vehicle.camNav = src.vehicle.camNav;
  if (typeof src.vehicle?.nightOps === 'boolean') out.vehicle.nightOps = src.vehicle.nightOps;
  if (typeof src.vehicle?.name === 'string') out.vehicle.name = str(src.vehicle.name, 40) || out.vehicle.name;
  if (src.crop && CROPS[src.crop.id]) out.crop.id = src.crop.id;
  if (src.crop && validDate(src.crop.sowDate)) out.crop.sowDate = src.crop.sowDate;
  if (src.soil && SOILS[src.soil.id]) out.soil.id = src.soil.id;
  if (src.soil && validDate(src.soil.irrigStartDate)) out.soil.irrigStartDate = src.soil.irrigStartDate;
  if (src.product && PRODUCTS[src.product.id]) out.product.id = src.product.id;
  if (Array.isArray(src.zones)) {
    out.zones = src.zones.slice(0, 50).map(sanitizeZone).filter(Boolean);
  }
  if (typeof src.activeZone === 'string' && out.zones.some((z) => z.id === src.activeZone)) out.activeZone = src.activeZone;
  if (src.edge && typeof src.edge.url === 'string' && /^https?:\/\/[^\s]{1,200}$/.test(src.edge.url)) out.edge.url = src.edge.url.replace(/\/+$/, '');
  if (src.edge && typeof src.edge.token === 'string') out.edge.token = src.edge.token.slice(0, 200);
  // keep thresholds coherent: stop must be at least as severe as caution
  const v = out.vehicle;
  v.windStop = Math.max(v.windStop, v.windCaution);
  v.gustStop = Math.max(v.gustStop, v.gustCaution);
  v.rainStop = Math.max(v.rainStop, v.rainCaution);
  v.tAmbStop = Math.max(v.tAmbStop, v.tAmbCaution);
  v.tColdStop = Math.min(v.tColdStop, v.tColdCaution);
  v.visStop = Math.min(v.visStop, v.visCaution);
  v.trafStop = Math.min(v.trafStop, v.trafCaution);
  out.battery.tStop = Math.max(out.battery.tStop, out.battery.tCaution);
  return out;
}

export function sanitizeZone(z) {
  if (!z || typeof z !== 'object') return null;
  const poly = Array.isArray(z.poly)
    ? z.poly.filter((p) => Array.isArray(p) && isNum(p[0]) && isNum(p[1]) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180).slice(0, 200)
    : [];
  if (!isNum(z.lat) || !isNum(z.lon) || Math.abs(z.lat) > 90 || Math.abs(z.lon) > 180) return null;
  return {
    id: typeof z.id === 'string' && /^[\w-]{1,40}$/.test(z.id) ? z.id : `z${Math.random().toString(36).slice(2, 9)}`,
    name: str(z.name, 60) || 'Field',
    lat: z.lat,
    lon: z.lon,
    poly,
    crop: CROPS[z.crop] ? z.crop : 'maize',
    sowDate: validDate(z.sowDate) ? z.sowDate : '',
  };
}

/** Effective crop parameters = preset overlaid with user overrides. */
export function effectiveCrop(cfg) {
  const base = CROPS[cfg.crop.id] || CROPS.custom;
  const o = {};
  for (const k of ['tbase', 'tcap', 'gddMat', 'soilTempMin', 'frostCrit', 'heatC']) o[k] = cfg.crop[k] ?? base[k];
  return { ...base, ...o, id: cfg.crop.id };
}
export function effectiveProduct(cfg) {
  const base = PRODUCTS[cfg.product.id] || PRODUCTS.contact_herbicide;
  return { ...base, rainfastH: cfg.product.rainfastH ?? base.rainfastH, id: cfg.product.id };
}
