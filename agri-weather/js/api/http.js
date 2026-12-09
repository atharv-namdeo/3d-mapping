// HTTP client with timeout, exponential back-off with jitter, and a per-origin circuit breaker.
// fetch / sleep / clock are injectable so the behaviour is unit-tested without a network.
const breakers = new Map(); // origin -> { fails, openUntil }

export class HttpError extends Error {
  constructor(message, { status = 0, retriable = false } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.retriable = retriable;
  }
}

export function resetBreakers() { breakers.clear(); }

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * GET a URL as JSON.
 * Retries network errors, timeouts, 429 and 5xx. Other 4xx (e.g. Open-Meteo "bad parameter") fail immediately
 * with the server's `reason`. After `breakAfter` consecutive failures an origin is skipped for `breakMs`.
 */
export async function fetchJSON(url, o = {}) {
  const retries = o.retries ?? 3;
  const timeoutMs = o.timeoutMs ?? 20000;
  const f = o.fetchImpl ?? globalThis.fetch;
  const sleep = o.sleep ?? defaultSleep;
  const now = o.now ?? Date.now;
  const breakAfter = o.breakAfter ?? 4;
  const breakMs = o.breakMs ?? 30000;
  const origin = new URL(url).origin;
  const br = breakers.get(origin) ?? { fails: 0, openUntil: 0 };
  breakers.set(origin, br);
  if (br.openUntil > now()) throw new HttpError(`Service temporarily unavailable (${origin})`, { retriable: true });

  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await f(url, { signal: ctl.signal, headers: { accept: 'application/json' } });
      clearTimeout(timer);
      if (res.ok) {
        const json = await res.json();
        br.fails = 0;
        return json;
      }
      let reason = '';
      try { reason = (await res.json()).reason || ''; } catch { /* body not JSON */ }
      // a spent DAILY quota will not recover within our retry window: fail at once instead of burning more requests
      const retriable = (res.status === 429 && !/daily|tomorrow/i.test(reason)) || res.status >= 500;
      lastErr = new HttpError(`HTTP ${res.status}${reason ? `: ${reason}` : ''}`, { status: res.status, retriable });
      if (!retriable) { br.fails = 0; throw lastErr; } // client error: the service is fine, our request is not
    } catch (e) {
      clearTimeout(timer);
      if (e instanceof HttpError && !e.retriable) throw e;
      lastErr = e instanceof HttpError ? e : new HttpError(e && e.name === 'AbortError' ? 'Request timed out' : `Network error: ${e && e.message}`, { retriable: true });
    }
    if (attempt < retries) await sleep(Math.min(8000, 400 * 2 ** attempt) * (0.75 + Math.random() * 0.5));
  }
  br.fails++;
  if (br.fails >= breakAfter) br.openUntil = now() + breakMs;
  throw lastErr;
}
