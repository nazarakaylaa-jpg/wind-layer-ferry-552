// sim.js — pure flight simulation: throttle, stall, turns, wind-band fuel
// burn, turbulence shear, rings, landing grade and score. No DOM, no canvas,
// so test/playtest.mjs imports the exact code the browser flies.

import {
  AIRFIELDS, WIND_BANDS, MAX_ALTITUDE_FT, windBandIndexAtAltitude,
} from './world-data.js';

export const STALL_SPEED_KT = 62;
export const CRUISE_SPEED_KT = 168;
export const MAX_SPEED_KT = 232;
// World speed scale: knots to chart kilometres per second, tuned so a
// typical 60 km hop takes about 90 seconds of flying.
export const KT_TO_KM_PER_SEC = 0.0042;

const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
export function angleDiffDeg(a, b) {
  let d = (a - b) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

// Ground height under a point: island peaks near airfields, sea elsewhere.
// Each strip sits on a flattened plateau so the runway itself is landable
// even on a volcano island; the peak rises beside it, not through it.
export function terrainHeightFt(xKm, yKm) {
  let height = 0;
  for (const field of AIRFIELDS) {
    const d = Math.hypot(xKm - field.xKm, yKm - field.yKm);
    if (d < 1.7) {
      height = Math.max(height, 26);
    } else if (d < field.islandRadiusKm) {
      // Rises gently from the strip plateau to a ridge, then falls to the
      // beach: a climb-out at cruise pitch always clears your own island,
      // but descending blind over a volcano still bites.
      const fraction = (d - 1.7) / Math.max(0.4, field.islandRadiusKm - 1.7);
      const ridge = Math.pow(Math.sin(Math.PI * Math.min(1, fraction)), 1.6);
      height = Math.max(height, 26 + field.peakFt * 0.42 * ridge);
    }
  }
  return height;
}

export function createFlight(route) {
  return {
    route,
    xKm: route.origin.xKm,
    yKm: route.origin.yKm,
    altitudeFt: 1400,
    headingDeg: route.bearingDeg,
    speedKt: 118,
    throttle: 0.62,
    pitch: 0,          // -1 dive .. 1 climb, smoothed control state
    bankDeg: 0,
    verticalFpm: 0,
    fuelGallons: route.fuelGallons,
    fuelUsedGallons: 0,
    damage: 0,         // 0 pristine .. 100 wrecked
    cargoCondition: 100,
    elapsedSec: 0,
    ringsHit: [false, false, false],
    gearDown: true,
    onGround: false,
    finished: false,
    outcome: null,     // 'landed' | 'crashed' | 'ditched' | 'cargo-lost'
    landingGrade: null,
    score: 0,
    message: 'Climb into a green TAIL band. Land at ' + route.dest.code + '.',
    messageTimer: 6,
    stallWarning: false,
    shearWarning: false,
    bestBandSeconds: 0,
    headwindSeconds: 0,
  };
}

// The wind you actually feel: the band's along-track value projected onto
// your current heading, so turning away from the route wastes the push.
export function windEffectKt(flight) {
  const bandIndex = windBandIndexAtAltitude(flight.altitudeFt);
  const bandWind = flight.route.windKt[bandIndex];
  const alignment = Math.cos(angleDiffDeg(flight.headingDeg, flight.route.bearingDeg) * Math.PI / 180);
  return { bandIndex, bandWindKt: bandWind, effectiveKt: bandWind * alignment };
}

export function groundSpeedKt(flight) {
  return Math.max(18, flight.speedKt + windEffectKt(flight).effectiveKt);
}

// Fuel burn per second. A tailwind band does not change the engine's burn,
// it shortens the trip; a headwind band stretches it. Climbing and high
// throttle burn more, which is the trade against reaching a better band.
export function fuelBurnPerSec(flight) {
  if (flight.fuelGallons <= 0) return 0;
  const climbExtra = Math.max(0, flight.verticalFpm) / 3800 * 0.05;
  return 0.07 + flight.throttle * flight.throttle * 0.24 + climbExtra;
}

function gradeLanding(flight, sinkFpm, alignmentDeg, centreOffsetKm) {
  let points = 100;
  points -= Math.max(0, sinkFpm - 260) / 9;
  points -= Math.abs(alignmentDeg) * 1.5;
  points -= centreOffsetKm * 26;
  points -= Math.max(0, flight.speedKt - 118) * 0.55;
  if (!flight.gearDown) points -= 38;
  points = clamp(Math.round(points), 0, 100);
  const label = points >= 88 ? 'S — greased it'
    : points >= 74 ? 'A — smooth arrival'
    : points >= 58 ? 'B — firm but fine'
    : points >= 40 ? 'C — hard arrival'
    : 'D — bent metal';
  return { points, label };
}

export function computeScore(flight) {
  const route = flight.route;
  const timeBonus = Math.max(0, route.deadlineSec - flight.elapsedSec) * 6;
  const fuelBonus = Math.max(0, flight.fuelGallons) * 9;
  const ringBonus = flight.ringsHit.filter(Boolean).length * 220;
  const cargoBonus = flight.cargoCondition * 4;
  const landingBonus = flight.landingGrade ? flight.landingGrade.points * 8 : 0;
  const damagePenalty = flight.damage * 7;
  return Math.max(0, Math.round(
    600 + timeBonus + fuelBonus + ringBonus + cargoBonus + landingBonus - damagePenalty,
  ));
}

function finishFlight(flight, outcome, message) {
  flight.finished = true;
  flight.outcome = outcome;
  flight.message = message;
  flight.score = outcome === 'landed' ? computeScore(flight) : Math.round(computeScore(flight) * 0.18);
}

// input: { pitch, roll, rudder, throttleDelta, brake } each -1..1-ish.
export function stepFlight(flight, input, dtSec) {
  if (flight.finished) return flight;
  const dt = clamp(dtSec, 0, 0.05);
  const route = flight.route;
  flight.elapsedSec += dt;
  flight.messageTimer = Math.max(0, flight.messageTimer - dt);

  // Throttle and speed: engine pushes toward a throttle-set speed, pitch
  // trades speed for height, the brake and gear drag bleed it off.
  flight.throttle = clamp(flight.throttle + (input.throttleDelta || 0) * dt * 0.55, 0, 1);
  if (flight.fuelGallons <= 0) flight.throttle = 0;
  const targetSpeed = 42 + flight.throttle * (MAX_SPEED_KT - 42);
  flight.speedKt += (targetSpeed - flight.speedKt) * Math.min(1, dt * 0.55);
  flight.pitch += ((input.pitch || 0) - flight.pitch) * Math.min(1, dt * 5);
  flight.speedKt -= flight.pitch * dt * 26;
  if (input.brake) flight.speedKt -= dt * 34;
  if (flight.gearDown) flight.speedKt -= dt * 3.2;
  flight.speedKt = clamp(flight.speedKt, 24, MAX_SPEED_KT + 26);

  // Bank turns the nose; rudder yaws it slowly and skids the cargo.
  const targetBank = clamp((input.roll || 0), -1, 1) * 52;
  flight.bankDeg += (targetBank - flight.bankDeg) * Math.min(1, dt * 3.4);
  const turnRate = Math.tan(flight.bankDeg * Math.PI / 180) * 22 * (120 / Math.max(70, flight.speedKt));
  flight.headingDeg = (flight.headingDeg + turnRate * dt + (input.rudder || 0) * dt * 7 + 360) % 360;

  // Vertical: pitch commands climb, low speed stalls and drops the nose.
  flight.stallWarning = flight.speedKt < STALL_SPEED_KT + 8;
  // Arcade vertical authority: the chart compresses horizontal distance far
  // more than altitude, so a layer change or a descent from the JET band
  // must be flyable inside one short hop. Diving is faster than climbing.
  const pitchRate = flight.pitch >= 0 ? 3800 : 7600;
  let climbFpm = flight.pitch * pitchRate * clamp(flight.speedKt / 130, 0.35, 1.25);
  if (flight.speedKt < STALL_SPEED_KT) {
    climbFpm -= (STALL_SPEED_KT - flight.speedKt) * 46;
    flight.cargoCondition = Math.max(0, flight.cargoCondition - dt * 2.2);
  }
  if (flight.fuelGallons <= 0) climbFpm = Math.min(climbFpm, -420); // glide
  flight.verticalFpm += (climbFpm - flight.verticalFpm) * Math.min(1, dt * 2.6);
  flight.altitudeFt = clamp(flight.altitudeFt + flight.verticalFpm * dt / 60, 0, MAX_ALTITUDE_FT);

  // Wind band bookkeeping: reward time in the best band, punish headwind
  // time only through the longer trip it causes.
  const wind = windEffectKt(flight);
  if (wind.bandIndex === route.bestBandIndex) flight.bestBandSeconds += dt;
  if (wind.bandWindKt < -8) flight.headwindSeconds += dt;

  // Shear: crossing between bands whose wind differs sharply shakes the
  // airframe and fragile cargo, worst right at the boundary.
  const band = WIND_BANDS[wind.bandIndex];
  const nearBoundary = Math.min(
    Math.abs(flight.altitudeFt - band.floorFt),
    Math.abs(flight.altitudeFt - band.ceilFt),
  ) < 130;
  const neighbour = flight.altitudeFt - band.floorFt < band.ceilFt - flight.altitudeFt
    ? wind.bandIndex - 1 : wind.bandIndex + 1;
  const shearKt = neighbour >= 0 && neighbour < WIND_BANDS.length
    ? Math.abs(route.windKt[neighbour] - wind.bandWindKt) : 0;
  flight.shearWarning = nearBoundary && shearKt >= 34 && flight.altitudeFt > 500;
  if (flight.shearWarning) {
    flight.damage = Math.min(100, flight.damage + dt * 1.5);
    flight.cargoCondition = Math.max(0, flight.cargoCondition - dt * (route.cargo === 'fragile glass' ? 4.5 : 1.6));
    if (flight.messageTimer <= 0) {
      flight.message = 'WIND SHEAR at band boundary — climb or descend through it.';
      flight.messageTimer = 2.4;
    }
  }

  // Move over the chart at ground speed (airspeed plus wind push).
  const headingRad = flight.headingDeg * Math.PI / 180;
  const kmPerSec = groundSpeedKt(flight) * KT_TO_KM_PER_SEC;
  flight.xKm += Math.sin(headingRad) * kmPerSec * dt;
  flight.yKm += Math.cos(headingRad) * kmPerSec * dt;

  // Fuel.
  const burn = fuelBurnPerSec(flight) * dt;
  flight.fuelGallons = Math.max(0, flight.fuelGallons - burn);
  flight.fuelUsedGallons += burn;
  if (flight.fuelGallons <= 0 && flight.messageTimer <= 0 && flight.altitudeFt > 300) {
    flight.message = 'TANKS DRY — glide to ' + route.dest.code + ' or ditch.';
    flight.messageTimer = 3;
  }

  // Checkpoint rings: pass near the ring centre at a sane altitude.
  route.rings.forEach((ring, i) => {
    if (flight.ringsHit[i]) return;
    const d = Math.hypot(flight.xKm - ring.xKm, flight.yKm - ring.yKm);
    if (d < ring.radiusKm && Math.abs(flight.altitudeFt - ring.altitudeFt) < 1500) {
      flight.ringsHit[i] = true;
      flight.message = 'Ring ' + (i + 1) + ' of 3 — cargo bonus banked.';
      flight.messageTimer = 2.6;
    }
  });

  // Cargo spoils slowly, faster once the deadline passes.
  const spoilRate = flight.elapsedSec > route.deadlineSec ? 1.15 : 0.14;
  flight.cargoCondition = Math.max(0, flight.cargoCondition - dt * spoilRate);
  if (flight.cargoCondition <= 0) {
    finishFlight(flight, 'cargo-lost', 'The ' + route.cargo + ' spoiled before arrival.');
    return flight;
  }
  if (flight.damage >= 100) {
    finishFlight(flight, 'crashed', 'Airframe gave up under damage.');
    return flight;
  }

  // Ground contact: runway at the destination wins, anything else hurts.
  const groundFt = terrainHeightFt(flight.xKm, flight.yKm);
  const destDistKm = Math.hypot(flight.xKm - route.dest.xKm, flight.yKm - route.dest.yKm);
  const runwayAlignment = Math.min(
    Math.abs(angleDiffDeg(flight.headingDeg, route.dest.runwayHeadingDeg)),
    Math.abs(angleDiffDeg(flight.headingDeg, route.dest.runwayHeadingDeg + 180)),
  );
  if (flight.altitudeFt <= groundFt + 90 && flight.verticalFpm <= 60) {
    const sinkFpm = Math.max(0, -flight.verticalFpm);
    const onRunway = destDistKm < 1.55 && groundFt < 700;
    if (onRunway && sinkFpm < 980 && flight.speedKt < 172) {
      flight.altitudeFt = groundFt + 24;
      flight.onGround = true;
      flight.landingGrade = gradeLanding(flight, sinkFpm, runwayAlignment, destDistKm);
      if (!flight.gearDown) flight.damage = Math.min(100, flight.damage + 34);
      if (sinkFpm > 560) flight.damage = Math.min(100, flight.damage + 22);
      finishFlight(flight, 'landed',
        'Landed at ' + route.dest.name + ' (' + route.dest.code + ') — ' + flight.landingGrade.label + '.');
    } else if (groundFt <= 40 && destDistKm >= 1.55) {
      finishFlight(flight, 'ditched', 'Ditched in the sea short of ' + route.dest.code + '.');
    } else {
      finishFlight(flight, 'crashed',
        sinkFpm >= 980 ? 'Hit the ground far too hard.' : 'Struck terrain away from the strip.');
    }
  }
  return flight;
}

export function distanceToDestKm(flight) {
  return Math.hypot(flight.xKm - flight.route.dest.xKm, flight.yKm - flight.route.dest.yKm);
}
export function bearingToDestDeg(flight) {
  const deg = Math.atan2(
    flight.route.dest.xKm - flight.xKm,
    flight.route.dest.yKm - flight.yKm,
  ) * 180 / Math.PI;
  return (deg + 360) % 360;
}
