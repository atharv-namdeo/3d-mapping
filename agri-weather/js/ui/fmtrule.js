// Human-readable formatting of rule results (value + limits) in the user's unit system.
import { fmt, fmtU, unitLabel } from '../core/units.js';
import { isNum } from '../core/stats.js';

const LVL_WORD = ['clear', 'watch', 'severe'];

export function fmtVal(sys, kind, v) {
  if (!isNum(v)) return '–';
  switch (kind) {
    case 'speed': case 'temp': case 'dtemp': case 'rate': case 'precip': case 'dist': case 'pressure': case 'alt': return fmtU(sys, kind, v);
    case 'pct': return `${v.toFixed(0)} %`;
    case 'hours': return v >= 47.5 ? '≥ 48 h' : `${v.toFixed(0)} h`;
    case 'ratio': return `${(v * 100).toFixed(0)} %`;
    case 'prob': return `${(v * 100).toFixed(0)} %`;
    case 'idx': return v.toFixed(0);
    default: return Number(v.toFixed(2)).toString();
  }
}
const num = (sys, kind, v) => (kind === 'pct' || kind === 'hours' || kind === 'idx' ? String(Number(v.toFixed(0))) : kind === 'ratio' || kind === 'prob' ? `${(v * 100).toFixed(0)}%` : fmt(sys, kind, v));

export function resultValue(r, sys) {
  if (r.unknown) return 'no data';
  if (r.type === 'level') return LVL_WORD[r.level] ?? '–';
  return fmtVal(sys, r.kind, r.value);
}

/** One-line description of the limits that apply to a result. */
export function resultLimits(r, sys) {
  const k = r.kind;
  const u = ['speed', 'temp', 'dtemp', 'rate', 'precip', 'dist'].includes(k) ? ` ${unitLabel(sys, k)}` : k === 'pct' ? ' %' : k === 'hours' ? ' h' : '';
  if (r.type === 'level') return r.why;
  if (r.type === 'band') {
    if (!isNum(r.goLo)) return '';
    return `go ${num(sys, k, r.goLo)}–${num(sys, k, r.goHi)}${u} · stop < ${num(sys, k, r.stopLo)} or > ${num(sys, k, r.stopHi)}`;
  }
  const parts = [];
  const sign = r.type === 'max' ? '≥' : '≤';
  if (isNum(r.caution)) parts.push(`caution ${sign} ${num(sys, k, r.caution)}${u}`);
  if (isNum(r.stop)) parts.push(`stop ${sign} ${num(sys, k, r.stop)}${u}`);
  if (r.type === 'prob') return 'caution ≥ 10 % · stop ≥ 30 % of ensemble members';
  return parts.join(' · ');
}
