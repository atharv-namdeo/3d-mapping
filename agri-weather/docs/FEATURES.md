# Feature matrix

✅ implemented and tested · 🟡 implemented with stated limits · 🗺 roadmap (not built)

## Decision engine
| | Feature |
|---|---|
| ✅ | GO / CAUTION / NO-GO for 4 missions; worst case over the mission duration; per-rule reasons with limits and margin bars |
| ✅ | Fail-safe on missing critical data; freshness grading (aging / stale / dead); sample data is always NO-GO |
| ✅ | Hysteresis (escalate now, relax after hold), alert dwell / clear-hold / cool-down / acknowledge / escalation |
| ✅ | Mission-window finder with 20 % duration margin and quality score; "inspect any hour" on the ribbon |
| ✅ | Multi-model consensus (9 NWP + AI models incl. ECMWF AIFS), agreement grade, scorecard; low agreement widens caution limits |
| ✅ | Ensemble exceedance probabilities (81+ members) feeding the verdict; percentile fans |
| ✅ | Configurable limits, validated and sanitised (out-of-range values are rejected visibly) |

## Spraying
| | Feature |
|---|---|
| ✅ | Delta-T, boom-height wind (log law), gust limit, temperature band by product, humidity, rain-fastness window, rain probability |
| 🟡 | Inversion flag from T80 − T2 (model levels; not a measured profile) |
| 🗺 | Drift-buffer distance calculator (nozzle / boom height / wind), tank-mix compatibility |

## Crop, water, soil
| | Feature |
|---|---|
| ✅ | Growing degree days (modified method), 4-stage growth engine, 10 crop presets + custom |
| ✅ | FAO-56 Penman–Monteith ET0 (checked against the FAO worked examples), Hargreaves fallback, single-Kc water balance with stress factor, irrigation due date |
| ✅ | Frost outlook with radiative-cooling adjustment (+ learned sensor bias), heat stress, planting-window soil-temperature test |
| ✅ | Late blight (Smith, Hutton), 🟡 powdery-mildew index (simplified) |
| ✅ | Trafficability index, compaction risk, dry-down ETA |
| 🗺 | Satellite NDVI, evapotranspiration from remote sensing, per-field soil maps |

## Rover
| | Feature |
|---|---|
| ✅ | PV output (NOCT cell model, tilt / azimuth), drive power with headwind, SoC projection per mission, best-window energy plan |
| 🟡 | Battery temperature estimate (replaced by the sensor when connected) |
| ✅ | Sun glare vs heading, darkness rule, relative / cross wind |
| ✅ | Edge service: telemetry ingest, QC, gate JSON with expiry, SSE stream, disk cache, token auth |

## On-rover intelligence
| | Feature |
|---|---|
| ✅ | Telemetry QC (range, step, flat-line, model cross-check, MAD spike) |
| ✅ | Tide-corrected 3 h pressure tendency, Met Office-style classes, front / squall signature detector |
| 🟡 | Barometric outlook (heuristic, offline cross-check only) |
| ✅ | Online bias learning (per-hour EMA, RLS model), verification (bias / MAE / RMSE) |
| 🗺 | Learned model weights from verification; radar optical-flow nowcast; on-board lightning detector support |

## Console
| | Feature |
|---|---|
| ✅ | Leaflet map: 4 keyless basemaps, RainViewer radar loop, rover marker with wind arrow, field polygons, draw / pick location, geolocation |
| 🟡 | Real-data weather field on the map: wind (coloured by the rover's own limits), temperature, rain, cloud and humidity at a grid of model points (Open-Meteo, ≤20 points per view, follows the timeline cursor), plus click-to-probe with "Use as rover location". Model resolution is ~10 km, so it is hidden when zoomed in past z11; it is regional guidance, not a local measurement. Free-tier quota exhaustion is shown in the UI and cached values are used when available |
| ✅ | Command palette with place search; keyboard shortcuts; metric / imperial / knots |
| ✅ | Night, sunlight and red night-vision themes (verdict shown by symbol and word, not colour alone) |
| ✅ | Decision log, METAR-style brief, printable briefing, CSV exports (forecast, log, telemetry), settings import / export |
| ✅ | PWA: offline shell, cached forecast with stale labelling, bundled sample data fallback (clearly marked, always NO-GO) |
| ✅ | Audio alerts, accessible dialogs (focus trap, ARIA), reduced-motion support, mobile layout |
| 🗺 | Multi-rover fleet view, push notifications, multi-language |
