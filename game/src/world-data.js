// world-data.js — the archipelago: 24 airfields, every directed route between
// them, and the 6 stacked wind bands each route is flown through.
// Everything countable in the title is computed here from the data below and
// asserted at load: 24 airfields x 23 destinations = 552 directed routes.

export const GAME_TITLE = 'WIND-LAYER FERRY: 552 routes, 6 wind bands';
export const GAME_MECHANIC =
  'Fly an island cargo ferry and climb or descend between 6 coloured wind ' +
  'layers, each with its own tailwind or headwind on every route, to save ' +
  'fuel and land before the cargo spoils.';

// Six altitude layers. windKt on a route is the along-track component in
// knots: positive pushes you toward the destination, negative fights you.
export const WIND_BANDS = [
  { index: 0, name: 'SURFACE', floorFt: 0,    ceilFt: 1500,  color: '#37c8d9', dark: '#0e6d7a' },
  { index: 1, name: 'LOW',     floorFt: 1500, ceilFt: 3000,  color: '#4ade80', dark: '#177245' },
  { index: 2, name: 'MID',     floorFt: 3000, ceilFt: 4500,  color: '#facc15', dark: '#8a6d03' },
  { index: 3, name: 'UPPER',   floorFt: 4500, ceilFt: 6000,  color: '#fb923c', dark: '#9a4a08' },
  { index: 4, name: 'HIGH',    floorFt: 6000, ceilFt: 8000,  color: '#f472b6', dark: '#9d2460' },
  { index: 5, name: 'JET',     floorFt: 8000, ceilFt: 10500, color: '#a78bfa', dark: '#5b3ea8' },
];
export const WIND_BAND_COUNT = WIND_BANDS.length;
export const MAX_ALTITUDE_FT = WIND_BANDS[WIND_BANDS.length - 1].ceilFt;

export function windBandIndexAtAltitude(altitudeFt) {
  for (const band of WIND_BANDS) {
    if (altitudeFt < band.ceilFt) return band.index;
  }
  return WIND_BANDS.length - 1;
}

// 24 island airfields. x/y are kilometres on a 150 x 96 km chart, y north.
// terrain drives how the island is drawn; runwayHeadingDeg is the strip axis.
const AIRFIELD_ROWS = [
  ['KBR', 'Kabra',        12, 78,  90, 'volcano'],
  ['SLM', 'Selmar',       34, 86,  40, 'town'],
  ['VNT', 'Vanta',        58, 80, 120, 'jungle'],
  ['ORP', 'Orpel',        82, 88,  75, 'town'],
  ['HLD', 'Haldra',      108, 82,  10, 'volcano'],
  ['QIR', 'Qirra',       134, 86, 150, 'atoll'],
  ['MZK', 'Mizka',        18, 58,  65, 'jungle'],
  ['TBR', 'Tabro',        44, 64, 170, 'town'],
  ['YLN', 'Yolna',        70, 58,  30, 'volcano'],
  ['BRV', 'Bravo Isle',   96, 64, 105, 'jungle'],
  ['SKT', 'Sketa',       122, 58,  55, 'town'],
  ['WMR', 'Womra',       140, 66, 140, 'atoll'],
  ['PLN', 'Pelna',        10, 38, 115, 'atoll'],
  ['GDR', 'Gadra',        36, 42,  20, 'volcano'],
  ['NVS', 'Novis',        62, 36,  85, 'town'],
  ['RHK', 'Rahka',        88, 42, 160, 'jungle'],
  ['DVN', 'Devna',       114, 36,  45, 'volcano'],
  ['XLT', 'Xelta',       138, 42,  95, 'town'],
  ['AMR', 'Amra',         16, 14,  70, 'jungle'],
  ['KZT', 'Kezta',        42, 18, 130, 'town'],
  ['OLV', 'Olva',         68, 12,  15, 'atoll'],
  ['PRM', 'Pram',         94, 18, 100, 'jungle'],
  ['SND', 'Sanda',       120, 12,  60, 'town'],
  ['FRK', 'Ferka',       142, 16, 175, 'volcano'],
];

export const AIRFIELDS = AIRFIELD_ROWS.map((row, i) => ({
  index: i,
  code: row[0],
  name: row[1],
  xKm: row[2],
  yKm: row[3],
  runwayHeadingDeg: row[4],
  terrain: row[5],
  islandRadiusKm: 3.2 + ((i * 37) % 10) * 0.35,
  peakFt: row[5] === 'volcano' ? 2600 + (i % 5) * 420
    : row[5] === 'jungle' ? 1100 + (i % 4) * 260
    : row[5] === 'town' ? 520 + (i % 3) * 180
    : 160,
}));

export const AIRFIELD_COUNT = AIRFIELDS.length;
export const CARGO_TYPES = ['mail', 'medicine', 'passengers', 'fragile glass'];

// Deterministic per-route random stream (mulberry32 over a hashed seed), so
// every route's wind profile is stable between runs and machines.
export function seededRandom(seed) {
  let a = seed >>> 0;
  return function nextRandom() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function routeSeed(originIndex, destIndex) {
  return (originIndex * 1000003) ^ (destIndex * 9176) ^ 0x51ab3;
}

// Wind profile for one route: a smooth-ish stack where neighbouring bands
// differ, at least one band is a strong tailwind and at least one fights
// you, so choosing a layer is always a real decision.
export function windProfileForRoute(originIndex, destIndex) {
  const rand = seededRandom(routeSeed(originIndex, destIndex));
  const base = -18 + rand() * 36;
  const profile = WIND_BANDS.map((band, i) => {
    const wave = Math.sin((i / (WIND_BAND_COUNT - 1)) * Math.PI * (1.1 + rand() * 0.9) + rand() * 2.4);
    return Math.round(base + wave * (16 + rand() * 14) + (rand() - 0.5) * 10);
  });
  const best = Math.max(...profile);
  const worst = Math.min(...profile);
  if (best < 22) profile[profile.indexOf(best)] = 22 + Math.floor(rand() * 12);
  if (worst > -18) profile[profile.indexOf(worst)] = -18 - Math.floor(rand() * 14);
  return profile.map((kt) => Math.max(-38, Math.min(38, kt)));
}

export function bearingDeg(from, to) {
  const deg = Math.atan2(to.xKm - from.xKm, to.yKm - from.yKm) * 180 / Math.PI;
  return (deg + 360) % 360;
}

export function distanceKm(from, to) {
  return Math.hypot(to.xKm - from.xKm, to.yKm - from.yKm);
}

// One directed route with everything the game needs, all derived from the
// two airfields: distance, bearing, 6-band wind, cargo, fuel budget,
// cargo deadline and 3 checkpoint rings along the way.
export function buildRoute(origin, dest) {
  const dist = distanceKm(origin, dest);
  const bearing = bearingDeg(origin, dest);
  const windKt = windProfileForRoute(origin.index, dest.index);
  const cargo = CARGO_TYPES[Math.abs(routeSeed(origin.index, dest.index)) % CARGO_TYPES.length];
  const bestWind = Math.max(...windKt);
  // Fuel: enough for the still-air trip at cruise plus a climb allowance,
  // tight enough that sitting in a headwind band can empty the tanks.
  const fuelGallons = Math.round((dist * 0.34 + 9) * 10) / 10;
  // Cargo deadline in game seconds at a fair cruise in the best band.
  const cruiseKmPerSec = (168 + bestWind) * 0.0042;
  const deadlineSec = Math.round((dist / cruiseKmPerSec) * 1.22 + 25);
  const rings = [0.3, 0.55, 0.8].map((fraction, i) => ({
    index: i,
    xKm: origin.xKm + (dest.xKm - origin.xKm) * fraction,
    yKm: origin.yKm + (dest.yKm - origin.yKm) * fraction,
    altitudeFt: 2400 + i * 900,
    radiusKm: 1.15,
  }));
  return {
    id: origin.code + '-' + dest.code,
    origin,
    dest,
    distanceKm: dist,
    bearingDeg: bearing,
    windKt,
    bestBandIndex: windKt.indexOf(bestWind),
    worstBandIndex: windKt.indexOf(Math.min(...windKt)),
    cargo,
    fuelGallons,
    deadlineSec,
    rings,
  };
}

// The full directed network: every origin paired with every other airfield.
export const ROUTES = [];
for (const origin of AIRFIELDS) {
  for (const dest of AIRFIELDS) {
    if (origin.index !== dest.index) ROUTES.push(buildRoute(origin, dest));
  }
}
export const ROUTE_COUNT = ROUTES.length;

const routeById = new Map(ROUTES.map((route) => [route.id, route]));
export function routeByCodes(originCode, destCode) {
  return routeById.get(originCode + '-' + destCode) || null;
}
export function routesFrom(originIndex) {
  return ROUTES.filter((route) => route.origin.index === originIndex);
}

// Load-time proof of the numbers in the title. If the data ever changes so
// the title would lie, this throws instead of shipping an inflated claim.
export function assertWorldCounts() {
  const problems = [];
  if (AIRFIELD_COUNT !== 24) problems.push('airfields=' + AIRFIELD_COUNT);
  if (WIND_BAND_COUNT !== 6) problems.push('windBands=' + WIND_BAND_COUNT);
  if (ROUTE_COUNT !== AIRFIELD_COUNT * (AIRFIELD_COUNT - 1)) {
    problems.push('routes=' + ROUTE_COUNT + ' expected ' + AIRFIELD_COUNT * (AIRFIELD_COUNT - 1));
  }
  if (ROUTE_COUNT !== 552) problems.push('routes=' + ROUTE_COUNT + ' title says 552');
  const ids = new Set(ROUTES.map((route) => route.id));
  if (ids.size !== ROUTE_COUNT) problems.push('duplicate route ids');
  for (const route of ROUTES) {
    if (route.windKt.length !== WIND_BAND_COUNT) problems.push(route.id + ' wind length');
    if (!Number.isFinite(route.distanceKm) || route.distanceKm <= 0) problems.push(route.id + ' distance');
    if (!Number.isFinite(route.bearingDeg)) problems.push(route.id + ' bearing');
    if (!(route.fuelGallons > 0) || !(route.deadlineSec > 0)) problems.push(route.id + ' budget');
    if (!CARGO_TYPES.includes(route.cargo)) problems.push(route.id + ' cargo');
    if (route.rings.length !== 3) problems.push(route.id + ' rings');
  }
  if (problems.length) throw new Error('world-data assert failed: ' + problems.slice(0, 6).join('; '));
  return { airfields: AIRFIELD_COUNT, routes: ROUTE_COUNT, windBands: WIND_BAND_COUNT };
}
assertWorldCounts();
