// Short-range rain nowcast from the 15-minute precipitation series.
//
// IMPORTANT: outside central Europe, North America and Japan Open-Meteo's 15-minute values are INTERPOLATED from
// hourly model output, not measured by radar. The UI labels them accordingly. Radar imagery is shown separately.
import { isNum, sum } from './stats.js';

/**
 * @param m15 [{t (end of the 15-min interval, unix s), precip (mm in that interval)}]
 * @param nowT unix seconds
 * @param thr rain-rate threshold, mm/h
 */
export function rainEta(m15, nowT, thr = 0.1) {
  const slots = m15.filter((s) => isNum(s.precip));
  if (!slots.length) return { available: false };
  const rate = (s) => s.precip * 4; // mm per 15 min → mm/h
  const cur = slots.filter((s) => s.t > nowT - 900 && s.t <= nowT + 450);
  const raining = cur.some((s) => rate(s) >= thr);
  const future = slots.filter((s) => s.t > nowT);
  const next = future.find((s) => rate(s) >= thr);
  const firstDryAfterRain = (() => {
    if (!raining) return null;
    const d = future.find((s) => rate(s) < thr);
    return d ? d.t - 900 : null;
  })();
  const within = (sec) => sum(future.filter((s) => s.t <= nowT + sec).map((s) => s.precip));
  const last = slots[slots.length - 1];
  return {
    available: true,
    raining,
    etaMin: next ? Math.max(0, Math.round((next.t - 900 - nowT) / 60)) : null,
    nextRainT: next ? next.t - 900 : null,
    peakRate: next ? Math.max(...future.filter((s) => s.t <= next.t + 3600).map(rate)) : null,
    clearAtT: firstDryAfterRain,
    next1h: within(3600),
    next3h: within(3 * 3600),
    horizonT: last.t,
    dryThroughHorizon: !raining && !next,
  };
}
