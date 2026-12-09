// Everything inside the engine is SI-ish: °C, m/s, mm, hPa, m, W/m². Conversion happens only at display time.
import { isNum } from './stats.js';

// kind -> [label, convert(SI), defaultDigits]
const T = {
  metric: {
    temp: ['°C', (c) => c, 0],
    dtemp: ['°C', (c) => c, 1],
    speed: ['km/h', (v) => v * 3.6, 0],
    precip: ['mm', (v) => v, 1],
    rate: ['mm/h', (v) => v, 1],
    pressure: ['hPa', (v) => v, 0],
    dist: ['km', (m) => m / 1000, 1],
    alt: ['m', (m) => m, 0],
  },
  imperial: {
    temp: ['°F', (c) => (c * 9) / 5 + 32, 0],
    dtemp: ['°F', (c) => (c * 9) / 5, 1],
    speed: ['mph', (v) => v * 2.2369363, 0],
    precip: ['in', (v) => v / 25.4, 2],
    rate: ['in/h', (v) => v / 25.4, 2],
    pressure: ['inHg', (v) => v * 0.02953, 2],
    dist: ['mi', (m) => m / 1609.344, 1],
    alt: ['ft', (m) => m * 3.2808399, 0],
  },
  knots: {
    temp: ['°C', (c) => c, 0],
    dtemp: ['°C', (c) => c, 1],
    speed: ['kt', (v) => v * 1.9438445, 0],
    precip: ['mm', (v) => v, 1],
    rate: ['mm/h', (v) => v, 1],
    pressure: ['hPa', (v) => v, 0],
    dist: ['NM', (m) => m / 1852, 1],
    alt: ['ft', (m) => m * 3.2808399, 0],
  },
};

export const SYSTEMS = Object.keys(T);

export function conv(sys, kind, v) {
  const e = (T[sys] || T.metric)[kind];
  return e ? e[1](v) : v;
}
export function unitLabel(sys, kind) {
  const e = (T[sys] || T.metric)[kind];
  return e ? e[0] : '';
}
/** Format a SI value for display. Returns a string without the unit. Missing values show as an en dash. */
export function fmt(sys, kind, v, digits) {
  if (!isNum(v)) return '–';
  const e = (T[sys] || T.metric)[kind];
  if (!e) return String(v);
  const d = digits ?? e[2];
  const x = e[1](v);
  // avoid "-0"
  const s = x.toFixed(d);
  return /^-0(\.0+)?$/.test(s) ? s.slice(1) : s;
}
export function fmtU(sys, kind, v, digits) {
  return isNum(v) ? `${fmt(sys, kind, v, digits)} ${unitLabel(sys, kind)}` : '–';
}

const DIRS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export function compass16(deg) {
  if (!isNum(deg)) return '–';
  return DIRS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}
