// Stale-while-error cache with pluggable storage (IndexedDB in the browser, files on the edge, memory in tests).
// cached(): fresh entry → return it; otherwise load; if loading fails and an older entry exists → return it flagged stale.

export function memoryBackend() {
  const m = new Map();
  return {
    async get(k) { return m.get(k); },
    async set(k, v) { m.set(k, v); },
    async del(k) { m.delete(k); },
    async keys() { return [...m.keys()]; },
  };
}

export function idbBackend(dbName = 'agrowx', store = 'cache') {
  let dbp;
  const open = () => dbp ?? (dbp = new Promise((res, rej) => {
    const r = indexedDB.open(dbName, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(store);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode);
      const rq = fn(t.objectStore(store));
      t.oncomplete = () => res(rq && 'result' in rq ? rq.result : undefined);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  };
  return {
    get: (k) => tx('readonly', (s) => s.get(k)),
    set: (k, v) => tx('readwrite', (s) => s.put(v, k)),
    del: (k) => tx('readwrite', (s) => s.delete(k)),
    keys: () => tx('readonly', (s) => s.getAllKeys()),
  };
}

let backend = null;
export function setBackend(b) { backend = b; }
export function getBackend() {
  if (!backend) {
    try { backend = typeof indexedDB !== 'undefined' ? idbBackend() : memoryBackend(); } catch { backend = memoryBackend(); }
  }
  return backend;
}

/**
 * @returns {Promise<{value:any, fetchedAt:number, source:'live'|'cache', stale:boolean, error?:string}>}
 */
export async function cached(key, ttlMs, loader, o = {}) {
  const now = o.now ?? Date.now;
  const b = o.backend ?? getBackend();
  const staleMaxMs = o.staleMaxMs ?? 7 * 86400e3;
  let entry;
  try { entry = await b.get(key); } catch { entry = undefined; }
  const t = now();
  if (entry && t - entry.t < ttlMs) return { value: entry.v, fetchedAt: entry.t, source: 'cache', stale: false };
  try {
    const value = await loader();
    try { await b.set(key, { t, v: value }); } catch { /* storage full or blocked: still return live data */ }
    return { value, fetchedAt: t, source: 'live', stale: false };
  } catch (e) {
    if (entry && t - entry.t <= staleMaxMs) return { value: entry.v, fetchedAt: entry.t, source: 'cache', stale: true, error: e.message };
    throw e;
  }
}
