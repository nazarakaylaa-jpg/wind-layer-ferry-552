// main.js — screens (route map / flight / debrief), keyboard and mouse
// input, and deterministic shot modes (?shot=cover|map|cockpit|approach)
// that stage the real game state for screenshots.

import {
  AIRFIELDS, ROUTES, WIND_BANDS, routeByCodes,
} from './world-data.js';
import { createFlight, stepFlight } from './sim.js';
import {
  drawFlightScene, drawRouteMap, drawDebrief, drawHelpOverlay,
  airfieldMapPos, START_BUTTON,
} from './render.js';
import { ensureAudio, updateFlightAudio, playRingChime, playLandingThump } from './audio.js';

const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');
const W = canvas.width;
const H = canvas.height;

function fitCanvasToWindow() {
  const scale = Math.min(window.innerWidth / W, window.innerHeight / H);
  canvas.style.width = Math.floor(W * scale) + 'px';
  canvas.style.height = Math.floor(H * scale) + 'px';
}
window.addEventListener('resize', fitCanvasToWindow);
fitCanvasToWindow();

// A showcase route for shots and first load: mid-length, a strong tailwind
// layer and a punishing headwind layer, so the mechanic reads at a glance.
function pickShowcaseRoute() {
  let best = null;
  let bestScore = -Infinity;
  for (const route of ROUTES) {
    if (route.distanceKm < 56 || route.distanceKm > 86) continue;
    // Best layer in the middle of the stack, so the cover shot shows a
    // headwind ribbon above and below the tailwind you are riding.
    if (route.bestBandIndex < 2 || route.bestBandIndex > 3) continue;
    if (route.dest.terrain !== 'town') continue;
    const spread = Math.max(...route.windKt) - Math.min(...route.windKt);
    // Runway roughly aligned with the route, so final approach reads.
    let align = Math.abs(route.bearingDeg - route.dest.runwayHeadingDeg) % 180;
    if (align > 90) align = 180 - align;
    const score = spread - Math.abs(route.distanceKm - 70) * 0.4 - align * 0.35;
    if (score > bestScore) { bestScore = score; best = route; }
  }
  return best;
}

const showcaseRoute = pickShowcaseRoute();
const state = {
  screen: 'map', // 'map' | 'flight'
  originIndex: showcaseRoute.origin.index,
  destIndex: showcaseRoute.dest.index,
  flight: null,
  view: 'chase', // 'chase' | 'cockpit'
  theme: 'day',
  paused: false,
  help: false,
  timeSec: 0,
  keys: new Set(),
  mouse: { x: W / 2, y: H / 2, activeUntil: 0 },
  ringsSeen: 0,
  finishSeen: false,
  shotMode: null,
};

function selectedRoute() {
  return routeByCodes(AIRFIELDS[state.originIndex].code, AIRFIELDS[state.destIndex].code);
}

function startFlight(route) {
  state.flight = createFlight(route);
  state.screen = 'flight';
  state.view = 'chase';
  state.theme = 'day';
  state.paused = false;
  state.ringsSeen = 0;
  state.finishSeen = false;
}

// Stage a real flight at a chosen point on the showcase route. Used by the
// shot modes only; the state is the same sim the player flies.
function stageFlight({ kmFromDest, altitudeFt, speedKt, throttle, view, theme, gearDown, ringsHit }) {
  const route = showcaseRoute;
  startFlight(route);
  const flight = state.flight;
  const fraction = 1 - kmFromDest / route.distanceKm;
  flight.xKm = route.origin.xKm + (route.dest.xKm - route.origin.xKm) * fraction;
  flight.yKm = route.origin.yKm + (route.dest.yKm - route.origin.yKm) * fraction;
  flight.altitudeFt = altitudeFt;
  flight.speedKt = speedKt;
  flight.throttle = throttle;
  flight.headingDeg = route.bearingDeg;
  flight.gearDown = gearDown;
  flight.ringsHit = ringsHit.slice();
  flight.elapsedSec = Math.round(route.deadlineSec * fraction * 0.82);
  flight.fuelGallons = Math.round(route.fuelGallons * (1 - fraction * 0.72) * 10) / 10;
  flight.fuelUsedGallons = route.fuelGallons - flight.fuelGallons;
  flight.bestBandSeconds = Math.round(flight.elapsedSec * 0.55);
  flight.message = 'BAND ' + (route.bestBandIndex + 1) + ' is your tailwind — stay in the '
    + WIND_BANDS[route.bestBandIndex].name + ' layer.';
  flight.messageTimer = 999;
  state.view = view;
  state.theme = theme;
  state.ringsSeen = ringsHit.filter(Boolean).length;
  return flight;
}

function applyShotMode(name) {
  state.shotMode = name;
  const route = showcaseRoute;
  const bestBand = WIND_BANDS[route.bestBandIndex];
  const bestAlt = Math.round((bestBand.floorFt + bestBand.ceilFt) / 2);
  if (name === 'map') {
    state.screen = 'map';
    state.originIndex = route.origin.index;
    state.destIndex = route.dest.index;
  } else if (name === 'cover') {
    // Just short of ring 3, inside the best tailwind layer, island ahead.
    const kmFromDest = route.distanceKm * 0.2 + 4.2;
    stageFlight({
      kmFromDest, altitudeFt: bestAlt, speedKt: 172, throttle: 0.72,
      view: 'chase', theme: 'day', gearDown: false, ringsHit: [true, true, false],
    });
  } else if (name === 'cockpit') {
    stageFlight({
      kmFromDest: 8.6, altitudeFt: 1950, speedKt: 132, throttle: 0.5,
      view: 'cockpit', theme: 'day', gearDown: true, ringsHit: [true, true, true],
    });
  } else if (name === 'approach') {
    const flight = stageFlight({
      kmFromDest: 5.8, altitudeFt: 1080, speedKt: 114, throttle: 0.42,
      view: 'chase', theme: 'dusk', gearDown: true, ringsHit: [true, true, true],
    });
    // Final approach, slightly offset from the centreline so the lit
    // strip reads beside the plane instead of hiding behind it.
    const stripRad = route.dest.runwayHeadingDeg * Math.PI / 180;
    flight.xKm = route.dest.xKm - Math.sin(stripRad) * 5.8 + Math.cos(stripRad) * 0.95;
    flight.yKm = route.dest.yKm - Math.cos(stripRad) * 5.8 - Math.sin(stripRad) * 0.95;
    flight.headingDeg = route.dest.runwayHeadingDeg - 9;
    flight.message = 'Final approach ' + route.dest.code + ' — gear down, land on the lit strip.';
  }
  // One frozen frame at a fixed clock: screenshots are deterministic.
  state.timeSec = 12.5;
  drawFrame(0);
}

function cycleDest(step) {
  let next = state.destIndex;
  do {
    next = (next + step + AIRFIELDS.length) % AIRFIELDS.length;
  } while (next === state.originIndex);
  state.destIndex = next;
}
function cycleOrigin(step) {
  let next = state.originIndex;
  do {
    next = (next + step + AIRFIELDS.length) % AIRFIELDS.length;
  } while (next === state.destIndex);
  state.originIndex = next;
}

window.addEventListener('keydown', (event) => {
  ensureAudio();
  const key = event.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) event.preventDefault();
  if (event.repeat) { state.keys.add(key); return; }
  state.keys.add(key);
  if (key === 'h') state.help = !state.help;
  if (state.screen === 'map') {
    if (key === 'arrowright' || key === 'arrowdown') {
      if (event.shiftKey) cycleOrigin(1); else cycleDest(1);
    } else if (key === 'arrowleft' || key === 'arrowup') {
      if (event.shiftKey) cycleOrigin(-1); else cycleDest(-1);
    } else if (key === 'enter') {
      startFlight(selectedRoute());
    }
    return;
  }
  // Flight screen.
  if (key === 'c') state.view = state.view === 'chase' ? 'cockpit' : 'chase';
  if (key === 'g' && state.flight) state.flight.gearDown = !state.flight.gearDown;
  if (key === 'p') state.paused = !state.paused;
  if (key === 'm') { state.screen = 'map'; state.paused = false; }
  if (key === 'r' && state.flight) startFlight(state.flight.route);
  if (key === 'enter' && state.flight && state.flight.finished) startFlight(state.flight.route);
});
window.addEventListener('keyup', (event) => state.keys.delete(event.key.toLowerCase()));
window.addEventListener('blur', () => state.keys.clear());

function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) / rect.width * W,
    y: (event.clientY - rect.top) / rect.height * H,
  };
}
canvas.addEventListener('mousemove', (event) => {
  const point = canvasPoint(event);
  state.mouse.x = point.x;
  state.mouse.y = point.y;
  state.mouse.activeUntil = state.timeSec + 2.5;
});
canvas.addEventListener('click', (event) => {
  ensureAudio();
  if (state.screen !== 'map') return;
  const point = canvasPoint(event);
  if (point.x >= START_BUTTON.x && point.x <= START_BUTTON.x + START_BUTTON.w
    && point.y >= START_BUTTON.y && point.y <= START_BUTTON.y + START_BUTTON.h) {
    startFlight(selectedRoute());
    return;
  }
  let nearest = null;
  let nearestDist = 44;
  for (const field of AIRFIELDS) {
    const pos = airfieldMapPos(field);
    const d = Math.hypot(point.x - pos.x, point.y - pos.y);
    if (d < nearestDist) { nearestDist = d; nearest = field; }
  }
  if (!nearest) return;
  if (event.shiftKey) {
    if (nearest.index !== state.destIndex) state.originIndex = nearest.index;
  } else if (nearest.index !== state.originIndex) {
    state.destIndex = nearest.index;
  }
});
canvas.addEventListener('wheel', (event) => {
  if (state.screen !== 'flight' || !state.flight) return;
  event.preventDefault();
  state.flight.throttle = Math.max(0, Math.min(1,
    state.flight.throttle + (event.deltaY < 0 ? 0.06 : -0.06)));
}, { passive: false });

function readInput() {
  const keys = state.keys;
  let pitch = 0;
  let roll = 0;
  if (keys.has('w') || keys.has('arrowup')) pitch += 1;
  if (keys.has('s') || keys.has('arrowdown')) pitch -= 1;
  if (keys.has('a') || keys.has('arrowleft')) roll -= 1;
  if (keys.has('d') || keys.has('arrowright')) roll += 1;
  if (state.timeSec < state.mouse.activeUntil && pitch === 0 && roll === 0) {
    roll = Math.max(-1, Math.min(1, (state.mouse.x - W / 2) / (W * 0.30)));
    pitch = Math.max(-1, Math.min(1, (H * 0.46 - state.mouse.y) / (H * 0.30)));
    if (Math.abs(roll) < 0.08) roll = 0;
    if (Math.abs(pitch) < 0.08) pitch = 0;
  }
  let throttleDelta = 0;
  if (keys.has('shift')) throttleDelta += 1;
  if (keys.has('control')) throttleDelta -= 1;
  return {
    pitch,
    roll,
    rudder: (keys.has('e') ? 1 : 0) - (keys.has('q') ? 1 : 0),
    throttleDelta,
    brake: keys.has(' '),
  };
}

function drawFrame(dtSec) {
  if (state.screen === 'map') {
    drawRouteMap(ctx, W, H, {
      origin: AIRFIELDS[state.originIndex],
      dest: AIRFIELDS[state.destIndex],
      route: selectedRoute(),
    }, state.timeSec);
  } else if (state.flight) {
    drawFlightScene(ctx, W, H, state.flight, state.view, state.theme, state.timeSec);
    if (state.flight.finished) drawDebrief(ctx, W, H, state.flight);
    if (state.paused && !state.flight.finished) {
      ctx.fillStyle = 'rgba(5,16,30,0.55)';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 44px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('PAUSED — P to resume', W / 2, H / 2);
    }
  }
  if (state.help) drawHelpOverlay(ctx, W, H);
}

let lastTimestamp = performance.now();
function gameLoop(timestamp) {
  const dtSec = Math.min(0.05, (timestamp - lastTimestamp) / 1000);
  lastTimestamp = timestamp;
  if (!state.shotMode) {
    state.timeSec += dtSec;
    if (state.screen === 'flight' && state.flight && !state.paused && !state.help) {
      stepFlight(state.flight, readInput(), dtSec);
      const ringsNow = state.flight.ringsHit.filter(Boolean).length;
      if (ringsNow > state.ringsSeen) { playRingChime(); state.ringsSeen = ringsNow; }
      if (state.flight.finished && !state.finishSeen) {
        state.finishSeen = true;
        playLandingThump(state.flight.outcome !== 'landed'
          || (state.flight.landingGrade && state.flight.landingGrade.points < 45));
      }
      updateFlightAudio(state.flight, dtSec);
    }
    drawFrame(dtSec);
  }
  requestAnimationFrame(gameLoop);
}

const shotParam = new URLSearchParams(window.location.search).get('shot');
if (shotParam && ['cover', 'map', 'cockpit', 'approach'].includes(shotParam)) {
  applyShotMode(shotParam);
} else {
  drawFrame(0);
}
requestAnimationFrame(gameLoop);
