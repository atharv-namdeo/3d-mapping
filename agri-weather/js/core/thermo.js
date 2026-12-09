// Thermodynamic and wind helper formulas. T in °C, RH in %, pressure in hPa unless stated.
import { clamp, isNum } from './stats.js';

/** Saturation vapour pressure, kPa (Tetens / FAO-56 eq. 11). */
export const satVapPressure = (T) => 0.6108 * Math.exp((17.27 * T) / (T + 237.3));

/** Dew point (Magnus), °C. */
export function dewPoint(T, RH) {
  const rh = clamp(RH, 1, 100);
  const g = Math.log(rh / 100) + (17.27 * T) / (T + 237.3);
  return (237.3 * g) / (17.27 - g);
}

/** Wet-bulb temperature, Stull (2011). Valid for RH 5–99 % and T −20…50 °C; error < 1 °C. */
export function wetBulb(T, RH) {
  const rh = clamp(RH, 5, 99);
  return (
    T * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) +
    Math.atan(T + rh) -
    Math.atan(rh - 1.676331) +
    0.00391838 * rh ** 1.5 * Math.atan(0.023101 * rh) -
    4.686035
  );
}

/** Delta-T (T − Tw), the spray-evaporation index. */
export const deltaT = (T, RH) => T - wetBulb(T, RH);

/** Vapour pressure deficit, kPa. */
export const vpd = (T, RH) => satVapPressure(T) * (1 - clamp(RH, 0, 100) / 100);

/** NWS heat index (Rothfusz regression with the standard adjustments). Input/Output °C. */
export function heatIndex(Tc, RH) {
  const T = (Tc * 9) / 5 + 32;
  let hi = 0.5 * (T + 61.0 + (T - 68.0) * 1.2 + RH * 0.094);
  if ((hi + T) / 2 >= 80) {
    hi =
      -42.379 +
      2.04901523 * T +
      10.14333127 * RH -
      0.22475541 * T * RH -
      0.00683783 * T * T -
      0.05481717 * RH * RH +
      0.00122874 * T * T * RH +
      0.00085282 * T * RH * RH -
      0.00000199 * T * T * RH * RH;
    if (RH < 13 && T >= 80 && T <= 112) hi -= ((13 - RH) / 4) * Math.sqrt((17 - Math.abs(T - 95)) / 17);
    else if (RH > 85 && T >= 80 && T <= 87) hi += ((RH - 85) / 10) * ((87 - T) / 5);
  }
  return ((hi - 32) * 5) / 9;
}

/** Wind chill (Environment Canada / NWS). T °C, v km/h. Returns T when outside the valid range. */
export function windChill(T, vKmh) {
  if (T > 10 || vKmh <= 4.8) return T;
  const p = vKmh ** 0.16;
  return 13.12 + 0.6215 * T - 11.37 * p + 0.3965 * T * p;
}

/** Lifting condensation level above ground, metres (Espy approximation). */
export const lclHeight = (T, Td) => Math.max(0, 125 * (T - Td));

/** Reduce station pressure to sea level (QNH-style), hPa. h metres, T °C. */
export function seaLevelPressure(pStation, h, T) {
  return pStation * Math.pow(1 - (0.0065 * h) / (T + 0.0065 * h + 273.15), -5.257);
}

/** Wind speed scaled between heights with the neutral log law. z0 = surface roughness (m). */
export function windAtHeight(u, zFrom, zTo, z0 = 0.03) {
  if (!isNum(u)) return NaN;
  const a = Math.log(Math.max(zTo, z0 * 1.01) / z0);
  const b = Math.log(Math.max(zFrom, z0 * 1.01) / z0);
  return (u * a) / b;
}

/** Shift an air temperature to another elevation with a lapse rate (K/m). */
export const lapseAdjust = (T, dz, lapse = 0.0065) => T - lapse * dz;

/**
 * Relative wind for a vehicle. windFromDeg: meteorological direction the wind blows FROM.
 * headingDeg: direction the vehicle points. Returns the head/cross components (m/s):
 * head > 0 is a headwind, cross > 0 is wind from the vehicle's right (starboard).
 */
export function relativeWind(speed, windFromDeg, headingDeg) {
  const rel = (((windFromDeg - headingDeg) % 360) + 360) % 360; // 0 = from dead ahead
  const r = (rel * Math.PI) / 180;
  return { relDeg: rel, head: speed * Math.cos(r), cross: speed * Math.sin(r) };
}

/** Beaufort number from m/s. */
export function beaufort(ms) {
  const lim = [0.3, 1.6, 3.4, 5.5, 8.0, 10.8, 13.9, 17.2, 20.8, 24.5, 28.5, 32.7];
  let n = 0;
  while (n < lim.length && ms >= lim[n]) n++;
  return n;
}

/** Air density from T (°C) and pressure (hPa), kg/m³ (dry-air approximation). */
export const airDensity = (T, pHpa) => (pHpa * 100) / (287.058 * (T + 273.15));
