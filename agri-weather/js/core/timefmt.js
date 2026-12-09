// Local-time formatting from a unix time and the field's UTC offset (seconds). No dependence on the viewer's time zone.
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const p2 = (n) => String(n).padStart(2, '0');
const L = (t, off) => new Date((t + off) * 1000);
export const fmtHM = (t, off) => { const d = L(t, off); return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`; };
export const fmtDay = (t, off) => { const d = L(t, off); return `${DAYS[d.getUTCDay()]} ${p2(d.getUTCDate())}`; };
export const fmtDayHM = (t, off) => `${fmtDay(t, off)} ${fmtHM(t, off)}`;
export const fmtDate = (t, off) => { const d = L(t, off); return `${p2(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]}`; };
export const fmtISODate = (t, off) => { const d = L(t, off); return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`; };
/** Zulu group like 091038Z */
export const fmtZ = (t) => { const d = new Date(t * 1000); return `${p2(d.getUTCDate())}${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}Z`; };
export const hourOf = (t, off) => L(t, off).getUTCHours();
export function fmtAge(sec) {
  if (!Number.isFinite(sec)) return '–';
  if (sec < 90) return `${Math.max(0, Math.round(sec))}s`;
  if (sec < 5400) return `${Math.round(sec / 60)}m`;
  if (sec < 172800) return `${Math.round(sec / 3600)}h`;
  return `${Math.round(sec / 86400)}d`;
}
export function fmtDur(sec) {
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}
export const utcOffsetLabel = (off) => { const s = off < 0 ? '-' : '+'; const a = Math.abs(off); return `UTC${s}${p2(Math.floor(a / 3600))}:${p2(Math.floor((a % 3600) / 60))}`; };
