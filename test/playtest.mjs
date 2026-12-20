// playtest.mjs — proves the title numbers and flies a full route with an
// autopilot through the same sim the browser uses. Run: node test/playtest.mjs
import {
  AIRFIELDS, ROUTES, WIND_BANDS, CARGO_TYPES, assertWorldCounts,
  windBandIndexAtAltitude,
} from '../game/src/world-data.js';
import {
  createFlight, stepFlight, windEffectKt, groundSpeedKt,
  distanceToDestKm, bearingToDestDeg, angleDiffDeg,
} from '../game/src/sim.js';

let checks = 0;
function assert(condition, label) {
  checks++;
  if (!condition) throw new Error('ASSERT FAILED: ' + label);
  console.log('ok ' + checks + ' - ' + label);
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// 1. The title numbers, computed from the data.
const counts = assertWorldCounts();
assert(counts.airfields === 24, '24 airfields in data');
assert(counts.routes === 552, '552 directed routes generated (24 x 23)');
assert(counts.windBands === 6, '6 wind bands defined');
assert(new Set(ROUTES.map((r) => r.id)).size === 552, 'all 552 route ids unique');
assert(AIRFIELDS.every((f) => f.code && f.name && f.terrain), 'every airfield named with terrain');
assert(ROUTES.every((r) => r.origin.index !== r.dest.index), 'no route flies to itself');
assert(ROUTES.every((r) => Number.isFinite(r.distanceKm) && r.distanceKm > 5), 'every route distance finite');
assert(ROUTES.every((r) => r.bearingDeg >= 0 && r.bearingDeg < 360), 'every route bearing in range');
assert(ROUTES.every((r) => r.windKt.length === 6 && r.windKt.every((kt) => kt >= -38 && kt <= 38)),
  'every route carries a 6-band wind profile');
assert(ROUTES.every((r) => Math.max(...r.windKt) >= 22 && Math.min(...r.windKt) <= -18),
  'every route has a real tailwind layer and a real headwind layer');
assert(ROUTES.every((r) => CARGO_TYPES.includes(r.cargo) && r.fuelGallons > 0 && r.deadlineSec > 0),
  'every route has valid cargo, fuel budget and deadline');
assert(ROUTES.every((r) => r.rings.length === 3), 'every route has 3 checkpoint rings');
const cargoKinds = new Set(ROUTES.map((r) => r.cargo));
assert(cargoKinds.size === CARGO_TYPES.length, 'all 4 cargo kinds appear across the network');
const distances = ROUTES.map((r) => r.distanceKm);
console.log('route distance km: min ' + Math.min(...distances).toFixed(0)
  + ' max ' + Math.max(...distances).toFixed(0));

// 2. Wind band choice measurably changes ground speed and fuel per km.
const testRoute = ROUTES.find((r) => r.distanceKm > 58 && r.distanceKm < 76
  && r.dest.terrain === 'town');
assert(Boolean(testRoute), 'found a mid-length test route: ' + testRoute.id);
function flyLevel(bandIndex, seconds) {
  const flight = createFlight(testRoute);
  const band = WIND_BANDS[bandIndex];
  flight.altitudeFt = (band.floorFt + band.ceilFt) / 2;
  flight.speedKt = 168;
  flight.throttle = 0.68;
  flight.gearDown = false;
  const startX = flight.xKm;
  const startY = flight.yKm;
  for (let t = 0; t < seconds; t += 1 / 30) {
    // Hold altitude and heading: pitch trims to the band centre.
    const pitch = clamp((flight.altitudeFt - ((band.floorFt + band.ceilFt) / 2)) / -600, -0.4, 0.4);
    flight.altitudeFt = (band.floorFt + band.ceilFt) / 2; // level test rig
    stepFlight(flight, { pitch, roll: 0, rudder: 0, throttleDelta: 0, brake: false }, 1 / 30);
    flight.headingDeg = testRoute.bearingDeg;
  }
  return {
    km: Math.hypot(flight.xKm - startX, flight.yKm - startY),
    fuelUsed: flight.fuelUsedGallons,
    groundKt: groundSpeedKt(flight),
    wind: windEffectKt(flight),
  };
}
const bestRun = flyLevel(testRoute.bestBandIndex, 30);
const worstRun = flyLevel(testRoute.worstBandIndex, 30);
console.log('best band ' + (testRoute.bestBandIndex + 1) + ' wind ' + bestRun.wind.bandWindKt
  + ' kt -> ' + bestRun.km.toFixed(2) + ' km in 30 s, fuel/km '
  + (bestRun.fuelUsed / bestRun.km).toFixed(3));
console.log('worst band ' + (testRoute.worstBandIndex + 1) + ' wind ' + worstRun.wind.bandWindKt
  + ' kt -> ' + worstRun.km.toFixed(2) + ' km in 30 s, fuel/km '
  + (worstRun.fuelUsed / worstRun.km).toFixed(3));
assert(bestRun.wind.bandWindKt > 0 && worstRun.wind.bandWindKt < 0, 'best band tailwind, worst headwind');
assert(bestRun.km > worstRun.km * 1.18, 'best band covers >18% more ground in the same time');
assert(bestRun.fuelUsed / bestRun.km < worstRun.fuelUsed / worstRun.km,
  'best band burns less fuel per kilometre');

// 3. Stall and shear damage logic.
const stallFlight = createFlight(testRoute);
stallFlight.altitudeFt = 4000;
stallFlight.speedKt = 52;
stallFlight.throttle = 0.1;
for (let t = 0; t < 3; t += 1 / 30) {
  stepFlight(stallFlight, { pitch: 0.6, roll: 0, rudder: 0, throttleDelta: 0, brake: false }, 1 / 30);
}
assert(stallFlight.stallWarning, 'stall warning fires below stall speed');
assert(stallFlight.verticalFpm < -300, 'stall drops the nose: VSI ' + Math.round(stallFlight.verticalFpm));

const shearRoute = ROUTES.find((r) => r.windKt.some((kt, i) =>
  i > 0 && Math.abs(kt - r.windKt[i - 1]) >= 36));
assert(Boolean(shearRoute), 'found a route with a sharp shear boundary: ' + shearRoute.id);
const shearBand = shearRoute.windKt.findIndex((kt, i) =>
  i > 0 && Math.abs(kt - shearRoute.windKt[i - 1]) >= 36);
const shearFlight = createFlight(shearRoute);
shearFlight.altitudeFt = WIND_BANDS[shearBand].floorFt + 40;
shearFlight.speedKt = 168;
shearFlight.throttle = 0.68;
const cargoBefore = shearFlight.cargoCondition;
for (let t = 0; t < 4; t += 1 / 30) {
  shearFlight.altitudeFt = WIND_BANDS[shearBand].floorFt + 40; // hold in the shear
  stepFlight(shearFlight, { pitch: 0, roll: 0, rudder: 0, throttleDelta: 0, brake: false }, 1 / 30);
}
assert(shearFlight.shearWarning, 'shear warning fires at the boundary');
assert(shearFlight.damage > 0 && shearFlight.cargoCondition < cargoBefore,
  'shear damages airframe and cargo (damage ' + shearFlight.damage.toFixed(1) + ')');
assert(windBandIndexAtAltitude(0) === 0 && windBandIndexAtAltitude(10499) === 5,
  'altitude maps to band 1 at sea level and band 6 at the ceiling');

// 4. Autopilot flies the whole test route: climb to the best band, cruise,
// descend, land on the destination strip with a grade.
const flight = createFlight(testRoute);
const bestBand = WIND_BANDS[testRoute.bestBandIndex];
const bestAlt = (bestBand.floorFt + bestBand.ceilFt) / 2;
let maxAltitude = 0;
let secondsInBestBand = 0;
const dt = 1 / 30;
for (let t = 0; t < 420 && !flight.finished; t += dt) {
  const distKm = distanceToDestKm(flight);
  const headingError = angleDiffDeg(bearingToDestDeg(flight), flight.headingDeg);
  const desiredAlt = Math.max(40, Math.min(bestAlt, distKm * 135));
  const targetSpeed = distKm > 9 ? 168 : distKm > 4 ? 138 : 112;
  flight.gearDown = distKm < 9;
  let pitchCommand = clamp((desiredAlt - flight.altitudeFt) / 650, -1, 1);
  if (flight.altitudeFt < 380 && distKm < 2.2) pitchCommand = Math.max(pitchCommand, -0.16); // flare
  stepFlight(flight, {
    pitch: pitchCommand,
    roll: clamp(headingError / 26, -1, 1),
    rudder: 0,
    throttleDelta: clamp((targetSpeed - flight.speedKt) / 22, -1, 1),
    brake: distKm < 3 && flight.speedKt > 122,
  }, dt);
  maxAltitude = Math.max(maxAltitude, flight.altitudeFt);
  if (windBandIndexAtAltitude(flight.altitudeFt) === testRoute.bestBandIndex) secondsInBestBand += dt;
}
console.log('autopilot ' + testRoute.id + ': outcome ' + flight.outcome
  + ' in ' + flight.elapsedSec.toFixed(0) + ' s (deadline ' + testRoute.deadlineSec + ' s)'
  + ', max alt ' + Math.round(maxAltitude) + ' ft, best-band ' + secondsInBestBand.toFixed(0) + ' s'
  + ', fuel left ' + flight.fuelGallons.toFixed(1) + '/' + testRoute.fuelGallons
  + ', rings ' + flight.ringsHit.filter(Boolean).length + '/3'
  + ', cargo ' + Math.round(flight.cargoCondition) + '%'
  + ', grade ' + (flight.landingGrade ? flight.landingGrade.label : 'none')
  + ', score ' + flight.score);
assert(flight.finished, 'autopilot flight reaches an outcome');
assert(flight.outcome === 'landed', 'autopilot lands at ' + testRoute.dest.code);
assert(flight.landingGrade && flight.landingGrade.points > 0, 'landing is graded');
assert(flight.fuelGallons > 0, 'autopilot lands with fuel to spare');
assert(secondsInBestBand > 20, 'autopilot spends real time in the best wind band');
assert(flight.score > 0, 'score computed: ' + flight.score);

console.log('PLAYTEST PASS — ' + checks + ' checks, 24 airfields, 552 routes, 6 wind bands');
