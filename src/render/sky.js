// The background: a sky that changes as the player climbs. Ground ridges and
// a low sun at the start, cloud layers on the way up, stars near the top.
// Everything is drawn by code from a seed; there are no image files.

import { clamp, TAU } from '../util.js';
import { mulberry32, randRange } from '../rng.js';
import { RANKS, MAX_CEILING } from '../scoring.js';
import { COLOR, font, mixHex } from './theme.js';

// [altitude in metres, colour at the top of the screen, in the middle, at the bottom]
const SKY_STOPS = [
  [0, '#22386f', '#96709c', '#f4a66a'],
  [1800, '#2a5cb0', '#6a96d6', '#a8cdf0'],
  [4500, '#1b4aa6', '#4578c8', '#6fa6e6'],
  [7000, '#102c7c', '#2850a6', '#3f74cc'],
  [8800, '#0a1a56', '#18317a', '#27489c'],
  [10000, '#050a22', '#0c1746', '#14256a'],
];

export const METRES_PER_SCREEN = 2400;

export function skyColors(altitude) {
  const a = clamp(altitude, 0, MAX_CEILING);
  for (let i = 1; i < SKY_STOPS.length; i++) {
    if (a <= SKY_STOPS[i][0]) {
      const [a0, t0, m0, b0] = SKY_STOPS[i - 1];
      const [a1, t1, m1, b1] = SKY_STOPS[i];
      const k = (a - a0) / (a1 - a0);
      return { top: mixHex(t0, t1, k), mid: mixHex(m0, m1, k), bottom: mixHex(b0, b1, k) };
    }
  }
  const last = SKY_STOPS[SKY_STOPS.length - 1];
  return { top: last[1], mid: last[2], bottom: last[3] };
}

export function createSky(seed = 9) {
  const rng = mulberry32(seed);
  const clouds = [];
  for (let i = 0; i < 64; i++) {
    const depth = randRange(rng, 0.35, 1);
    const blobs = [];
    const n = 4 + Math.floor(rng() * 4);
    for (let b = 0; b < n; b++) {
      blobs.push({ dx: randRange(rng, -0.36, 0.36), dy: randRange(rng, -0.08, 0.08), r: randRange(rng, 0.14, 0.3) });
    }
    clouds.push({
      alt: randRange(rng, 500, 9400),
      x: rng(),
      size: randRange(rng, 0.16, 0.42) * depth,
      depth,
      drift: randRange(rng, 0.004, 0.014) * (rng() < 0.5 ? -1 : 1),
      alpha: randRange(rng, 0.2, 0.5) * depth,
      blobs,
      sprite: null,
      spriteSize: 0,
    });
  }
  clouds.sort((a, b) => a.depth - b.depth);
  const stars = Array.from({ length: 140 }, () => ({ x: rng(), y: rng(), r: randRange(rng, 0.5, 1.6), tw: rng() * TAU }));
  const ridge = (count, rough) => {
    const pts = [];
    let y = 0.5;
    for (let i = 0; i <= count; i++) {
      y = clamp(y + randRange(rng, -rough, rough), 0.08, 1);
      pts.push(y);
    }
    return pts;
  };
  return { clouds, stars, ridges: [ridge(26, 0.2), ridge(18, 0.26)] };
}

function cloudSprite(cloud, px) {
  const size = Math.max(32, Math.round(px / 32) * 32);
  if (cloud.sprite && cloud.spriteSize === size) return cloud.sprite;
  // A square sprite with room on every side, so no soft edge is ever cut off.
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  for (const b of cloud.blobs) {
    const x = size * (0.5 + b.dx * 0.62);
    const y = size * (0.5 + b.dy);
    const r = size * b.r * 0.68;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    grad.addColorStop(0.55, 'rgba(255, 255, 255, 0.5)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fill();
  }
  cloud.sprite = c;
  cloud.spriteSize = size;
  return c;
}

/**
 * Draws the whole background.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w canvas width in CSS pixels
 * @param {number} h canvas height in CSS pixels
 * @param {number} altitude metres
 * @param {number} time seconds, for slow drift
 * @param {object} sky from createSky()
 * @param {{ladder?: boolean, rankNames?: boolean}} opt
 */
export function drawSky(ctx, w, h, altitude, time, sky, opt = {}) {
  const { top, mid, bottom } = skyColors(altitude);
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, top);
  grad.addColorStop(0.55, mid);
  grad.addColorStop(1, bottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const ppm = h / METRES_PER_SCREEN; // pixels per metre
  const horizon = h * 0.86 + altitude * ppm * 0.5;

  // Stars fade in near the top of the climb.
  const starAlpha = clamp((altitude - 6200) / 3000);
  if (starAlpha > 0.01) {
    ctx.fillStyle = COLOR.paper;
    for (const s of sky.stars) {
      ctx.globalAlpha = starAlpha * (0.45 + 0.55 * Math.sin(time * 1.3 + s.tw) ** 2);
      ctx.beginPath();
      ctx.arc(s.x * w, s.y * h * 0.9, s.r, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Low sun glow near the ground.
  if (horizon < h * 1.6) {
    const sx = w * 0.72;
    const r = Math.max(w, h) * 0.55;
    const sun = ctx.createRadialGradient(sx, horizon, 0, sx, horizon, r);
    sun.addColorStop(0, 'rgba(255, 214, 150, 0.85)');
    sun.addColorStop(0.25, 'rgba(255, 170, 110, 0.35)');
    sun.addColorStop(1, 'rgba(255, 170, 110, 0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, w, h);
  }

  // Clouds, far ones first.
  for (const c of sky.clouds) {
    const px = c.size * Math.max(w, h * 0.9);
    const y = h * 0.5 - (c.alt - altitude) * ppm * c.depth;
    if (y < -px / 2 || y > h + px / 2) continue;
    const span = w + px * 2;
    const x = ((((c.x + time * c.drift) % 1) + 1) % 1) * span - px;
    const sprite = cloudSprite(c, px);
    ctx.globalAlpha = c.alpha;
    ctx.drawImage(sprite, x - px / 2, y - px / 2, px, px);
  }
  ctx.globalAlpha = 1;

  // Ground ridges fall away as the player climbs.
  if (horizon < h * 1.5) {
    const layers = [
      { pts: sky.ridges[0], color: 'rgba(31, 38, 92, 0.72)', height: 0.2, depth: 0.5 },
      { pts: sky.ridges[1], color: 'rgba(12, 16, 48, 0.94)', height: 0.26, depth: 0.85 },
    ];
    for (const layer of layers) {
      const base = h * 1.02 + altitude * ppm * layer.depth;
      if (base - h * layer.height > h) continue;
      ctx.fillStyle = layer.color;
      ctx.beginPath();
      ctx.moveTo(0, h + 2);
      layer.pts.forEach((p, i) => {
        ctx.lineTo((i / (layer.pts.length - 1)) * w, base - p * h * layer.height);
      });
      ctx.lineTo(w, h + 2);
      ctx.closePath();
      ctx.fill();
    }
  }

  if (opt.ladder) drawLadder(ctx, w, h, altitude, ppm, opt.rankNames !== false);
}

// Altimeter tape along the right edge, with a faint line at each rank.
function drawLadder(ctx, w, h, altitude, ppm, rankNames) {
  const mid = h * 0.5;
  const size = clamp(Math.min(w, h) * 0.02, 10, 18);
  ctx.save();
  ctx.font = font(size, 600);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const from = Math.floor((altitude - METRES_PER_SCREEN / 2) / 500) * 500;
  for (let m = Math.max(0, from); m <= Math.min(MAX_CEILING, altitude + METRES_PER_SCREEN / 2); m += 500) {
    const y = mid - (m - altitude) * ppm;
    ctx.strokeStyle = COLOR.faint;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w - size * 1.2, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    if (m % 1000 === 0 && m > 0) {
      ctx.fillStyle = COLOR.dim;
      ctx.fillText(`${m / 1000}k`, w - size * 1.5, y);
    }
  }
  ctx.textAlign = 'left';
  ctx.setLineDash([size * 0.5, size * 0.7]);
  for (const rank of RANKS) {
    if (rank.min === 0) continue;
    const y = mid - (rank.min - altitude) * ppm;
    if (y < -20 || y > h + 20) continue;
    ctx.strokeStyle = 'rgba(245, 247, 255, 0.2)';
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    if (rankNames && y > h * 0.14) { // keep clear of the HUD
      ctx.fillStyle = 'rgba(245, 247, 255, 0.42)';
      ctx.fillText(rank.name.toUpperCase(), size, y - size * 0.9);
    }
  }
  ctx.restore();
}
