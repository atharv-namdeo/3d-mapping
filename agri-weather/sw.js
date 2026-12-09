// AgroWX service worker: precache the app shell, stale-while-revalidate for same-origin files, small LRU for map tiles.
// Weather / radar API responses are NEVER cached here: the app has its own freshness-aware cache and must not show stale data silently.
const VERSION = 'agrowx-v1';
const TILES = 'agrowx-tiles-v1';
const SHELL = ['./', 'index.html', 'css/tokens.css', 'css/app.css', 'manifest.webmanifest', 'icons/icon.svg', 'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'js/main.js'];
const API = /(open-meteo\.com|rainviewer\.com|rainviewer)/;
const TILE = /(basemaps\.cartocdn\.com|arcgisonline\.com|opentopomap\.org|tile\.openstreetmap\.org)/;

self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION && k !== TILES).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

async function trim(cache, max) {
  const keys = await cache.keys();
  if (keys.length > max) await Promise.all(keys.slice(0, keys.length - max).map((k) => cache.delete(k)));
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (API.test(url.hostname)) return; // network only
  if (TILE.test(url.hostname)) {
    e.respondWith((async () => {
      const cache = await caches.open(TILES);
      const hit = await cache.match(req);
      const net = fetch(req).then((r) => { if (r.ok || r.type === 'opaque') { cache.put(req, r.clone()).then(() => trim(cache, 400)); } return r; }).catch(() => hit);
      return hit || net;
    })());
    return;
  }
  if (url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then((r) => { if (r.ok) cache.put(req, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  })());
});
