# AgroWX · rover weather console

Weather **decision support** for an agricultural rover: a live **GO / CAUTION / NO-GO** verdict per mission (scout, spray, seed, soil sample), a 7-day verdict ribbon, mission-window finder, crop / water / soil / energy models, on-rover sensor fusion, and a machine-readable gate for the vehicle controller.

Zero build step, zero npm dependencies. The decision engine is pure JavaScript with no DOM, so the **same code** runs in the browser console and in the Node edge service.

```
agri-weather/
  index.html, css/, js/ui/, js/main.js   web console (PWA, works offline from cache)
  js/core/                               decision engine (pure, unit-tested)
  js/api/                                Open-Meteo client: retry, circuit breaker, stale-while-error cache
  server/edge.mjs                        optional edge service: telemetry ingest + gate over HTTP
  server/sim_rover.mjs                   simulated rover for demos
  deploy/                                Dockerfile, compose, systemd unit
  tests/                                 160 tests (node --test)
  docs/FEATURES.md                       full feature matrix: implemented vs roadmap
```

## Run it

```bash
cd agri-weather
python3 -m http.server 8090          # console only → http://localhost:8090
# or, with the edge service (serves the console too):
TOKEN=choose-a-secret LAT=19.9975 LON=73.7898 node server/edge.mjs   # → http://127.0.0.1:8787
node server/sim_rover.mjs --token choose-a-secret --scenario storm   # fake rover telemetry
node --test tests/*.test.mjs                                          # tests
```

In the console open **Settings → Rover edge service** and enter the URL and token to pull live telemetry. Without hardware, use **Sensors → Start simulator**.

Keyboard: `1–4` mission · `[ ]` tab · `N` now · `R` refresh · `U` units · `T` theme · `,` settings · `Ctrl/⌘ K` command palette and place search · `?` help.

## How the verdict works

* Every rule has a **caution** and a **stop** limit (wind, gust, rain rate, lightning risk, heat, cold, ice, battery temperature, visibility, sun glare, darkness, soil trafficability; for spraying also Delta-T, boom-height wind, temperature, humidity, inversion, rain-fastness, rain probability; for seeding soil temperature, seedbed moisture, 24 h rain).
* The verdict is the **worst rule over the whole mission duration**, not just right now.
* **Fail-safe:** a missing critical input is a CAUTION, never a silent GO. Forecast older than 6 h is CAUTION; older than 24 h, not covering "now", or bundled sample data is NO-GO.
* **Uncertainty is not hidden:** when the nine NWP/AI models disagree, caution limits for wind, gust and rain are widened by 25 %. Ensemble members (ECMWF IFS + NOAA GEFS, 82 in total) vote: ≥ 10 % exceedance → CAUTION, ≥ 30 % → NO-GO.
* **Hysteresis:** worsening shows immediately; improving needs 2 minutes of agreement under limits tightened by 5 %, so gusty air does not flicker the verdict.
* **Windows** need the mission duration plus 20 % margin of clear hours; limits are never relaxed to create one.
* Live rover sensors replace the model for the current hour only after quality control (range, step, flat-line). Faulty sensors are flagged and ignored.

## Rover gate

`GET /api/gate?mission=spray` (Bearer token) on the edge service:

```json
{ "schema": 1, "mission": "spray", "verdict": "NO_GO", "level": 2, "issued": 1796814353, "validUntil": 1796815253,
  "dataAgeS": 10, "dataGrade": "fresh", "sample": false, "liveSensors": [], "confidence": "med",
  "reasons": [{ "id": "dT", "label": "Delta-T", "level": 2, "value": 11.97 }],
  "nextWindow": null }
```

**The consumer must treat an expired `validUntil`, or loss of the link, as NO_GO.** With no forecast at all the service returns NO_GO with a 60 s expiry. Also: `/api/state`, `/api/stream` (SSE), `POST /api/telemetry`, `GET|PUT /api/config`, `/healthz`.

Telemetry wire format (any subset, SI units): `{ts, source, t, rh, p, wind, gust, wdir, rain, soilM, soilT, leaf, ghi, soc, battV, battT, motorT, slip, heading, speed, lat, lon}`.

## Security notes

The edge service binds to `127.0.0.1` by default and **refuses to start on another address without `TOKEN`**. Bodies are limited to 64 KB, requests are rate-limited, only an allow-list of static paths is served, and all user input passes through `sanitize()`. Use TLS (reverse proxy or VPN) when the link leaves your field network: the token travels in a header. The console never sends your location or settings anywhere except Open-Meteo (coordinates, required for a forecast) and your own edge service.

## Limitations (read before relying on it)

* **Decision support, not a safety system.** The operator remains responsible. The rover must not rely on the weather link alone for protective stops (use on-board wind / tilt / rain sensing).
* Crop, soil and spray-product parameters are **generic reference values**, not agronomic advice for your cultivar or label. Override them in Settings.
* The 15-minute rain nowcast is **model output** (interpolated outside central Europe, North America and Japan), not radar. The radar loop on the map (RainViewer) shows observed rain but is ~10 minutes old and has no forecast outside its coverage.
* The map weather field is a coarse model grid (about 10 km), not station data. It uses one Open-Meteo request per view (up to 20 points, cached 30 min); when the free daily quota is spent the field shows a message and falls back to cached values, while verdicts keep working from the main forecast.
* There is no lightning detector: the thunderstorm signal is inferred from CAPE, lifted index and weather codes.
* The powdery-mildew model is simplified; the barometric outlook is a rule-of-thumb heuristic (deliberately not the Zambretti algorithm); battery temperature is an estimate unless a sensor reports it; energy and trafficability are planning aids. Calibrate them with measured values.
* Optical-flow radar nowcasting and a spray drift-buffer calculator are not implemented (see `docs/FEATURES.md`).
* GraphCast and some regional models return no data for every location; they are shown as "no data" rather than filled in.

## Data, models and licences

Forecast data © [Open-Meteo.com](https://open-meteo.com) (CC BY 4.0) from ECMWF IFS and AIFS (AI), NOAA GFS / GEFS, DWD ICON, Environment Canada GEM, UK Met Office, Météo-France, JMA and CMA. Radar © [RainViewer](https://www.rainviewer.com). Map tiles © OpenStreetMap contributors, Esri, OpenTopoMap. Libraries: [Leaflet](https://leafletjs.com) (BSD-2), [SunCalc](https://github.com/mourner/suncalc) (BSD-2). Fonts: IBM Plex (SIL OFL). Algorithms follow published references: FAO-56 (Allen et al.), Stull (2011) wet-bulb, Rothfusz heat index, NWS wind chill, Smith / Hutton blight criteria, Liu–Jordan plane-of-array.

Open-Meteo's free API is for non-commercial use; a commercial deployment needs their paid plan.
