// Reference crop and soil presets.
//
// IMPORTANT: these are generic textbook / extension-service values (FAO-56 tables 12 & 22 for Kc, root depth and
// depletion fraction; common growing-degree-day bases). They are STARTING POINTS. Cultivar, region and management
// shift them substantially, so every number is editable in Settings and exposed in the UI as "reference defaults".
//
// tbase/tcap: GDD base and upper cap (°C). gddMat: °C·days (modified method) from sowing to maturity.
// soilTempMin: minimum 6 cm soil temperature (°C) for reliable germination. frostCrit: air temperature (°C) at
// which damage to sensitive stages is likely. heatC: day-time temperature (°C) above which heat stress is flagged.
// kc: [initial, mid, end] crop coefficients. zr: effective root depth (m). p: allowable depletion fraction.
export const CROPS = {
  maize:     { name: 'Maize',     tbase: 10,  tcap: 30, gddMat: 1500, soilTempMin: 10, frostCrit: -2,  heatC: 35, kc: [0.30, 1.20, 0.60], zr: 1.0, p: 0.55, stages: ['Emergence', 'Vegetative', 'Tassel / silking', 'Grain fill'] },
  wheat:     { name: 'Wheat',     tbase: 0,   tcap: 30, gddMat: 2000, soilTempMin: 4,  frostCrit: -2,  heatC: 30, kc: [0.30, 1.15, 0.25], zr: 1.2, p: 0.55, stages: ['Emergence', 'Tillering', 'Heading / anthesis', 'Grain fill'] },
  rice:      { name: 'Rice',      tbase: 10,  tcap: 35, gddMat: 1800, soilTempMin: 12, frostCrit: 2,   heatC: 35, kc: [1.05, 1.20, 0.90], zr: 0.5, p: 0.20, stages: ['Establishment', 'Tillering', 'Flowering', 'Grain fill'], flooded: true },
  soybean:   { name: 'Soybean',   tbase: 10,  tcap: 30, gddMat: 1450, soilTempMin: 12, frostCrit: -2,  heatC: 35, kc: [0.40, 1.15, 0.50], zr: 0.9, p: 0.50, stages: ['Emergence', 'Vegetative', 'Flowering / pod set', 'Seed fill'] },
  cotton:    { name: 'Cotton',    tbase: 15.5, tcap: 35, gddMat: 1250, soilTempMin: 18, frostCrit: 0,  heatC: 35, kc: [0.35, 1.15, 0.70], zr: 1.0, p: 0.65, stages: ['Emergence', 'Squaring', 'Flowering / boll set', 'Boll fill'] },
  tomato:    { name: 'Tomato',    tbase: 10,  tcap: 30, gddMat: 1300, soilTempMin: 15, frostCrit: 0,   heatC: 32, kc: [0.60, 1.15, 0.80], zr: 0.7, p: 0.40, stages: ['Establishment', 'Vegetative', 'Flowering / fruit set', 'Ripening'] },
  potato:    { name: 'Potato',    tbase: 7,   tcap: 30, gddMat: 1300, soilTempMin: 8,  frostCrit: -1,  heatC: 30, kc: [0.50, 1.15, 0.75], zr: 0.5, p: 0.35, stages: ['Sprouting', 'Vegetative', 'Tuber initiation', 'Bulking'] },
  onion:     { name: 'Onion (dry)', tbase: 7, tcap: 30, gddMat: 1500, soilTempMin: 7,  frostCrit: -4,  heatC: 35, kc: [0.50, 1.05, 0.75], zr: 0.4, p: 0.30, stages: ['Establishment', 'Leaf growth', 'Bulbing', 'Maturation'] },
  sorghum:   { name: 'Sorghum',   tbase: 10,  tcap: 35, gddMat: 1500, soilTempMin: 15, frostCrit: 0,   heatC: 38, kc: [0.30, 1.00, 0.55], zr: 1.2, p: 0.55, stages: ['Emergence', 'Vegetative', 'Boot / flowering', 'Grain fill'] },
  chickpea:  { name: 'Chickpea',  tbase: 5,   tcap: 30, gddMat: 1500, soilTempMin: 8,  frostCrit: -2,  heatC: 35, kc: [0.40, 1.15, 0.35], zr: 0.8, p: 0.50, stages: ['Emergence', 'Vegetative', 'Flowering / pod set', 'Pod fill'] },
  custom:    { name: 'Custom crop', tbase: 10, tcap: 30, gddMat: 1500, soilTempMin: 10, frostCrit: 0,   heatC: 35, kc: [0.40, 1.10, 0.60], zr: 0.8, p: 0.50, stages: ['Establishment', 'Vegetative', 'Reproductive', 'Ripening'] },
};

// fc / wp / sat: volumetric water content (m³/m³): field capacity, wilting point, saturation. Typical textbook values.
export const SOILS = {
  sand:       { name: 'Sand',               fc: 0.12, wp: 0.05, sat: 0.40 },
  loamy_sand: { name: 'Loamy sand',         fc: 0.14, wp: 0.06, sat: 0.41 },
  sandy_loam: { name: 'Sandy loam',         fc: 0.21, wp: 0.09, sat: 0.43 },
  loam:       { name: 'Loam',               fc: 0.27, wp: 0.12, sat: 0.45 },
  silt_loam:  { name: 'Silt loam',          fc: 0.31, wp: 0.13, sat: 0.47 },
  clay_loam:  { name: 'Clay loam',          fc: 0.34, wp: 0.18, sat: 0.48 },
  clay:       { name: 'Clay',               fc: 0.40, wp: 0.26, sat: 0.50 },
  vertisol:   { name: 'Black cotton soil (vertisol)', fc: 0.42, wp: 0.25, sat: 0.50 },
};

// Generic spray product profiles. Always follow the product label; these are planning defaults only.
export const PRODUCTS = {
  systemic_herbicide: { name: 'Systemic herbicide (generic)', rainfastH: 6, tMax: 28 },
  contact_herbicide:  { name: 'Contact herbicide (generic)',  rainfastH: 4, tMax: 28 },
  fungicide:          { name: 'Fungicide (generic)',          rainfastH: 2, tMax: 30 },
  insecticide:        { name: 'Insecticide (generic)',        rainfastH: 1, tMax: 30 },
  foliar_nutrient:    { name: 'Foliar nutrient (generic)',    rainfastH: 2, tMax: 30 },
};

export const getCrop = (id) => CROPS[id] || CROPS.custom;
export const getSoil = (id) => SOILS[id] || SOILS.loam;
export const getProduct = (id) => PRODUCTS[id] || PRODUCTS.contact_herbicide;
