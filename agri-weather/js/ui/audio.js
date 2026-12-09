// Operator chimes (WebAudio, no assets). Only plays after a user gesture enabled it.
let ctx = null;
export function enableAudio() {
  try {
    ctx = ctx ?? new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return true;
  } catch { return false; }
}
function tone(freq, t0, dur, gain = 0.12, type = 'sine') {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t0); o.stop(t0 + dur + 0.05);
}
/** severity: info | warn | critical */
export function chime(severity) {
  if (!ctx) return;
  const t = ctx.currentTime;
  if (severity === 'critical') { for (let i = 0; i < 3; i++) { tone(880, t + i * 0.45, 0.18, 0.16, 'square'); tone(660, t + i * 0.45 + 0.2, 0.18, 0.16, 'square'); } }
  else if (severity === 'warn') { tone(660, t, 0.18); tone(784, t + 0.2, 0.25); }
  else tone(587, t, 0.2, 0.08);
}
