// Sun geometry (SunCalc, BSD-2) with north-based azimuth in degrees.
import SunCalc from '../../vendor/suncalc.mjs';

const R2D = 180 / Math.PI;

/** Sun elevation (deg above horizon) and azimuth (deg clockwise from north) at a unix-seconds time. */
export function sunPos(tSec, lat, lon) {
  const p = SunCalc.getPosition(new Date(tSec * 1000), lat, lon);
  return { elev: p.altitude * R2D, az: (((p.azimuth * R2D + 180) % 360) + 360) % 360 };
}

/** Sunrise / sunset (unix seconds) for the local day containing tSec. Null in polar day/night. */
export function sunTimes(tSec, lat, lon) {
  const s = SunCalc.getTimes(new Date(tSec * 1000), lat, lon);
  const f = (d) => (d instanceof Date && !Number.isNaN(d.getTime()) ? Math.round(d.getTime() / 1000) : null);
  return { sunrise: f(s.sunrise), sunset: f(s.sunset), solarNoon: f(s.solarNoon) };
}

/** Smallest absolute angle between two compass bearings, 0..180. */
export function angDiff(a, b) {
  const d = Math.abs((((a - b) % 360) + 540) % 360 - 180);
  return d;
}

/**
 * Glare risk for a camera-navigated vehicle: low sun in front of the vehicle.
 * Returns 0 (none) or 1 (advisory). Needs a heading; returns null when heading is unknown.
 */
export function glareLevel(elevDeg, azDeg, headingDeg, { maxElev = 10, halfAngle = 25 } = {}) {
  if (headingDeg == null || !Number.isFinite(headingDeg)) return null;
  if (elevDeg <= 0 || elevDeg > maxElev) return 0;
  return angDiff(azDeg, headingDeg) <= halfAngle ? 1 : 0;
}

/**
 * Plane-of-array irradiance from DNI / DHI / GHI by isotropic-sky transposition (Liu–Jordan).
 * tilt: panel tilt from horizontal (deg). panelAz: compass azimuth the panel faces (deg from north).
 */
export function planeOfArray({ dni, dhi, ghi }, sun, tiltDeg, panelAzDeg, albedo = 0.2) {
  if (![dni, dhi, ghi].every(Number.isFinite) || sun.elev <= 0) return 0;
  const b = (tiltDeg * Math.PI) / 180;
  const z = ((90 - sun.elev) * Math.PI) / 180;
  const dAz = ((sun.az - panelAzDeg) * Math.PI) / 180;
  const cosInc = Math.cos(z) * Math.cos(b) + Math.sin(z) * Math.sin(b) * Math.cos(dAz);
  const beam = Math.max(0, dni * cosInc);
  const diffuse = dhi * (1 + Math.cos(b)) / 2;
  const reflected = ghi * albedo * (1 - Math.cos(b)) / 2;
  return beam + diffuse + reflected;
}
