// Solar yield, drive power and battery state-of-charge projection.
import { isNum, clamp } from './stats.js';
import { airDensity, relativeWind } from './thermo.js';

const G = 9.81;

/** PV power (W) from plane-of-array irradiance (W/m²) and ambient temperature. Cell temp from NOCT. */
export function panelPower(poa, tAmb, panel) {
  if (!isNum(poa) || poa <= 0) return 0;
  const tCell = (isNum(tAmb) ? tAmb : 25) + ((panel.noct - 20) / 800) * poa;
  const p = poa * panel.areaM2 * panel.eff * (1 + panel.gamma * (tCell - 25)) * panel.pr;
  return Math.max(0, p);
}

/**
 * Electrical drive power (W) for steady travel at vehicle.speedMs.
 *   mechanical = m g (Crr cosθ + sinθ) v  +  ½ ρ CdA v_air |v_air| v
 * v_air = v + headwind (negative tailwind assists). No regeneration: result is floored at 0.
 */
export function drivePower(vehicle, { slopeRad = 0, headwind = 0, rho = 1.2 } = {}) {
  const v = vehicle.speedMs;
  const roll = vehicle.massKg * G * (vehicle.crr * Math.cos(slopeRad) + Math.sin(slopeRad)) * v;
  const va = v + headwind;
  const aero = 0.5 * rho * vehicle.cdA * va * Math.abs(va) * v;
  return Math.max(0, (roll + aero) / (vehicle.driveEff ?? 0.7));
}

export const implementWatts = (missionId, loads) => ({ scout: loads.scoutW, spray: loads.sprayW, seed: loads.seedW, sample: loads.sampleW })[missionId] ?? 0;

/**
 * Hour-by-hour SoC projection.
 * @param rows derived rows; i0 = index of the current hour
 * @param o { soc0 %, startT, durationH, missionId, cfg (sanitised config) }
 * Loads: hotel always; implement + drive only while the mission runs (fractional overlap per hour).
 * Headwind: from the 10 m wind scaled to 2 m and the heading; with unknown heading the worst case (full headwind) is used.
 * Charging efficiency (MPPT) 0.95.
 */
export function projectSoC(rows, i0, o) {
  const { cfg } = o;
  const cap = cfg.battery.capWh;
  const v = { ...cfg.vehicle, driveEff: cfg.loads.driveEff };
  let soc = clamp(o.soc0, 0, 100);
  const out = [];
  let minSoc = soc;
  const dur = o.durationH * 3600;
  for (let i = i0; i < rows.length; i++) {
    const r = rows[i];
    const t0 = r.t;
    const t1 = t0 + 3600;
    const overlap = clamp((Math.min(t1, o.startT + dur) - Math.max(t0, o.startT)) / 3600, 0, 1);
    const solarW = panelPower(r.poa, r.t2, cfg.panel);
    const wind = isNum(r.w2) ? r.w2 : isNum(r.w10) ? r.w10 * 0.72 : 0;
    const head = isNum(cfg.vehicle.headingDeg) && isNum(r.wdir) ? relativeWind(wind, r.wdir, cfg.vehicle.headingDeg).head : wind;
    const rho = isNum(r.t2) && isNum(r.pmsl) ? airDensity(r.t2, r.pmsl) : 1.2;
    const driveW = o.durationH > 0 ? drivePower(v, { headwind: head, rho }) : 0;
    const loadW = cfg.loads.hotelW + overlap * (implementWatts(o.missionId, cfg.loads) + driveW);
    const dWh = solarW * 0.95 - loadW;
    soc = clamp(soc + (100 * dWh) / cap, 0, 100);
    minSoc = Math.min(minSoc, soc);
    out.push({ t: t0, soc, solarW, loadW, driveW: overlap > 0 ? driveW : 0, overlap });
    if (t1 > o.startT + dur + 3600 || i - i0 >= 71) break; // stop an hour after the mission ends
  }
  return { series: out, minSoc, endSoc: out.length ? out[out.length - 1].soc : soc, reserveOk: minSoc >= cfg.battery.reservePct };
}

/** Energy needed for the mission itself (Wh), ignoring solar. */
export function missionEnergyWh(cfg, missionId, durationH, headwind = 0) {
  const v = { ...cfg.vehicle, driveEff: cfg.loads.driveEff };
  return (cfg.loads.hotelW + implementWatts(missionId, cfg.loads) + drivePower(v, { headwind })) * durationH;
}

/** Solar energy (Wh) expected over the next `hours` hours from index i0. */
export function solarWh(rows, i0, hours, panel) {
  let wh = 0;
  for (let i = i0; i < Math.min(rows.length, i0 + hours); i++) wh += panelPower(rows[i].poa, rows[i].t2, panel);
  return wh;
}
