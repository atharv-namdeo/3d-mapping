// Captures raw Open-Meteo payloads for a location into assets/sample/ (used by tests and the offline demo).
// usage: NODE_USE_ENV_PROXY=1 node scripts/capture-fixture.mjs [lat] [lon]
import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { fetchJSON } from '../js/api/http.js';
import * as om from '../js/api/openmeteo.js';

const lat = Number(process.argv[2] ?? 19.9975);
const lon = Number(process.argv[3] ?? 73.7898);
const dir = fileURLToPath(new URL('../assets/sample/', import.meta.url));
await mkdir(dir, { recursive: true });
const panel = { tiltDeg: 20, azDeg: 0 };
const jobs = {
  forecast: om.forecastURL(lat, lon, panel),
  models: om.modelsURL(lat, lon, ['ecmwf_ifs025', 'ecmwf_aifs025_single', 'gfs_seamless', 'icon_seamless', 'gem_seamless', 'ukmo_seamless', 'meteofrance_seamless', 'jma_seamless', 'cma_grapes_global', 'gfs_graphcast025']),
  ens_ecmwf: om.ensembleURL(lat, lon, 'ecmwf_ifs025'),
  ens_gfs: om.ensembleURL(lat, lon, 'gfs025'),
  daily: om.dailyURL(lat, lon),
};
const out = { capturedAt: Date.now(), lat, lon };
for (const [k, url] of Object.entries(jobs)) {
  out[k] = await fetchJSON(url, { retries: 5, timeoutMs: 40000 });
  console.log(k, 'ok', JSON.stringify(out[k]).length, 'bytes');
}
await writeFile(dir + 'nashik.json', JSON.stringify(out));
console.log('wrote', dir + 'nashik.json');
