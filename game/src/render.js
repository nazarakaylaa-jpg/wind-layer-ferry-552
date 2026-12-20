// render.js — canvas drawing: pseudo-3D sea and islands, the ferry plane,
// coloured wind ribbons, altimeter tape, lit instruments, route map, debrief.
// Pure drawing from sim state; it never advances the simulation.

import {
  AIRFIELDS, WIND_BANDS, GAME_TITLE, AIRFIELD_COUNT, ROUTE_COUNT,
  WIND_BAND_COUNT, windBandIndexAtAltitude, seededRandom,
} from './world-data.js';
import { windEffectKt, groundSpeedKt, distanceToDestKm, bearingToDestDeg, angleDiffDeg } from './sim.js';

const FONT = 'system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

export const THEMES = {
  day: {
    skyTop: '#2b7fd4', skyMid: '#7ec8ee', skyLow: '#dff4fb',
    seaFar: '#1b7fa8', seaNear: '#0d5f86', sun: '#fff3b0', sunX: 0.78, sunY: 0.16,
    island: '#3e9e57', islandDark: '#2b7a40', beach: '#eed9a4', rock: '#8a7a68',
    cloud: 'rgba(255,255,255,0.92)', haze: 'rgba(220,242,250,0.35)',
  },
  dusk: {
    skyTop: '#3b3f7a', skyMid: '#c65d7b', skyLow: '#ffb26b',
    seaFar: '#4a5f9e', seaNear: '#27356e', sun: '#ffd9a0', sunX: 0.24, sunY: 0.34,
    island: '#2f6e4e', islandDark: '#1f4d35', beach: '#d9b98a', rock: '#6e5a52',
    cloud: 'rgba(255,214,190,0.85)', haze: 'rgba(255,178,107,0.28)',
  },
};

// Deterministic cloud field over the chart, same for every player.
const CLOUDS = (() => {
  const rand = seededRandom(20261220);
  return Array.from({ length: 260 }, () => ({
    xKm: rand() * 170 - 10, yKm: rand() * 116 - 10,
    altitudeFt: 2600 + rand() * 5200, sizeKm: 1.1 + rand() * 2.6,
  }));
})();

function roundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function chip(ctx, x, y, text, fill, ink, fontPx) {
  ctx.font = '800 ' + fontPx + 'px ' + FONT;
  const w = ctx.measureText(text).width + 22;
  ctx.fillStyle = fill;
  roundedRect(ctx, x, y, w, fontPx + 16, 9);
  ctx.fill();
  ctx.fillStyle = ink;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 11, y + (fontPx + 16) / 2 + 1);
  return w;
}

// Camera projection: world km + altitude ft to screen px. Returns null
// behind the camera. forwardKm drives perspective scale.
function makeProjector(flight, w, h) {
  const headingRad = flight.headingDeg * Math.PI / 180;
  const sinH = Math.sin(headingRad);
  const cosH = Math.cos(headingRad);
  const horizonY = h * 0.455 - flight.pitch * h * 0.055 + flight.bankDeg * 0.4;
  const focal = h * 1.18;
  return function project(xKm, yKm, altitudeFt) {
    const dx = xKm - flight.xKm;
    const dy = yKm - flight.yKm;
    const forwardKm = dx * sinH + dy * cosH;
    const rightKm = dx * cosH - dy * sinH;
    if (forwardKm < 0.35) return null;
    const sx = w / 2 + (rightKm / forwardKm) * focal;
    // Vertical exaggeration (1900 ft per km instead of 3280): islands,
    // peaks and the runway read as terrain, not a flat strip on the sea.
    const sy = horizonY - ((altitudeFt - flight.altitudeFt) / (forwardKm * 1900)) * focal;
    return { x: sx, y: sy, forwardKm, scale: focal / forwardKm };
  };
}

function drawSkyAndSea(ctx, w, h, flight, theme, timeSec) {
  const horizonY = h * 0.455 - flight.pitch * h * 0.055;
  const sky = ctx.createLinearGradient(0, 0, 0, horizonY);
  sky.addColorStop(0, theme.skyTop);
  sky.addColorStop(0.62, theme.skyMid);
  sky.addColorStop(1, theme.skyLow);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, horizonY + 2);
  // Sun with glow.
  const sunX = w * theme.sunX;
  const sunY = h * theme.sunY;
  const glow = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 150);
  glow.addColorStop(0, theme.sun);
  glow.addColorStop(0.25, 'rgba(255,240,190,0.55)');
  glow.addColorStop(1, 'rgba(255,240,190,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(sunX - 160, sunY - 160, 320, 320);
  ctx.fillStyle = theme.sun;
  ctx.beginPath();
  ctx.arc(sunX, sunY, 30, 0, Math.PI * 2);
  ctx.fill();
  // Sea below the horizon with moving sparkle bands.
  const sea = ctx.createLinearGradient(0, horizonY, 0, h);
  sea.addColorStop(0, theme.seaFar);
  sea.addColorStop(1, theme.seaNear);
  ctx.fillStyle = sea;
  ctx.fillRect(0, horizonY, w, h - horizonY);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, horizonY, w, h - horizonY);
  ctx.clip();
  for (let i = 0; i < 46; i++) {
    const t = ((i / 46) + (timeSec * 0.016 * groundSpeedKt(flight) / 170)) % 1;
    const y = horizonY + Math.pow(t, 2.1) * (h - horizonY);
    const width = 30 + t * 260;
    const x = ((i * 197.3) % (w + 200)) - 100 + Math.sin(timeSec * 0.7 + i) * 14;
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.05 + t * 0.20).toFixed(3) + ')';
    ctx.lineWidth = 1 + t * 3;
    ctx.beginPath();
    ctx.moveTo(x - width / 2, y);
    ctx.lineTo(x + width / 2, y);
    ctx.stroke();
  }
  ctx.restore();
  return horizonY;
}

function islandOutlinePoints(field, wobbleSeed) {
  const rand = seededRandom(wobbleSeed);
  const points = [];
  const steps = 14;
  for (let i = 0; i < steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    const radius = field.islandRadiusKm * (0.78 + rand() * 0.38);
    points.push({
      xKm: field.xKm + Math.sin(angle) * radius * 1.18,
      yKm: field.yKm + Math.cos(angle) * radius * 0.82,
    });
  }
  return points;
}

function drawIsland(ctx, field, project, theme, isDest, timeSec) {
  const centre = project(field.xKm, field.yKm, 0);
  if (!centre || centre.forwardKm > 95) return;
  const outline = islandOutlinePoints(field, 4000 + field.index * 131)
    .map((p) => project(p.xKm, p.yKm, 0))
    .filter(Boolean);
  if (outline.length < 5) return;
  const trace = (points, shrink) => {
    ctx.beginPath();
    points.forEach((p, i) => {
      const x = lerp(centre.x, p.x, shrink);
      const y = lerp(centre.y, p.y, shrink);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.closePath();
  };
  // Beach rim, then green interior, then the peak.
  trace(outline, 1.0);
  ctx.fillStyle = theme.beach;
  ctx.fill();
  trace(outline, 0.86);
  ctx.fillStyle = theme.island;
  ctx.fill();
  trace(outline, 0.58);
  ctx.fillStyle = theme.islandDark;
  ctx.fill();
  // Foam shoreline and tree speckle so a close island is not a flat slab.
  trace(outline, 1.04);
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = clamp(centre.scale * 0.05, 1, 4);
  ctx.stroke();
  if (centre.forwardKm < 46) {
    const rand = seededRandom(3100 + field.index * 57);
    for (let i = 0; i < 42; i++) {
      const tx = field.xKm + (rand() - 0.5) * field.islandRadiusKm * 1.65;
      const ty = field.yKm + (rand() - 0.5) * field.islandRadiusKm * 1.15;
      if (Math.hypot(tx - field.xKm, ty - field.yKm) < 1.75) continue;
      const p = project(tx, ty, 120);
      if (!p) continue;
      const s = clamp(centre.scale * 0.075, 1.4, 7);
      ctx.fillStyle = i % 4 === 0 ? '#57b96e' : '#1f6b38';
      ctx.beginPath();
      ctx.arc(p.x, p.y, s, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const peak = project(field.xKm, field.yKm, field.peakFt * 0.66);
  if (peak && field.peakFt > 700) {
    const baseHalf = Math.max(8, field.islandRadiusKm * 0.27 * centre.scale);
    ctx.beginPath();
    ctx.moveTo(centre.x - baseHalf, centre.y);
    ctx.lineTo(peak.x, peak.y);
    ctx.lineTo(centre.x + baseHalf, centre.y);
    ctx.closePath();
    ctx.fillStyle = theme.rock;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(peak.x - baseHalf * 0.22, peak.y + (centre.y - peak.y) * 0.24);
    ctx.lineTo(peak.x, peak.y);
    ctx.lineTo(peak.x + baseHalf * 0.22, peak.y + (centre.y - peak.y) * 0.24);
    ctx.closePath();
    ctx.fillStyle = field.terrain === 'volcano' ? '#e8e3da' : theme.island;
    ctx.fill();
  }
  // Town lights / houses when close enough to read.
  if (field.terrain === 'town' && centre.forwardKm < 42) {
    const rand = seededRandom(900 + field.index * 77);
    for (let i = 0; i < 26; i++) {
      const hx = field.xKm + (rand() - 0.5) * field.islandRadiusKm * 1.5;
      const hy = field.yKm + (rand() - 0.5) * field.islandRadiusKm * 1.0;
      const p = project(hx, hy, 90);
      if (!p) continue;
      const s = clamp(centre.scale * 0.055, 1.2, 5);
      ctx.fillStyle = i % 3 === 0 ? '#ffe9a8' : '#f4f1e6';
      ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s * 0.8);
    }
  }
  if (isDest) drawRunway(ctx, field, project, timeSec);
}

function drawRunway(ctx, field, project, timeSec) {
  const headingRad = field.runwayHeadingDeg * Math.PI / 180;
  const alongX = Math.sin(headingRad);
  const alongY = Math.cos(headingRad);
  const sideX = Math.cos(headingRad);
  const sideY = -Math.sin(headingRad);
  const halfLen = 1.45;
  const halfWid = 0.20;
  const corner = (a, s) => project(
    field.xKm + alongX * a + sideX * s,
    field.yKm + alongY * a + sideY * s,
    30,
  );
  const corners = [corner(-halfLen, -halfWid), corner(halfLen, -halfWid),
    corner(halfLen, halfWid), corner(-halfLen, halfWid)];
  if (corners.some((c) => !c)) return;
  ctx.beginPath();
  corners.forEach((c, i) => (i === 0 ? ctx.moveTo(c.x, c.y) : ctx.lineTo(c.x, c.y)));
  ctx.closePath();
  ctx.fillStyle = '#2e3440';
  ctx.fill();
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Centreline dashes and threshold bars.
  ctx.strokeStyle = '#ffffff';
  for (let i = 0; i < 7; i++) {
    const a0 = -halfLen + 0.25 + i * 0.38;
    const p0 = corner(a0, 0);
    const p1 = corner(a0 + 0.2, 0);
    if (!p0 || !p1) continue;
    ctx.lineWidth = clamp(p0.scale * 0.03, 1, 5);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
  }
  for (const end of [-halfLen + 0.12, halfLen - 0.12]) {
    for (let s = -3; s <= 3; s++) {
      const p0 = corner(end, s * 0.045 - 0.016);
      const p1 = corner(end + (end < 0 ? 0.22 : -0.22), s * 0.045 - 0.016);
      if (!p0 || !p1) continue;
      ctx.lineWidth = clamp(p0.scale * 0.028, 1, 5);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
  }
  // Approach light trails running out from both thresholds, so the strip
  // reads even when the plane sits on the centreline in front of it.
  for (const dir of [-1, 1]) {
    for (let i = 1; i <= 6; i++) {
      const p = corner(dir * (halfLen + i * 0.34), 0);
      if (!p) continue;
      ctx.fillStyle = i % 2 === 0 ? '#ffffff' : '#ffd166';
      ctx.beginPath();
      ctx.arc(p.x, p.y, clamp(p.scale * 0.045, 1.8, 6.5), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Edge lights, pulsing.
  const pulse = 0.55 + 0.45 * Math.sin(timeSec * 4);
  for (let i = 0; i <= 8; i++) {
    const a = -halfLen + (i / 8) * halfLen * 2;
    for (const s of [-halfWid - 0.05, halfWid + 0.05]) {
      const p = corner(a, s);
      if (!p) continue;
      ctx.fillStyle = 'rgba(255,214,90,' + pulse.toFixed(2) + ')';
      ctx.beginPath();
      ctx.arc(p.x, p.y, clamp(p.scale * 0.035, 1.4, 5), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawRings(ctx, flight, project, timeSec) {
  flight.route.rings.forEach((ring, i) => {
    if (flight.ringsHit[i]) return;
    const centre = project(ring.xKm, ring.yKm, ring.altitudeFt);
    if (!centre || centre.forwardKm > 70) return;
    const radiusPx = clamp(ring.radiusKm * centre.scale, 12, 168);
    const pulse = 1 + Math.sin(timeSec * 3 + i) * 0.04;
    ctx.save();
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = clamp(radiusPx * 0.07, 3, 11);
    ctx.shadowColor = 'rgba(255,180,40,0.85)';
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.ellipse(centre.x, centre.y, radiusPx * pulse, radiusPx * 0.94 * pulse, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(centre.x, centre.y, radiusPx * 0.86, radiusPx * 0.81, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    chip(ctx, centre.x - 52, Math.max(88, centre.y - radiusPx - 40),
      'RING ' + (i + 1) + ' · ' + ring.altitudeFt + ' FT', 'rgba(60,38,0,0.82)', '#ffd166', 17);
  });
}

function drawClouds(ctx, flight, project, theme) {
  const sorted = CLOUDS
    .map((cloud) => ({ cloud, p: project(cloud.xKm, cloud.yKm, cloud.altitudeFt) }))
    .filter((entry) => entry.p && entry.p.forwardKm > 1.2 && entry.p.forwardKm < 85)
    .sort((a, b) => b.p.forwardKm - a.p.forwardKm);
  for (const { cloud, p } of sorted) {
    const r = clamp(cloud.sizeKm * p.scale * 0.42, 6, 92);
    if (p.x < -r * 2 || p.x > 1500) continue;
    ctx.fillStyle = theme.cloud;
    for (const [ox, oy, s] of [[-0.7, 0.12, 0.62], [0, -0.1, 0.85], [0.72, 0.14, 0.58], [0.2, 0.22, 0.7]]) {
      ctx.beginPath();
      ctx.ellipse(p.x + ox * r, p.y + oy * r, r * s, r * s * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

// The signature mechanic made visible: wavy coloured ribbons for the band
// above, the band you are in, and the band below, each labelled with its
// signed wind. Chevrons stream with the wind, against it for a headwind.
function drawWindRibbons(ctx, w, h, flight, timeSec) {
  const current = windBandIndexAtAltitude(flight.altitudeFt);
  const rows = [
    { bandIndex: current + 1, y: h * 0.235, alpha: 0.30 },
    { bandIndex: current, y: h * 0.335, alpha: 0.46 },
    { bandIndex: current - 1, y: h * 0.435, alpha: 0.30 },
  ];
  for (const row of rows) {
    if (row.bandIndex < 0 || row.bandIndex >= WIND_BAND_COUNT) continue;
    const band = WIND_BANDS[row.bandIndex];
    const windKt = flight.route.windKt[row.bandIndex];
    const isCurrent = row.bandIndex === current;
    const ribbonH = isCurrent ? 40 : 30;
    ctx.save();
    ctx.globalAlpha = row.alpha;
    ctx.fillStyle = band.color;
    ctx.beginPath();
    for (let x = -20; x <= w + 20; x += 26) {
      const y = row.y + Math.sin(x * 0.011 + timeSec * 1.7 + row.bandIndex * 2) * 9;
      if (x === -20) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    for (let x = w + 20; x >= -20; x -= 26) {
      const y = row.y + ribbonH + Math.sin(x * 0.011 + timeSec * 1.7 + row.bandIndex * 2) * 9;
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    // Streaming chevrons.
    ctx.globalAlpha = Math.min(1, row.alpha + 0.34);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = isCurrent ? 5 : 4;
    ctx.lineCap = 'round';
    const dir = windKt >= 0 ? 1 : -1;
    const speed = 26 + Math.abs(windKt) * 2.4;
    for (let i = 0; i < 7; i++) {
      const travel = ((i * 190 + timeSec * speed * dir) % (w + 240) + w + 240) % (w + 240) - 120;
      const cy = row.y + ribbonH / 2 + Math.sin(travel * 0.011 + timeSec * 1.7 + row.bandIndex * 2) * 9;
      ctx.beginPath();
      ctx.moveTo(travel - dir * 13, cy - 11);
      ctx.lineTo(travel + dir * 9, cy);
      ctx.lineTo(travel - dir * 13, cy + 11);
      ctx.stroke();
    }
    ctx.restore();
    const label = (isCurrent ? 'YOU · ' : '') + 'BAND ' + (row.bandIndex + 1) + ' ' + band.name + ' · '
      + (windKt >= 0 ? 'TAIL +' + windKt : 'HEAD ' + windKt) + ' KT';
    chip(ctx, 18, row.y - 4, label,
      isCurrent ? band.dark : 'rgba(10,24,38,0.78)',
      isCurrent ? '#ffffff' : band.color, isCurrent ? 21 : 18);
  }
}

// Right-hand tape: all 6 bands stacked with their wind on this route, a
// marker at your altitude, BEST flagged. This is the layer-picker readout.
function drawAltimeterTape(ctx, w, h, flight) {
  const tapeX = w - 148;
  const tapeY = 104;
  const tapeH = Math.min(392, h - 250);
  const tapeW = 128;
  const maxAlt = WIND_BANDS[WIND_BAND_COUNT - 1].ceilFt;
  const current = windBandIndexAtAltitude(flight.altitudeFt);
  ctx.fillStyle = 'rgba(7,20,34,0.86)';
  roundedRect(ctx, tapeX - 8, tapeY - 34, tapeW + 16, tapeH + 46, 12);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 16px ' + FONT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('6 WIND BANDS', tapeX, tapeY - 17);
  for (const band of WIND_BANDS) {
    const yTop = tapeY + tapeH - (band.ceilFt / maxAlt) * tapeH;
    const yBot = tapeY + tapeH - (band.floorFt / maxAlt) * tapeH;
    const windKt = flight.route.windKt[band.index];
    ctx.fillStyle = band.color;
    ctx.globalAlpha = band.index === current ? 1 : 0.52;
    ctx.fillRect(tapeX, yTop + 1, tapeW, yBot - yTop - 2);
    ctx.globalAlpha = 1;
    ctx.fillStyle = band.index === current ? '#0b1c2c' : 'rgba(8,24,40,0.92)';
    ctx.font = '800 16px ' + FONT;
    ctx.fillText((windKt >= 0 ? '+' : '') + windKt + ' KT', tapeX + 8, (yTop + yBot) / 2);
    ctx.font = '700 12px ' + FONT;
    ctx.fillText(band.name, tapeX + 74, (yTop + yBot) / 2);
    if (band.index === flight.route.bestBandIndex) {
      ctx.fillStyle = '#0b1c2c';
      ctx.font = '900 12px ' + FONT;
      ctx.fillText('BEST', tapeX + 8, yTop + 11);
    }
  }
  const markerY = tapeY + tapeH - (clamp(flight.altitudeFt, 0, maxAlt) / maxAlt) * tapeH;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(tapeX - 4, markerY);
  ctx.lineTo(tapeX - 20, markerY - 9);
  ctx.lineTo(tapeX - 20, markerY + 9);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#0b1c2c';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 15px ' + FONT;
  ctx.fillText(Math.round(flight.altitudeFt) + ' FT', tapeX, tapeY + tapeH + 2);
}

// Detailed rear-chase ferry: wide wing, twin booms of livery, tailplane,
// fin, cargo pod, prop blur at the nose, shadow on the sea.
function drawChasePlane(ctx, w, h, flight, timeSec) {
  const cx = w / 2;
  const cy = h * 0.615 + Math.sin(timeSec * 2.1) * 3 - flight.pitch * 16;
  const span = Math.min(470, w * 0.37);
  // Shadow.
  ctx.fillStyle = 'rgba(4,32,52,0.30)';
  ctx.beginPath();
  ctx.ellipse(cx + 46, h * 0.845, span * 0.34, 15, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(flight.bankDeg * Math.PI / 180 * 0.82);
  // Wing: white centre section, orange outer panels, teal cheatline.
  const wingPath = () => {
    ctx.beginPath();
    ctx.moveTo(-span / 2, 24);
    ctx.lineTo(-span * 0.30, -8);
    ctx.lineTo(span * 0.30, -8);
    ctx.lineTo(span / 2, 24);
    ctx.lineTo(span / 2 - 16, 46);
    ctx.lineTo(-span / 2 + 16, 46);
    ctx.closePath();
  };
  wingPath();
  ctx.fillStyle = '#f7f3ea';
  ctx.fill();
  ctx.save();
  wingPath();
  ctx.clip();
  ctx.fillStyle = '#e85d3d';
  ctx.fillRect(-span / 2, -14, span * 0.24, 68);
  ctx.fillRect(span * 0.26, -14, span * 0.24, 68);
  ctx.fillStyle = '#0e7490';
  ctx.fillRect(-span / 2, 30, span, 7);
  ctx.restore();
  wingPath();
  ctx.strokeStyle = 'rgba(30,41,59,0.55)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Aileron lines and wing tanks.
  ctx.strokeStyle = 'rgba(30,41,59,0.35)';
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(s * span * 0.30, 2);
    ctx.lineTo(s * (span / 2 - 22), 34);
    ctx.stroke();
    ctx.fillStyle = '#14425e';
    ctx.beginPath();
    ctx.ellipse(s * span * 0.335, 30, 17, 9, s * 0.12, 0, Math.PI * 2);
    ctx.fill();
  }
  // Fuselage tapering to the nose.
  const bodyGrad = ctx.createLinearGradient(-44, 0, 44, 0);
  bodyGrad.addColorStop(0, '#cbd5e1');
  bodyGrad.addColorStop(0.42, '#ffffff');
  bodyGrad.addColorStop(1, '#94a3b8');
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(-40, 92);
  ctx.quadraticCurveTo(-46, 10, -26, -58);
  ctx.quadraticCurveTo(-12, -104, 0, -112);
  ctx.quadraticCurveTo(12, -104, 26, -58);
  ctx.quadraticCurveTo(46, 10, 40, 92);
  ctx.quadraticCurveTo(0, 108, -40, 92);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(30,41,59,0.5)';
  ctx.stroke();
  // Livery stripe and cargo door.
  ctx.fillStyle = '#0e7490';
  ctx.beginPath();
  ctx.moveTo(-41, 34);
  ctx.quadraticCurveTo(0, 20, 41, 34);
  ctx.lineTo(40, 56);
  ctx.quadraticCurveTo(0, 42, -40, 56);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(30,41,59,0.45)';
  ctx.strokeRect(-24, 62, 48, 34);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 17px ' + FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('FERRY', -span * 0.375, 17);
  ctx.fillText('552', span * 0.375, 17);
  // Cabin windows.
  ctx.fillStyle = '#164e63';
  for (let i = 0; i < 4; i++) {
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(s * (24 - i * 2.4), -34 + i * 17, 5.5, 7.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Cockpit glass.
  ctx.fillStyle = '#0f3550';
  ctx.beginPath();
  ctx.ellipse(0, -78, 17, 15, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(186,230,253,0.85)';
  ctx.beginPath();
  ctx.ellipse(-6, -84, 7, 5, -0.5, 0, Math.PI * 2);
  ctx.fill();
  // Prop blur disc at the nose.
  ctx.save();
  ctx.globalAlpha = 0.30 + flight.throttle * 0.22;
  ctx.fillStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.ellipse(0, -112, 78, 15, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.ellipse(0, -112, 9, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  // Tailplane and fin.
  ctx.fillStyle = '#e85d3d';
  ctx.beginPath();
  ctx.moveTo(-108, 96);
  ctx.lineTo(-26, 78);
  ctx.lineTo(26, 78);
  ctx.lineTo(108, 96);
  ctx.lineTo(98, 110);
  ctx.lineTo(-98, 110);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(30,41,59,0.45)';
  ctx.stroke();
  ctx.fillStyle = '#0e7490';
  ctx.beginPath();
  ctx.moveTo(-16, 100);
  ctx.quadraticCurveTo(-14, 52, 2, 26);
  ctx.quadraticCurveTo(20, 58, 18, 100);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(30,41,59,0.45)';
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 22px ' + FONT;
  ctx.fillText('6', 1, 74);
  // Gear.
  if (flight.gearDown) {
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 5;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(s * 26, 88);
      ctx.lineTo(s * 34, 118);
      ctx.stroke();
      ctx.fillStyle = '#111827';
      ctx.beginPath();
      ctx.ellipse(s * 36, 124, 10, 13, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function gaugeFace(ctx, x, y, r, label, valueText, fraction, color) {
  ctx.fillStyle = '#0b1c2c';
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.stroke();
  for (let i = 0; i <= 10; i++) {
    const angle = Math.PI * 0.75 + (i / 10) * Math.PI * 1.5;
    ctx.strokeStyle = i % 5 === 0 ? '#f8fafc' : 'rgba(248,250,252,0.45)';
    ctx.lineWidth = i % 5 === 0 ? 3 : 1.5;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(angle) * (r - 9), y + Math.sin(angle) * (r - 9));
    ctx.lineTo(x + Math.cos(angle) * (r - 3), y + Math.sin(angle) * (r - 3));
    ctx.stroke();
  }
  const needle = Math.PI * 0.75 + clamp(fraction, 0, 1) * Math.PI * 1.5;
  ctx.strokeStyle = '#ffd166';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + Math.cos(needle) * (r - 13), y + Math.sin(needle) * (r - 13));
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(x, y, 4.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 ' + Math.round(r * 0.34) + 'px ' + FONT;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(valueText, x, y + r * 0.48);
  ctx.font = '700 ' + Math.round(r * 0.26) + 'px ' + FONT;
  ctx.fillStyle = color;
  ctx.fillText(label, x, y - r * 0.52);
}

// Bottom instrument panel, lit gauges in both views (bigger in cockpit).
function drawInstrumentPanel(ctx, w, h, flight, cockpit) {
  const panelH = cockpit ? 178 : 104;
  const y = h - panelH;
  const wind = windEffectKt(flight);
  const band = WIND_BANDS[wind.bandIndex];
  ctx.fillStyle = 'rgba(8,22,38,0.94)';
  ctx.fillRect(0, y, w, panelH);
  ctx.fillStyle = band.color;
  ctx.fillRect(0, y, w, 5);
  const r = cockpit ? 62 : 40;
  const cy = y + panelH / 2 + (cockpit ? 6 : 2);
  const startX = w / 2 - r * 5.6;
  const step = r * 2.24;
  gaugeFace(ctx, startX, cy, r, 'ALT FT', String(Math.round(flight.altitudeFt)),
    flight.altitudeFt / 10500, '#7dd3fc');
  gaugeFace(ctx, startX + step, cy, r, 'SPD KT', String(Math.round(flight.speedKt)),
    flight.speedKt / 240, flight.stallWarning ? '#f87171' : '#4ade80');
  gaugeFace(ctx, startX + step * 2, cy, r, 'HDG', String(Math.round(flight.headingDeg)).padStart(3, '0') + '°',
    flight.headingDeg / 360, '#facc15');
  gaugeFace(ctx, startX + step * 3, cy, r, 'VSI', (flight.verticalFpm >= 0 ? '+' : '') + Math.round(flight.verticalFpm / 100) + '00',
    0.5 + flight.verticalFpm / 16000, '#c4b5fd');
  gaugeFace(ctx, startX + step * 4, cy, r, 'FUEL', flight.fuelGallons.toFixed(0) + ' GAL',
    flight.fuelGallons / flight.route.fuelGallons, flight.fuelGallons < 12 ? '#f87171' : '#fb923c');
  gaugeFace(ctx, startX + step * 5, cy, r, 'BAND ' + (wind.bandIndex + 1),
    (wind.bandWindKt >= 0 ? '+' : '') + wind.bandWindKt + ' KT',
    (wind.bandWindKt + 38) / 76, band.color);
  // Throttle lever readout at the left of the panel.
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 15px ' + FONT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('THR', 22, y + 26);
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  roundedRect(ctx, 22, y + 40, 26, panelH - 58, 6);
  ctx.fill();
  ctx.fillStyle = '#4ade80';
  const thrH = (panelH - 58) * flight.throttle;
  roundedRect(ctx, 22, y + panelH - 18 - thrH, 26, thrH, 6);
  ctx.fill();
  // Gear and cargo at the right.
  ctx.textAlign = 'right';
  ctx.fillStyle = flight.gearDown ? '#4ade80' : '#f8fafc';
  ctx.font = '800 17px ' + FONT;
  ctx.fillText(flight.gearDown ? 'GEAR DOWN' : 'GEAR UP', w - 22, y + 28);
  ctx.fillStyle = flight.cargoCondition < 35 ? '#f87171' : '#f8fafc';
  ctx.fillText(flight.route.cargo.toUpperCase() + ' ' + Math.round(flight.cargoCondition) + '%', w - 22, y + 56);
  if (cockpit) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 15px ' + FONT;
    ctx.textAlign = 'left';
    ctx.fillText('C chase · G gear', 66, y + 30);
    ctx.fillText('Space brake', 66, y + 56);
    ctx.textAlign = 'right';
  }
}

// Big readable top HUD: title chip, route chip, ALT/SPD/HDG/FUEL/WIND.
function drawTopHud(ctx, w, flight) {
  const wind = windEffectKt(flight);
  const band = WIND_BANDS[wind.bandIndex];
  ctx.fillStyle = 'rgba(7,20,34,0.88)';
  ctx.fillRect(0, 0, w, 74);
  ctx.fillStyle = band.color;
  ctx.fillRect(0, 74, w, 4);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 25px ' + FONT;
  ctx.fillText(GAME_TITLE, 18, 27);
  ctx.font = '700 17px ' + FONT;
  ctx.fillStyle = '#bae6fd';
  ctx.fillText(flight.route.origin.code + ' → ' + flight.route.dest.code + ' · '
    + flight.route.cargo + ' · ' + distanceToDestKm(flight).toFixed(0) + ' km to run · rings '
    + flight.ringsHit.filter(Boolean).length + '/3', 18, 56);
  const cells = [
    ['ALT', Math.round(flight.altitudeFt) + ' FT', '#7dd3fc'],
    ['SPD', Math.round(flight.speedKt) + ' KT', flight.stallWarning ? '#f87171' : '#4ade80'],
    ['HDG', String(Math.round(flight.headingDeg)).padStart(3, '0') + '°', '#facc15'],
    ['FUEL', flight.fuelGallons.toFixed(0) + ' GAL', flight.fuelGallons < 12 ? '#f87171' : '#fb923c'],
    ['WIND', (wind.bandWindKt >= 0 ? 'TAIL +' : 'HEAD ') + wind.bandWindKt + ' KT', band.color],
  ];
  let x = w - 18;
  ctx.textAlign = 'right';
  for (let i = cells.length - 1; i >= 0; i--) {
    const [label, value, color] = cells[i];
    ctx.font = '900 27px ' + FONT;
    const valueW = ctx.measureText(value).width;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(value, x, 28);
    ctx.font = '800 14px ' + FONT;
    ctx.fillStyle = color;
    ctx.fillText(label + (label === 'WIND' ? ' · BAND ' + (wind.bandIndex + 1) + ' ' + band.name : ''), x, 58);
    x -= Math.max(valueW, 92) + 30;
  }
  if (flight.messageTimer > 0 && flight.message) {
    ctx.font = '800 20px ' + FONT;
    const textW = ctx.measureText(flight.message).width + 34;
    ctx.fillStyle = flight.shearWarning || flight.stallWarning
      ? 'rgba(127,29,29,0.92)' : 'rgba(7,20,34,0.85)';
    roundedRect(ctx, w / 2 - textW / 2, 88, textW, 38, 10);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(flight.message, w / 2, 108);
  }
  if (flight.stallWarning && !flight.finished) {
    chip(ctx, w / 2 - 92, 134, 'STALL — NOSE DOWN', '#991b1b', '#ffffff', 20);
  }
}

// Destination beacon and guidance arrow so the target always reads.
function drawDestinationMarker(ctx, w, flight, project) {
  const dest = flight.route.dest;
  const base = project(dest.xKm, dest.yKm, 0);
  const top = project(dest.xKm, dest.yKm, 3400);
  if (base && top && base.forwardKm < 90) {
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 5;
    ctx.setLineDash([12, 10]);
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(top.x, top.y);
    ctx.stroke();
    ctx.restore();
    chip(ctx, top.x - 86, top.y - 46,
      dest.code + ' ' + distanceToDestKm(flight).toFixed(0) + ' KM',
      'rgba(60,38,0,0.88)', '#ffd166', 19);
  }
  // Heading bug: arrow at top centre pointing the turn to destination.
  const turn = angleDiffDeg(bearingToDestDeg(flight), flight.headingDeg);
  ctx.save();
  ctx.translate(w / 2, 202);
  ctx.rotate(clamp(turn, -70, 70) * Math.PI / 180);
  ctx.fillStyle = Math.abs(turn) < 6 ? '#4ade80' : '#ffd166';
  ctx.beginPath();
  ctx.moveTo(0, -20);
  ctx.lineTo(13, 12);
  ctx.lineTo(-13, 12);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawCockpitFrame(ctx, w, h, flight, timeSec) {
  // Windshield pillars and glareshield.
  ctx.fillStyle = '#14273c';
  ctx.beginPath();
  ctx.moveTo(0, 0); ctx.lineTo(w * 0.045, 0); ctx.lineTo(w * 0.125, h * 0.72); ctx.lineTo(0, h * 0.78);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(w, 0); ctx.lineTo(w * 0.955, 0); ctx.lineTo(w * 0.875, h * 0.72); ctx.lineTo(w, h * 0.78);
  ctx.closePath(); ctx.fill();
  ctx.fillRect(0, 0, w, 30);
  // Nose and prop blur low centre, above the instrument panel.
  const noseY = h * 0.685;
  ctx.fillStyle = '#e85d3d';
  ctx.beginPath();
  ctx.moveTo(w / 2 - 120, h);
  ctx.quadraticCurveTo(w / 2 - 52, noseY, w / 2, noseY - 8);
  ctx.quadraticCurveTo(w / 2 + 52, noseY, w / 2 + 120, h);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#f7f3ea';
  ctx.beginPath();
  ctx.moveTo(w / 2 - 46, h);
  ctx.quadraticCurveTo(w / 2 - 20, noseY + 14, w / 2, noseY + 8);
  ctx.quadraticCurveTo(w / 2 + 20, noseY + 14, w / 2 + 46, h);
  ctx.closePath();
  ctx.fill();
  ctx.save();
  ctx.globalAlpha = 0.26 + flight.throttle * 0.2;
  ctx.fillStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.ellipse(w / 2, noseY - 6, 150, 26, Math.sin(timeSec * 40) * 0.04, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  // Artificial horizon ladder.
  const cx = w / 2;
  const cy = h * 0.44;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-flight.bankDeg * Math.PI / 180 * 0.7);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 3;
  for (const [offset, half] of [[-56, 58], [-28, 84], [28, 84], [56, 58]]) {
    const y = offset - flight.pitch * 44;
    ctx.beginPath();
    ctx.moveTo(-half - 26, y);
    ctx.lineTo(-26, y);
    ctx.moveTo(26, y);
    ctx.lineTo(half + 26, y);
    ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = '#ffd166';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 64, cy);
  ctx.lineTo(cx - 18, cy);
  ctx.lineTo(cx, cy + 12);
  ctx.lineTo(cx + 18, cy);
  ctx.lineTo(cx + 64, cy);
  ctx.stroke();
}

export function drawFlightScene(ctx, w, h, flight, view, themeName, timeSec) {
  const theme = THEMES[themeName] || THEMES.day;
  const project = makeProjector(flight, w, h);
  drawSkyAndSea(ctx, w, h, flight, theme, timeSec);
  // Islands far to near.
  const islands = AIRFIELDS
    .map((field) => ({ field, p: project(field.xKm, field.yKm, 0) }))
    .filter((entry) => entry.p)
    .sort((a, b) => b.p.forwardKm - a.p.forwardKm);
  for (const { field } of islands) {
    drawIsland(ctx, field, project, theme, field.index === flight.route.dest.index, timeSec);
  }
  drawDestinationMarker(ctx, w, flight, project);
  drawRings(ctx, flight, project, timeSec);
  drawClouds(ctx, flight, project, theme);
  if (view === 'cockpit') {
    drawCockpitFrame(ctx, w, h, flight, timeSec);
  } else {
    drawChasePlane(ctx, w, h, flight, timeSec);
  }
  // Ribbons last among world elements so their labels stay readable in
  // both views; they sit above the plane and clear of the panel.
  drawWindRibbons(ctx, w, h, flight, timeSec);
  drawAltimeterTape(ctx, w, h, flight);
  drawInstrumentPanel(ctx, w, h, flight, view === 'cockpit');
  drawTopHud(ctx, w, flight);
}

// ---- Route map screen -------------------------------------------------
export const MAP_RECT = { x: 36, y: 118, w: 806, h: 492 };
export function airfieldMapPos(field) {
  return {
    x: MAP_RECT.x + (field.xKm / 152) * MAP_RECT.w,
    y: MAP_RECT.y + MAP_RECT.h - (field.yKm / 98) * MAP_RECT.h,
  };
}
export const START_BUTTON = { x: 884, y: 628, w: 360, h: 58 };

export function drawRouteMap(ctx, w, h, selection, timeSec) {
  const { origin, dest, route } = selection;
  const sea = ctx.createLinearGradient(0, 0, 0, h);
  sea.addColorStop(0, '#0d4d73');
  sea.addColorStop(1, '#082f4d');
  ctx.fillStyle = sea;
  ctx.fillRect(0, 0, w, h);
  // Chart grid.
  ctx.strokeStyle = 'rgba(125,211,252,0.16)';
  ctx.lineWidth = 1;
  for (let gx = 0; gx <= 8; gx++) {
    const x = MAP_RECT.x + (gx / 8) * MAP_RECT.w;
    ctx.beginPath(); ctx.moveTo(x, MAP_RECT.y); ctx.lineTo(x, MAP_RECT.y + MAP_RECT.h); ctx.stroke();
  }
  for (let gy = 0; gy <= 5; gy++) {
    const y = MAP_RECT.y + (gy / 5) * MAP_RECT.h;
    ctx.beginPath(); ctx.moveTo(MAP_RECT.x, y); ctx.lineTo(MAP_RECT.x + MAP_RECT.w, y); ctx.stroke();
  }
  // Title block with the proved counts.
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 34px ' + FONT;
  ctx.fillText(GAME_TITLE, 36, 42);
  ctx.font = '700 19px ' + FONT;
  ctx.fillStyle = '#bae6fd';
  ctx.fillText(AIRFIELD_COUNT + ' island airfields · every directed pair is a flyable route: '
    + AIRFIELD_COUNT + ' x ' + (AIRFIELD_COUNT - 1) + ' = ' + ROUTE_COUNT
    + ' routes · ' + WIND_BAND_COUNT + ' wind layers on each', 36, 78);
  // All 23 routes out of the origin, faint: the network is real.
  const originPos = airfieldMapPos(origin);
  for (const field of AIRFIELDS) {
    if (field.index === origin.index) continue;
    const p = airfieldMapPos(field);
    ctx.strokeStyle = field.index === dest.index
      ? 'rgba(255,209,102,0.95)' : 'rgba(125,211,252,0.20)';
    ctx.lineWidth = field.index === dest.index ? 4 : 1.4;
    ctx.setLineDash(field.index === dest.index ? [14, 9] : []);
    ctx.lineDashOffset = -timeSec * 42;
    ctx.beginPath();
    ctx.moveTo(originPos.x, originPos.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  // Islands with code labels.
  for (const field of AIRFIELDS) {
    const p = airfieldMapPos(field);
    const isOrigin = field.index === origin.index;
    const isDest = field.index === dest.index;
    const tilt = Math.sin(field.index * 1.7) * 0.38;
    ctx.fillStyle = '#eed9a4';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, 22, 14, tilt, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2f9e57';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, 17, 10.5, tilt, 0, Math.PI * 2);
    ctx.fill();
    if (field.terrain === 'volcano') {
      ctx.fillStyle = '#e8e3da';
      ctx.beginPath();
      ctx.moveTo(p.x - 6, p.y + 3);
      ctx.lineTo(p.x, p.y - 9);
      ctx.lineTo(p.x + 6, p.y + 3);
      ctx.closePath();
      ctx.fill();
    }
    if (isOrigin || isDest) {
      ctx.strokeStyle = isOrigin ? '#4ade80' : '#ffd166';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, 27, 19, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = isOrigin ? '#4ade80' : isDest ? '#ffd166' : '#ffffff';
    ctx.font = '900 16px ' + FONT;
    ctx.textAlign = 'center';
    ctx.fillText(field.code, p.x, p.y - 24);
  }
  ctx.textAlign = 'left';
  ctx.font = '800 17px ' + FONT;
  ctx.fillStyle = '#e0f2fe';
  ctx.fillText('Click a destination · ←/→ choose destination · Shift+←/→ change origin · Enter fly', 36, h - 34);
  // Route card.
  const cardX = 884;
  const cardY = 118;
  const cardW = 360;
  ctx.fillStyle = 'rgba(7,24,42,0.94)';
  roundedRect(ctx, cardX, cardY, cardW, 492, 16);
  ctx.fill();
  ctx.strokeStyle = 'rgba(125,211,252,0.5)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 30px ' + FONT;
  ctx.fillText(origin.code + ' → ' + dest.code, cardX + 24, cardY + 38);
  ctx.font = '700 18px ' + FONT;
  ctx.fillStyle = '#bae6fd';
  ctx.fillText(origin.name + ' to ' + dest.name, cardX + 24, cardY + 70);
  const rows = [
    ['Cargo', route.cargo],
    ['Distance', route.distanceKm.toFixed(0) + ' km · bearing ' + Math.round(route.bearingDeg) + '°'],
    ['Fuel aboard', route.fuelGallons.toFixed(0) + ' gal'],
    ['Cargo deadline', route.deadlineSec + ' s'],
    ['Rings', '3 · 2400/3300/4200 ft'],
  ];
  rows.forEach(([label, value], i) => {
    const y = cardY + 108 + i * 34;
    ctx.font = '700 16px ' + FONT;
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText(label.toUpperCase(), cardX + 24, y);
    ctx.font = '800 19px ' + FONT;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'right';
    ctx.fillText(value, cardX + cardW - 24, y);
    ctx.textAlign = 'left';
  });
  // Wind profile bars for this route, best band flagged.
  const profileY = cardY + 292;
  ctx.font = '900 18px ' + FONT;
  ctx.fillStyle = '#ffffff';
  ctx.fillText('WIND BY LAYER ON THIS ROUTE', cardX + 24, profileY);
  WIND_BANDS.forEach((band, i) => {
    const windKt = route.windKt[WIND_BAND_COUNT - 1 - i];
    const bandObj = WIND_BANDS[WIND_BAND_COUNT - 1 - i];
    const y = profileY + 24 + i * 27;
    ctx.fillStyle = bandObj.color;
    roundedRect(ctx, cardX + 24, y - 10, 66, 20, 5);
    ctx.fill();
    ctx.fillStyle = '#0b1c2c';
    ctx.font = '900 ' + (bandObj.name.length > 5 ? 11 : 13) + 'px ' + FONT;
    ctx.textAlign = 'center';
    ctx.fillText(bandObj.name, cardX + 57, y + 1);
    ctx.textAlign = 'left';
    const barX = cardX + 178;
    const barW = (Math.abs(windKt) / 38) * 72;
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(cardX + 102, y - 1.5, 152, 3);
    ctx.fillStyle = windKt >= 0 ? '#4ade80' : '#f87171';
    if (windKt >= 0) ctx.fillRect(barX, y - 8, barW, 16);
    else ctx.fillRect(barX - barW, y - 8, barW, 16);
    ctx.font = '800 15px ' + FONT;
    ctx.fillStyle = bandObj.index === route.bestBandIndex ? '#4ade80' : '#ffffff';
    ctx.fillText((windKt >= 0 ? 'TAIL +' : 'HEAD ') + windKt
      + (bandObj.index === route.bestBandIndex ? ' BEST' : ''), cardX + 258, y + 1);
  });
  // Start button.
  ctx.fillStyle = '#e85d3d';
  roundedRect(ctx, START_BUTTON.x, START_BUTTON.y, START_BUTTON.w, START_BUTTON.h, 14);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 24px ' + FONT;
  ctx.textAlign = 'center';
  ctx.fillText('FLY ' + route.id + '  (Enter)', START_BUTTON.x + START_BUTTON.w / 2, START_BUTTON.y + START_BUTTON.h / 2 + 1);
  ctx.textAlign = 'left';
}

export function drawDebrief(ctx, w, h, flight) {
  ctx.fillStyle = 'rgba(5,16,30,0.72)';
  ctx.fillRect(0, 0, w, h);
  const panelW = 620;
  const panelH = 470;
  const x = (w - panelW) / 2;
  const y = (h - panelH) / 2;
  ctx.fillStyle = 'rgba(8,26,44,0.97)';
  roundedRect(ctx, x, y, panelW, panelH, 20);
  ctx.fill();
  ctx.strokeStyle = flight.outcome === 'landed' ? '#4ade80' : '#f87171';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 36px ' + FONT;
  ctx.fillText(flight.outcome === 'landed' ? 'DELIVERY COMPLETE' : 'FLIGHT OVER', w / 2, y + 52);
  ctx.font = '700 20px ' + FONT;
  ctx.fillStyle = '#bae6fd';
  ctx.fillText(flight.message, w / 2, y + 92);
  const rows = [
    ['Route', flight.route.id + ' · ' + flight.route.distanceKm.toFixed(0) + ' km'],
    ['Time', flight.elapsedSec.toFixed(0) + ' s of ' + flight.route.deadlineSec + ' s deadline'],
    ['Fuel left', flight.fuelGallons.toFixed(1) + ' gal (used ' + flight.fuelUsedGallons.toFixed(1) + ')'],
    ['Best-band time', flight.bestBandSeconds.toFixed(0) + ' s · headwind ' + flight.headwindSeconds.toFixed(0) + ' s'],
    ['Rings', flight.ringsHit.filter(Boolean).length + ' / 3'],
    ['Cargo condition', Math.round(flight.cargoCondition) + '% · damage ' + Math.round(flight.damage) + '%'],
    ['Landing grade', flight.landingGrade ? flight.landingGrade.label : '—'],
  ];
  rows.forEach(([label, value], i) => {
    const rowY = y + 140 + i * 38;
    ctx.textAlign = 'left';
    ctx.font = '700 17px ' + FONT;
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText(label.toUpperCase(), x + 44, rowY);
    ctx.textAlign = 'right';
    ctx.font = '800 20px ' + FONT;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(value, x + panelW - 44, rowY);
  });
  ctx.textAlign = 'center';
  ctx.font = '900 40px ' + FONT;
  ctx.fillStyle = '#ffd166';
  ctx.fillText('SCORE ' + flight.score, w / 2, y + panelH - 66);
  ctx.font = '700 18px ' + FONT;
  ctx.fillStyle = '#e0f2fe';
  ctx.fillText('Enter: fly this route again · M: route map (' + ROUTE_COUNT + ' routes)', w / 2, y + panelH - 28);
}

export function drawHelpOverlay(ctx, w, h) {
  ctx.fillStyle = 'rgba(5,16,30,0.78)';
  ctx.fillRect(0, 0, w, h);
  const lines = [
    ['WIND-LAYER FERRY — HOW TO FLY', 30, '#ffffff'],
    ['Pick any of the ' + ROUTE_COUNT + ' routes on the map, then fly it.', 20, '#bae6fd'],
    ['The sky is stacked in ' + WIND_BAND_COUNT + ' wind layers. Each layer pushes', 20, '#e0f2fe'],
    ['you toward the destination (TAIL) or fights you (HEAD),', 20, '#e0f2fe'],
    ['and the profile changes on every route. Climb or descend', 20, '#e0f2fe'],
    ['into the BEST layer to save fuel and beat the cargo clock.', 20, '#e0f2fe'],
    ['Crossing a sharp layer boundary shakes fragile cargo.', 20, '#e0f2fe'],
    ['', 14, '#ffffff'],
    ['W/S or ↑/↓ pitch · A/D or ←/→ bank · mouse steers too', 20, '#ffffff'],
    ['Shift/Ctrl or wheel throttle · Q/E rudder · Space brake', 20, '#ffffff'],
    ['G gear · C cockpit/chase · P pause · M map · R restart', 20, '#ffffff'],
    ['Land on the lit runway at the destination to deliver.', 20, '#ffd166'],
    ['H closes this help', 18, '#94a3b8'],
  ];
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let y = h / 2 - lines.length * 21;
  for (const [text, size, color] of lines) {
    ctx.font = (size >= 30 ? '900 ' : '700 ') + size + 'px ' + FONT;
    ctx.fillStyle = color;
    ctx.fillText(text, w / 2, y);
    y += size + 16;
  }
}
