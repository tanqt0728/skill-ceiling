// The background: a sky that changes as the player climbs. The clouds follow
// the rank names: flat stratus low down, tall cumulus, rows of altocumulus,
// thin cirrus, the streaks of the jet stream, then stars and the curve of the
// planet. Everything is drawn by code from a seed; there are no image files.
// Shapes are painted once into small pictures and reused.

import { clamp, lerp, TAU } from '../util.js';
import { mulberry32, randRange } from '../rng.js';
import { RANKS, MAX_CEILING } from '../scoring.js';
import { COLOR, circle, drawText, glow, mixHex, rrect, sprite, withAlpha } from './theme.js';

// [altitude in meters, color at the top of the screen, in the middle, at the bottom]
const SKY_STOPS = [
  [0, '#1b2d6e', '#8a5c97', '#ffab6e'],
  [1400, '#24479c', '#7f83c2', '#f3bfa4'],
  [2600, '#1f58b4', '#4f8ed8', '#a9d2f2'],
  [4500, '#174aa8', '#3a77cc', '#7ab4ec'],
  [7000, '#0e2a78', '#234ea6', '#4a84d6'],
  [8800, '#081650', '#142f7a', '#2f5cb0'],
  [10000, '#040820', '#0a1442', '#1c3788'],
];

export const METERS_PER_SCREEN = 2400;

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

// ---------- the world, from a seed ----------

// kind, lowest and highest altitude, how many, size range (share of the screen)
const CLOUD_BANDS = [
  ['dusk', 420, 1500, 8, 0.26, 0.44],
  ['stratus', 1400, 2700, 8, 0.26, 0.46],
  ['cumulus', 2500, 5000, 15, 0.17, 0.36],
  ['alto', 4950, 6600, 8, 0.2, 0.52],
  ['cirrus', 6400, 8200, 10, 0.28, 0.5],
  ['jet', 7900, 9300, 11, 0.4, 0.8],
];
const VARIANTS = 4;

export function createSky(seed = 9) {
  const rng = mulberry32(seed);
  const clouds = [];
  for (const [kind, lo, hi, count, small, large] of CLOUD_BANDS) {
    for (let i = 0; i < count; i++) {
      const depth = randRange(rng, 0.4, 1);
      clouds.push({
        kind, depth,
        variant: i % VARIANTS,
        alt: lerp(lo, hi, (i + rng()) / count),
        x: (i * 0.618 + rng() * 0.2) % 1, // spread out, never in a clump
        size: lerp(small, large, rng()) * lerp(0.65, 1, depth),
        drift: randRange(rng, 0.0012, 0.0045) * (kind === 'jet' ? 5 : 1),
      });
    }
  }
  clouds.sort((a, b) => a.depth - b.depth);
  const stars = Array.from({ length: 150 }, (_, i) => ({ x: rng(), y: rng(), r: i < 9 ? 2.2 : randRange(rng, 0.7, 1.5), tw: rng() * TAU }));
  const streaks = Array.from({ length: 34 }, () => ({ x: rng(), y: rng(), len: randRange(rng, 0.06, 0.2), v: randRange(rng, 0.9, 1.8) }));
  const peaks = (count, lo, hi, slope) =>
    Array.from({ length: count }, (_, i) => ({ x: (i + randRange(rng, 0.1, 0.9)) / count, h: randRange(rng, lo, hi), l: slope * randRange(rng, 0.7, 1.3), r: slope * randRange(rng, 0.7, 1.3) }));
  const ridge = (count, lo, hi, slope, rough) => {
    const list = peaks(count, lo, hi, slope);
    const pts = [];
    for (let i = 0; i <= 150; i++) {
      const x = i / 150;
      let y = 0.1;
      for (const p of list) y = Math.max(y, p.h - (x < p.x ? (p.x - x) * p.l : (x - p.x) * p.r));
      pts.push(clamp(y + randRange(rng, -rough, rough), 0.04, 1));
    }
    return pts;
  };
  const ridges = [ridge(7, 0.55, 1, 3.4, 0.012), ridge(9, 0.4, 0.95, 3.2, 0.018), ridge(8, 0.25, 0.8, 2.1, 0.02), ridge(6, 0.2, 0.62, 0.9, 0.018)];
  const pines = Array.from({ length: 90 }, () => ({ x: rng(), s: randRange(rng, 0.4, 1) }));
  return { clouds, stars, streaks, ridges, pines, seed, shade: null };
}

// ---------- cloud pictures ----------

const CLOUD_W = 640;
const CLOUD_H = 320;
// lit top, body, shaded underside, and the air color a far cloud fades into
const PALETTE = {
  dusk: { lit: '#ffdcb6', body: '#e39c9f', shade: '#8a5f98', air: '#7d5c96' },
  stratus: { lit: '#fff0e0', body: '#cbc6e8', shade: '#8285c6', air: '#6a76bd' },
  cumulus: { lit: '#ffffff', body: '#cddff8', shade: '#769fdc', air: '#3f7bcb' },
  alto: { lit: '#f1f6ff', body: '#abc4f0', shade: '#5f86d0', air: '#2f60b8' },
};
// How far a cloud sinks into the air: near, far, and inside the calm area.
// Clouds stay solid in every step, so they never show what is behind them.
const HAZE = [0.06, 0.42, 0.72];

function hazed(kind, haze) {
  const p = PALETTE[kind];
  const k = HAZE[haze];
  const flat = haze === 2 ? 0.86 : k; // little light and shade in the calm area
  return { lit: mixHex(p.lit, p.air, k), body: mixHex(p.body, p.air, lerp(k, flat, 0.5)), shade: mixHex(p.shade, p.air, flat) };
}

const rgb = (text) => text.match(/\d+/g).map(Number);
const mix = (a, b, t) => { const x = rgb(a); const y = rgb(b); return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(', ')})`; };

// Long flat-bottomed banks with low, round humps, stacked on each other.
function paintStratus(g, rng, pal) {
  const base = CLOUD_H * 0.7;
  const rows = 3;
  for (let i = 0; i < rows; i++) {
    const k = i / (rows - 1);
    const y = base - (rows - 1 - i) * randRange(rng, 24, 34);
    const w = CLOUD_W * lerp(0.42, 0.9, k) * randRange(rng, 0.88, 1.06);
    const x = clamp(CLOUD_W * (0.5 + randRange(rng, -0.17, 0.17) * (1.25 - k)) - w / 2, 6, CLOUD_W - 6 - w);
    const h = randRange(rng, 44, 58) * lerp(0.95, 1.1, k);
    const n1 = w / randRange(rng, 80, 105);
    const n2 = w / randRange(rng, 36, 48);
    const f1 = rng() * Math.PI;
    const f2 = rng() * Math.PI;
    const lean = randRange(rng, 0.38, 0.62);
    const grad = g.createLinearGradient(0, y - h, 0, y);
    grad.addColorStop(0, pal.lit);
    grad.addColorStop(0.5, pal.body);
    grad.addColorStop(1, pal.shade);
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(x, y);
    for (let j = 0; j <= 120; j++) {
      const u = j / 120;
      const side = u < lean ? u / lean : (1 - u) / (1 - lean);
      const body = Math.sin((side * Math.PI) / 2) ** 0.75;
      const hump = 0.62 + 0.28 * Math.abs(Math.sin(u * n1 * Math.PI + f1)) ** 0.7 + 0.1 * Math.abs(Math.sin(u * n2 * Math.PI + f2)) ** 0.7;
      g.lineTo(x + u * w, y - h * body * hump);
    }
    g.lineTo(x + w, y);
    g.quadraticCurveTo(x + w * 0.5, y + 7, x, y);
    g.fill();
  }
}

// Billows with a lit top on a flat, shaded base.
function paintCumulus(g, rng, pal, x0, x1, base, tall) {
  const w = x1 - x0;
  const n = Math.max(4, Math.round(w / 52));
  const crown = randRange(rng, 0.35, 0.65);
  const puffs = [];
  for (let row = 2; row >= 0; row--) {
    const inRow = Math.max(2, Math.round(n * (1 - row * 0.28)));
    for (let i = 0; i < inRow; i++) {
      const k = inRow === 1 ? 0.5 : i / (inRow - 1);
      const u = lerp(0.1 + row * 0.13, 0.9 - row * 0.13, k) + randRange(rng, -0.03, 0.03);
      const dome = Math.exp(-(((u - crown) / 0.3) ** 2));
      const r = w * lerp(0.075, 0.125, dome) * randRange(rng, 0.85, 1.2);
      puffs.push({ x: x0 + u * w, y: Math.max(r + 6, base - r * 0.55 - row * tall * lerp(0.08, 0.34, dome)), r });
    }
  }
  const top = Math.min(...puffs.map((p) => p.y - p.r));
  g.save();
  g.beginPath();
  g.rect(0, 0, CLOUD_W, base);
  g.clip();
  // The body behind the billows, so there are no holes.
  g.fillStyle = pal.body;
  for (const p of puffs) { circle(g, p.x, p.y, p.r * 0.97); g.fill(); }
  g.fillRect(x0 + w * 0.14, base - w * 0.09, w * 0.72, w * 0.09);
  for (const p of puffs) {
    // Light from the upper right. Deeper billows sit in more shade.
    const low = clamp((p.y - top) / (base - top));
    const grad = g.createLinearGradient(p.x + p.r * 0.55, p.y - p.r * 0.85, p.x - p.r * 0.35, p.y + p.r * 0.95);
    grad.addColorStop(0, low < 0.55 ? pal.lit : mix(pal.lit, pal.body, 0.35));
    grad.addColorStop(0.42, mix(pal.lit, pal.body, lerp(0.35, 0.8, low)));
    grad.addColorStop(1, mix(pal.body, pal.shade, lerp(0.35, 0.95, low)));
    g.fillStyle = grad;
    circle(g, p.x, p.y, p.r);
    g.fill();
  }
  g.restore();
  // Shaded underside with a crisp upper edge, kept inside the silhouette.
  g.save();
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = pal.shade;
  g.globalAlpha = 0.75;
  g.beginPath();
  g.moveTo(x0, base + 4);
  g.lineTo(x0, base - w * 0.03);
  const waves = Math.max(3, Math.round(w / 70));
  for (let i = 0; i < waves; i++) {
    const a = x0 + (w * i) / waves;
    const b = x0 + (w * (i + 1)) / waves;
    g.quadraticCurveTo((a + b) / 2, base - w * randRange(rng, 0.055, 0.1), b, base - w * 0.03);
  }
  g.lineTo(x1, base + 4);
  g.closePath();
  g.fill();
  g.restore();
}

// Rows of small loaves.
function paintAlto(g, rng, pal) {
  const rows = 2 + Math.floor(rng() * 2);
  const slant = randRange(rng, -0.12, 0.12);
  for (let row = 0; row < rows; row++) {
    const k = rows > 1 ? row / (rows - 1) : 1;
    const count = 3 + Math.floor(rng() * 3) + row;
    const reach = randRange(rng, 0.45, 0.9);
    const from = randRange(rng, 0.06, 0.94 - reach);
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) / count;
      const w = (reach * CLOUD_W / count) * randRange(rng, 0.85, 1.6) * (0.55 + 0.6 * Math.sin(u * Math.PI)); // most of them touch their neighbors
      const x = clamp(CLOUD_W * (from + u * reach) + randRange(rng, -14, 14), w * 0.6, CLOUD_W - w * 0.6);
      const y = CLOUD_H * (lerp(0.36, 0.68, k) + (u - 0.5) * slant + randRange(rng, -0.018, 0.018));
      const h = w * 0.42;
      const grad = g.createLinearGradient(0, y - h, 0, y + 2);
      grad.addColorStop(0, pal.lit);
      grad.addColorStop(0.55, pal.body);
      grad.addColorStop(1, pal.shade);
      g.fillStyle = grad;
      const a = randRange(rng, 0.75, 1.2);
      const b = randRange(rng, 0.7, 1.25);
      const m = randRange(rng, -0.14, 0.1);
      g.beginPath();
      g.moveTo(x - w / 2, y);
      g.bezierCurveTo(x - w * 0.55, y - h * 0.7 * b, x - w * 0.25, y - h * 0.95 * b, x + w * (m - 0.08), y - h * 0.72 * b);
      g.bezierCurveTo(x + w * (m + 0.02), y - h * 1.2 * a, x + w * (m + 0.3), y - h * 1.15 * a, x + w * (m + 0.34), y - h * 0.66);
      g.bezierCurveTo(x + w * 0.48, y - h * 0.72, x + w * 0.56, y - h * 0.3, x + w / 2, y);
      g.closePath();
      g.fill();
    }
  }
  g.globalAlpha = 1;
}

// Combed ice: tufts of fine parallel threads that bend up at one end.
function paintCirrus(g, rng) {
  g.lineCap = 'round';
  for (let tuft = 0; tuft < 3; tuft++) {
    const x = CLOUD_W * (0.04 + tuft * 0.16 + randRange(rng, 0, 0.1));
    const y = CLOUD_H * (0.42 + tuft * 0.13 + randRange(rng, -0.05, 0.05));
    const len = CLOUD_W * randRange(rng, 0.46, 0.6);
    const rise = randRange(rng, 40, 78);
    for (let i = 0; i < 46; i++) {
      const u = i / 45;
      const spread = (u - 0.5) * 2;
      const a = (1 - spread * spread) * randRange(rng, 0.1, 0.42);
      const x0 = x + randRange(rng, 0, 90) + u * 30;
      const x1 = x + len * randRange(rng, 0.78, 1) + u * 26;
      const y0 = y + spread * 26;
      const grad = g.createLinearGradient(x0, 0, x1, 0);
      grad.addColorStop(0, 'rgba(230, 240, 255, 0)');
      grad.addColorStop(0.6, `rgba(240, 246, 255, ${a.toFixed(2)})`);
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      g.strokeStyle = grad;
      g.lineWidth = randRange(rng, 1.2, 5);
      g.beginPath();
      g.moveTo(x0, y0);
      g.bezierCurveTo(x0 + (x1 - x0) * 0.45, y0 - 2, x0 + (x1 - x0) * 0.8, y0 - rise * 0.3, x1, y0 - rise * (0.75 + 0.3 * u));
      g.stroke();
    }
  }
}

// Long bands of fast air.
function paintJet(g, rng) {
  for (let band = 0; band < 3; band++) {
    const y = CLOUD_H * (0.38 + band * 0.12);
    for (let i = 0; i < 16; i++) {
      const spread = (i / 15 - 0.5) * 2;
      const len = CLOUD_W * randRange(rng, 0.45, 0.95) * (1 - 0.35 * Math.abs(spread));
      const x = (CLOUD_W - len) * randRange(rng, 0.2, 0.8);
      const a = (1 - Math.abs(spread)) * randRange(rng, 0.15, 0.5);
      const grad = g.createLinearGradient(x, 0, x + len, 0);
      grad.addColorStop(0, 'rgba(205, 224, 255, 0)');
      grad.addColorStop(0.65, `rgba(222, 235, 255, ${a.toFixed(2)})`);
      grad.addColorStop(1, 'rgba(240, 246, 255, 0)');
      g.fillStyle = grad;
      g.fillRect(x, y + spread * 13, len, randRange(rng, 1, 3.4));
    }
  }
}

function cloudPicture(kind, variant, haze) {
  const step = kind === 'cirrus' || kind === 'jet' ? 0 : haze;
  return sprite(`cloud-${kind}-${variant}-${step}`, CLOUD_W, CLOUD_H, 1, (g) => {
    const rng = mulberry32(977 * (variant + 1) + kind.length * 131 + kind.charCodeAt(0));
    if (kind === 'cirrus') return paintCirrus(g, rng);
    if (kind === 'jet') return paintJet(g, rng);
    const pal = hazed(kind, step);
    if (kind === 'alto') return paintAlto(g, rng, pal);
    if (kind !== 'cumulus') return paintStratus(g, rng, pal);
    const base = CLOUD_H * 0.82;
    if (variant === 1) paintCumulus(g, rng, pal, CLOUD_W * 0.5, CLOUD_W * 0.94, base - 18, 130);
    return paintCumulus(g, rng, pal, CLOUD_W * (variant === 1 ? 0.05 : 0.08), CLOUD_W * (variant === 1 ? 0.68 : 0.92), base, variant === 2 ? 110 : 200);
  });
}

// A strip of cloud tops seen from above. It repeats from side to side.
const DECK = [
  { lit: '#dcebff', body: '#9ac1ef', deep: '#76a8e4' }, // seen from about 3,500 m
  { lit: '#8fb0ea', body: '#4a76c6', deep: '#3560b4' }, // seen from about 8,500 m
];
function deckPicture(row, tone) {
  const W = 1200;
  const H = 260;
  return sprite(`deck-${row}-${tone}`, W, H, 1, (g) => {
    const rng = mulberry32(4001 + row * 17);
    const pal = DECK[tone];
    const size = [17, 30, 48][row];
    for (let line = 0; line < 3; line++) {
      const r0 = size * lerp(0.75, 1.15, line / 2);
      const y0 = 62 + line * size * 0.8;
      const step = r0 * 1.05;
      const n = Math.round(W / step);
      const swell = rng() * TAU;
      const lit = mixHex(pal.lit, pal.body, line * 0.24);
      const low = mixHex(pal.body, pal.deep, line * 0.5);
      for (let i = 0; i < n; i++) {
        const r = r0 * randRange(rng, 0.72, 1.3);
        const x = i * step;
        const y = y0 + Math.sin((i / n) * TAU * 2 + swell) * size * 0.35 + randRange(rng, -0.12, 0.12) * size;
        for (const dx of [-W, 0, W]) {
          if (x + dx < -r * 2 || x + dx > W + r * 2) continue;
          const grad = g.createLinearGradient(x + dx + r * 0.3, y - r, x + dx - r * 0.2, y + r * 0.7);
          grad.addColorStop(0, lit);
          grad.addColorStop(1, low);
          g.fillStyle = grad;
          circle(g, x + dx, y, r);
          g.fill();
        }
      }
      g.fillStyle = low;
      g.fillRect(0, y0 + size * 0.75, W, H);
    }
    // The floor melts into the light at the bottom of the sky.
    const floor = g.createLinearGradient(0, 62 + size * 2.2, 0, H);
    floor.addColorStop(0, withAlpha(pal.deep, 0));
    floor.addColorStop(1, withAlpha(pal.deep, 1));
    g.fillStyle = floor;
    g.fillRect(0, 62 + size * 2.2, W, H);
  });
}

function limbPicture(w, h) {
  return sprite('limb', w, h, 1, (g) => {
    const R = w * 1.9;
    const cx = w * 0.5;
    const cy = R + h * 0.3;
    const air = g.createRadialGradient(cx, cy, R - h * 0.02, cx, cy, R + h * 0.3);
    air.addColorStop(0, 'rgba(150, 214, 255, 0.95)');
    air.addColorStop(0.08, 'rgba(98, 170, 255, 0.6)');
    air.addColorStop(0.4, 'rgba(60, 118, 236, 0.22)');
    air.addColorStop(1, 'rgba(40, 80, 200, 0)');
    g.fillStyle = air;
    g.fillRect(0, 0, w, h);
    const sea = g.createRadialGradient(cx, cy, R - h * 0.9, cx, cy, R);
    sea.addColorStop(0, '#0b1c52');
    sea.addColorStop(0.7, '#17408f');
    sea.addColorStop(1, '#3f86da');
    g.fillStyle = sea;
    circle(g, cx, cy, R);
    g.fill();
    // Weather far below, squeezed towards the edge.
    g.clip();
    const rng = mulberry32(77);
    for (let i = 0; i < 90; i++) {
      const k = rng() ** 1.6;
      const y = h * lerp(0.31, 0.95, k);
      const len = lerp(20, 170, k) * randRange(rng, 0.5, 1.4);
      const x = rng() * w;
      const drop = R - Math.sqrt(R * R - (x - cx) ** 2);
      g.fillStyle = `rgba(226, 240, 255, ${lerp(0.3, 0.13, k).toFixed(2)})`;
      g.beginPath();
      g.ellipse(x, y + drop, len, lerp(1.5, 9, k), ((x - cx) / R) * 0.9, 0, TAU);
      g.fill();
    }
    g.strokeStyle = 'rgba(222, 246, 255, 0.95)';
    g.lineWidth = 2.5;
    circle(g, cx, cy, R);
    g.stroke();
  });
}

// ---------- ground ----------

const RIDGE_LOOK = [
  { top: '#b9738f', foot: '#eaa384', height: 0.36, depth: 0.22, lit: 0.2 },
  { top: '#7c5189', foot: '#c98489', height: 0.29, depth: 0.4, lit: 0.16 },
  { top: '#43366f', foot: '#80567f', height: 0.23, depth: 0.66, lit: 0.12 },
  { top: '#14173f', foot: '#1d1d4c', height: 0.2, depth: 1, lit: 0 },
];

// Narrow screens get lower hills, so the slopes stay natural.
const ridgeHeight = (i, w, h) => RIDGE_LOOK[i].height * clamp(0.3 + (w / h) * 0.55, 0.45, 1);

function ridgePicture(sky, i, w, h) {
  const look = RIDGE_LOOK[i];
  const ph = h * ridgeHeight(i, w, h);
  const H = Math.ceil(ph) + 40;
  return sprite(`ridge-${sky.seed}-${i}`, w, H, 1, (g) => {
    const pts = sky.ridges[i];
    const yOf = (p) => H - p * ph;
    const xOf = (k) => (k / (pts.length - 1)) * w;
    const line = () => {
      g.beginPath();
      g.moveTo(0, H);
      pts.forEach((p, k) => g.lineTo(xOf(k), yOf(p)));
      g.lineTo(w, H);
      g.closePath();
    };
    const grad = g.createLinearGradient(0, H - ph, 0, H);
    grad.addColorStop(0, look.top);
    grad.addColorStop(1, look.foot);
    g.fillStyle = grad;
    line();
    g.fill();
    if (look.lit) {
      // Slopes that face the sun catch its light.
      g.save();
      line();
      g.clip();
      g.fillStyle = `rgba(255, 214, 160, ${look.lit})`;
      const sun = 0.76 * (pts.length - 1);
      for (let k = 2; k < pts.length - 2; k++) {
        if (pts[k] < pts[k - 1] || pts[k] < pts[k + 1] || pts[k] < pts[k - 2] || pts[k] < pts[k + 2]) continue;
        const dir = k < sun ? 1 : -1;
        let e = k;
        while (e + dir > 0 && e + dir < pts.length - 1 && pts[e + dir] < pts[e] + 0.02 && Math.abs(e - k) < 14) e += dir;
        g.beginPath();
        g.moveTo(xOf(k), yOf(pts[k]) - 3);
        for (let q = k; q !== e; q += dir) g.lineTo(xOf(q), yOf(pts[q]) - 3);
        g.lineTo(xOf(e), yOf(pts[e]) - 3);
        g.lineTo(xOf(k + (e - k) * 0.42), yOf(lerp(pts[k], pts[e], 1.25)));
        g.lineTo(xOf(k + (e - k) * 0.3), yOf(lerp(pts[k], pts[e], 0.62)));
        g.lineTo(xOf(k + (e - k) * 0.08), yOf(lerp(pts[k], pts[e], 0.5)));
        g.closePath();
        g.fill();
      }
      g.restore();
    }
    if (i === 3) paintBase(g, sky, w, h, xOf, yOf);
  });
}

// The nearest hill carries pine trees and a small launch site.
function paintBase(g, sky, w, h, xOf, yOf) {
  const pts = sky.ridges[3];
  const at = (x) => yOf(pts[Math.round(clamp(x) * (pts.length - 1))]);
  g.fillStyle = '#10133a';
  for (const p of sky.pines) {
    const x = p.x * w;
    const y = at(p.x) + 5;
    const s = p.s * h * 0.034;
    for (let k = 0; k < 3; k++) {
      g.beginPath();
      g.moveTo(x, y - s * (1.35 - k * 0.36));
      g.lineTo(x + s * (0.2 + k * 0.09), y - s * (0.78 - k * 0.36));
      g.lineTo(x - s * (0.2 + k * 0.09), y - s * (0.78 - k * 0.36));
      g.closePath();
      g.fill();
    }
  }
  const u = h * 0.012;
  const bx = Math.max(w * 0.055, 34);
  const by = at(bx / w) + u;
  g.fillStyle = '#0c0f30';
  g.fillRect(bx - u * 5, by - u * 1.6, u * 11, u * 2.6);
  g.fillRect(bx + u * 2, by - u * 3.2, u * 4, u * 3);
  g.strokeStyle = '#0c0f30';
  g.lineWidth = Math.max(1.5, u * 0.3);
  g.beginPath();
  for (const dx of [-3.4, -1.4]) { g.moveTo(bx + dx * u, by); g.lineTo(bx + dx * u * 0.94, by - u * 11); }
  for (let k = 0; k < 6; k++) {
    g.moveTo(bx - 3.4 * u, by - u * (1.8 * k + 0.6));
    g.lineTo(bx - 1.4 * u, by - u * (1.8 * k + 2.2));
  }
  g.stroke();
  g.fillStyle = COLOR.amber;
  for (const dx of [2.6, 3.8, 5]) g.fillRect(bx + dx * u, by - u * 2.4, u * 0.7, u * 0.8);
  g.fillRect(bx - 4.2 * u, by - u * 0.9, u * 0.7, u * 0.8);
  // The ground rises around the walls, so the site stands in the hill and not on it.
  const soil = g.createLinearGradient(0, by - u, 0, by + u * 3);
  soil.addColorStop(0, '#171945');
  soil.addColorStop(1, '#1a1b49');
  g.fillStyle = soil;
  g.beginPath();
  g.moveTo(bx - u * 9, by + u * 3);
  g.quadraticCurveTo(bx - u * 6.5, by - u * 0.1, bx - u * 4, by + u * 0.35);
  g.quadraticCurveTo(bx + u, by + u * 0.75, bx + u * 5, by + u * 0.3);
  g.quadraticCurveTo(bx + u * 8, by - u * 0.05, bx + u * 11, by + u * 3);
  g.closePath();
  g.fill();
}

// ---------- small things that live at one altitude ----------

function drawVisitors(ctx, w, h, altitude, ppm, time, still) {
  const t = still ? 0 : time;
  const yAt = (alt, depth) => h * 0.5 - (alt - altitude) * ppm * depth;
  const unit = Math.min(w, h);
  // A flock of birds.
  let y = yAt(620, 0.9);
  if (y > -40 && y < h + 40) {
    ctx.strokeStyle = 'rgba(16, 20, 58, 0.8)';
    ctx.lineWidth = Math.max(1.5, unit * 0.0024);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const x = ((t * 0.012 + 0.1) % 1.2) * w - w * 0.1 + (i - 2.5) * unit * 0.03;
      const by = y + Math.abs(i - 2.5) * unit * 0.012 + Math.sin(t * 1.1 + i) * 3;
      const s = unit * 0.011;
      const flap = Math.sin(t * 7 + i * 1.7) * 0.5;
      ctx.moveTo(x - s, by - s * (0.35 + flap));
      ctx.quadraticCurveTo(x - s * 0.4, by - s * (0.5 + flap * 0.3), x, by);
      ctx.quadraticCurveTo(x + s * 0.4, by - s * (0.5 + flap * 0.3), x + s, by - s * (0.35 + flap));
    }
    ctx.stroke();
  }
  // A striped balloon.
  y = yAt(1500, 0.85);
  const s = unit * 0.07;
  const seen = clamp((y - h * 0.13) / (h * 0.06)); // it is gone before it reaches the numbers at the top
  if (seen > 0 && y < h + s * 2) {
    const img = sprite('balloon', 120, 170, 2, (g) => {
      const colors = [COLOR.coral, COLOR.paper, COLOR.amber, COLOR.paper, COLOR.coral];
      g.save();
      g.beginPath();
      g.moveTo(48, 122);
      g.bezierCurveTo(8, 88, 6, 62, 8, 52);
      g.bezierCurveTo(14, -8, 106, -8, 112, 52);
      g.bezierCurveTo(114, 62, 112, 88, 72, 122);
      g.closePath();
      g.clip();
      colors.forEach((c, i) => {
        g.fillStyle = c;
        const half = [60, 34, 12][i < 3 ? i : 4 - i];
        if (i < 3) { g.beginPath(); g.ellipse(60, 60, half, 90, 0, 0, TAU); g.fill(); }
      });
      const shade = g.createLinearGradient(0, 0, 120, 0);
      shade.addColorStop(0, 'rgba(40, 24, 84, 0.5)');
      shade.addColorStop(0.6, 'rgba(40, 24, 84, 0)');
      g.fillStyle = shade;
      g.fillRect(0, 0, 120, 130);
      g.restore();
      g.strokeStyle = '#2b2350';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(49, 122); g.lineTo(52, 144); g.moveTo(71, 122); g.lineTo(68, 144);
      g.stroke();
      g.fillStyle = '#3a2a5c';
      rrect(g, 50, 143, 20, 14, 3);
      g.fill();
    });
    const x = w * 0.045 + Math.sin(t * 0.1) * w * 0.006 + (w < h ? w * 0.04 : 0);
    ctx.globalAlpha = seen;
    ctx.drawImage(img, x - s * 0.5, y - s * 0.7 + Math.sin(t * 0.5) * 4, s, s * 1.42);
    ctx.globalAlpha = 1;
  }
  // A plane that draws a line across the sky.
  y = yAt(6050, 0.7);
  if (y > -30 && y < h + 30) {
    const x = ((t * 0.016 + 0.62) % 1.5) * w - w * 0.1;
    const len = w * 0.42;
    const slope = -0.07;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.lineCap = 'butt';
    for (const [d, width, from] of [[-3, 2.2, 0.02], [3, 2.2, 0.02], [0, 7, 0.4]]) {
      ctx.globalAlpha = from > 0.1 ? 0.35 : 1;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(x - len * from, y - len * from * slope + d);
      ctx.lineTo(x - len, y - len * slope + d);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = COLOR.paper;
    const p = unit * 0.012;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(slope);
    ctx.beginPath();
    ctx.moveTo(p * 1.4, 0); ctx.lineTo(p * 0.3, p * 0.24); ctx.lineTo(-p * 0.5, p * 1.1); ctx.lineTo(-p * 0.2, p * 0.2);
    ctx.lineTo(-p * 1.2, p * 0.4); ctx.lineTo(-p, 0); ctx.lineTo(-p * 1.2, -p * 0.4); ctx.lineTo(-p * 0.2, -p * 0.2);
    ctx.lineTo(-p * 0.5, -p * 1.1); ctx.lineTo(p * 0.3, -p * 0.24);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

// ---------- the sky ----------

/** How much of something at (x, y) counts as inside the calm area, 0 to 1. */
function calmAt(rect, x, y, soft) {
  if (!rect) return 0;
  const dx = Math.max(rect.x - x, 0, x - rect.x - rect.w);
  const dy = Math.max(rect.y - y, 0, y - rect.y - rect.h);
  return clamp(1 - Math.hypot(dx, dy) / soft);
}

/**
 * Draws the whole background.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w canvas width in CSS pixels
 * @param {number} h canvas height in CSS pixels
 * @param {number} altitude meters
 * @param {number} time seconds, for slow drift
 * @param {object} sky from createSky()
 * @param {object} [opt]
 * @param {boolean} [opt.ladder] rank lines and the altitude tape on the left
 * @param {number} [opt.hud] height in pixels of the bar at the top; rank lines fade out before it
 * @param {Array<{x: number, y: number, w: number, h: number}>} [opt.clear] a picture with words on it: no cloud touches
 *   these areas, and no balloon, bird, plane or moon is in the sky
 * @param {boolean} [opt.rankNames] names on the rank lines (default true)
 * @param {number} [opt.speed] 0 to 1, rushing streaks
 * @param {{x: number, y: number, w: number, h: number}} [opt.calmRect] play area in pixels; clouds dim inside it
 * @param {{x: number, y: number}} [opt.kick] push in pixels (pass fx.kick)
 * @param {boolean} [opt.reduced] no streaks
 */
export function drawSky(ctx, w, h, altitude, time, sky, opt = {}) {
  const { top, mid, bottom } = skyColors(altitude);
  const kx = opt.kick ? opt.kick.x : 0;
  const ky = opt.kick ? opt.kick.y : 0;
  const calm = opt.calmRect || null;
  // The gradient is kept until the color or the window really changes.
  const key = `${top}${bottom}${h}`;
  if (!sky.shade || sky.shadeKey !== key) {
    sky.shade = ctx.createLinearGradient(0, 0, 0, h);
    sky.shade.addColorStop(0, top);
    sky.shade.addColorStop(0.55, mid);
    sky.shade.addColorStop(1, bottom);
    sky.shadeKey = key;
  }
  ctx.fillStyle = sky.shade;
  ctx.fillRect(0, 0, w, h);

  const ppm = h / METERS_PER_SCREEN; // pixels per meter
  const unit = Math.min(w, h);

  if (calm) drawCalm(ctx, calm);
  ctx.save();
  ctx.translate(kx, ky);

  const night = clamp((altitude - 6300) / 2600);
  if (night > 0.01) drawNight(ctx, w, h, altitude, time, sky, night, !opt.clear);

  // The sun sets behind the ridges as the player climbs.
  const sunY = h * 0.6 + altitude * ppm * 0.42;
  const sunR = unit * 0.075;
  if (sunY < h + sunR * 6) {
    const x = w * 0.76;
    const a = clamp(1 - altitude / 2400);
    glow(ctx, x, sunY, Math.max(w, h) * 0.5, '#ffb37a', 0.75 * a);
    ctx.fillStyle = '#ffd9a0';
    for (const [r, alpha] of [[3.4, 0.1], [2.3, 0.14], [1.5, 0.24]]) {
      ctx.globalAlpha = alpha * a;
      circle(ctx, x, sunY, sunR * r);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#fff0cf';
    circle(ctx, x, sunY, sunR);
    ctx.fill();
  }

  // Clouds, far ones first. Those far above or below fade out.
  for (const c of sky.clouds) {
    const px = c.size * Math.max(w, h * 1.15);
    const ph = px * (CLOUD_H / CLOUD_W);
    const y = h * 0.5 - (c.alt - altitude) * ppm * c.depth;
    if (y < -ph / 2 || y > h + ph / 2) continue;
    const near = clamp(((c.alt < altitude ? 1750 : 2300) - Math.abs(c.alt - altitude)) / 600); // sunset clouds stay near the ground
    if (near <= 0) continue;
    const span = w + px;
    const x = ((((c.x + time * c.drift) % 1) + 1) % 1) * span - px / 2;
    if (opt.clear && opt.clear.some((a) => x - px * 0.47 < a.x + a.w && x + px * 0.47 > a.x && y - ph * 0.4 < a.y + a.h && y + ph * 0.3 > a.y)) continue;
    const inside = calmAt(calm, x, y, px * 0.6);
    const thin = c.kind === 'cirrus' || c.kind === 'jet';
    ctx.globalAlpha = near * (thin ? lerp(0.6, 0.9, c.depth) * (1 - 0.45 * inside) : 1);
    ctx.drawImage(cloudPicture(c.kind, c.variant, c.depth > 0.72 ? 0 : 1), x - px / 2, y - ph / 2, px, ph);
    if (!thin && inside > 0.02) {
      ctx.globalAlpha = near * inside;
      ctx.drawImage(cloudPicture(c.kind, c.variant, 2), x - px / 2, y - ph / 2, px, ph);
    }
  }
  ctx.globalAlpha = 1;

  if (!opt.clear) drawVisitors(ctx, w, h, altitude, ppm, time, opt.reduced);

  // Ground ridges fall away as the player climbs. Mist lies between them.
  for (let i = 0; i < RIDGE_LOOK.length; i++) {
    const look = RIDGE_LOOK[i];
    const base = h * 1.03 + altitude * ppm * look.depth;
    const high = h * ridgeHeight(i, Math.ceil(w) + 48, Math.ceil(h));
    if (base - high > h + 30) continue;
    const img = ridgePicture(sky, i, Math.ceil(w) + 48, Math.ceil(h));
    ctx.drawImage(img, -24, base - img.height);
    if (i === 3) {
      ctx.fillStyle = '#1d1d4c';
      ctx.fillRect(-24, base - 1, w + 48, 40);
      // The beacon of the launch site.
      const bx = Math.max((w + 48) * 0.055, 34) - 24;
      const pts = sky.ridges[3];
      const by = base - pts[Math.round(clamp((bx + 24) / (w + 48)) * (pts.length - 1))] * high + h * 0.012;
      const blink = opt.reduced ? 0.7 : Math.max(0, Math.sin(time * 2.4)) ** 6;
      glow(ctx, bx - h * 0.0288, by - h * 0.134, h * 0.03, COLOR.coral, 0.25 + 0.75 * blink);
      ctx.fillStyle = COLOR.coral;
      circle(ctx, bx - h * 0.0288, by - h * 0.134, Math.max(2, h * 0.003));
      ctx.fill();
    } else {
      drawMist(ctx, w, base - high * 0.16, h * 0.05, i, time);
    }
  }

  // Cloud tops below, once the player is above the first layer.
  const deck = clamp((altitude - 1900) / 900);
  const gone = clamp((altitude - 8300) / 1100);
  if (deck > 0.01 && gone < 1) {
    const tone = clamp((altitude - 4200) / 3800);
    for (let row = 0; row < 3; row++) {
      const scale = (h / 900) * [0.62, 0.9, 1.35][row];
      const y = Math.round(h * ([0.84, 0.885, 0.945][row] + (1 - deck) * 0.2 + gone * 0.2) + (altitude - 3000) * ppm * [0.02, 0.042, 0.085][row]);
      if (y - 60 * scale > h) continue;
      const iw = Math.round(1200 * scale);
      const x0 = -Math.round((((time * [2, 4, 8][row]) % iw) + iw) % iw);
      for (let pass = 0; pass < 2; pass++) {
        const a = pass ? tone : tone < 1 ? 1 : 0;
        if (a <= 0) continue;
        ctx.globalAlpha = a * clamp(deck * 1.5);
        const img = deckPicture(row, pass);
        for (let x = x0; x < w + 20; x += iw) ctx.drawImage(img, x, Math.round(y - 60 * scale), iw, Math.round(260 * scale));
      }
    }
    ctx.globalAlpha = 1;
  }

  if (opt.speed > 0.01 && !opt.reduced) drawStreaks(ctx, w, h, time, sky, clamp(opt.speed), calm);
  ctx.translate(-kx, -ky); // the ruler never shakes: its lines run on into the race tower
  if (opt.ladder) drawLadder(ctx, w, h, altitude, ppm, opt.rankNames !== false, calm, opt.hud || 0);
  ctx.restore();
}

function drawMist(ctx, w, y, h, i, time) {
  const img = sprite('mist', 512, 64, 1, (g) => {
    const rng = mulberry32(5);
    for (let k = 0; k < 9; k++) {
      const x = 512 * ((k + rng()) / 9);
      const len = randRange(rng, 60, 130);
      const cy = randRange(rng, 24, 44);
      g.fillStyle = `rgba(255, 224, 200, ${randRange(rng, 0.16, 0.34).toFixed(2)})`;
      for (const dx of [-512, 0, 512]) { rrect(g, x + dx - len, cy, len * 2, randRange(rng, 6, 13), 7); g.fill(); }
    }
  });
  const iw = Math.max(700, w * 0.6);
  const x0 = -((time * (3 + i * 3) + i * 210) % iw);
  ctx.globalAlpha = 0.75;
  for (let x = x0; x < w; x += iw) ctx.drawImage(img, x, y - h / 2, iw + 1, h);
  ctx.globalAlpha = 1;
}

function drawNight(ctx, w, h, altitude, time, sky, night, moonlit) {
  const unit = Math.min(w, h);
  // A band of far stars.
  const band = sprite('band', 700, 420, 1, (g) => {
    const rng = mulberry32(31);
    for (let i = 0; i < 900; i++) {
      const u = rng() * 700;
      const spread = (rng() + rng() + rng() - 1.5) * 78;
      const y = 330 - u * 0.36 + spread;
      const a = clamp(1 - Math.abs(spread) / 110) * randRange(rng, 0.12, 0.6);
      g.fillStyle = `rgba(${rng() < 0.3 ? '178, 205, 255' : '245, 247, 255'}, ${a.toFixed(2)})`;
      const r = randRange(rng, 0.5, 1.4);
      g.fillRect(u, y, r, r);
    }
  });
  ctx.globalAlpha = night * 0.8;
  ctx.drawImage(band, 0, 0, w, h * 0.85);
  ctx.fillStyle = COLOR.paper;
  for (let i = 0; i < sky.stars.length; i++) {
    const s = sky.stars[i];
    ctx.globalAlpha = night * (0.4 + 0.6 * Math.sin(time * 1.3 + s.tw) ** 2);
    const x = s.x * w;
    const y = s.y * h * 0.86;
    if (i < 9) {
      const r = unit * 0.0075;
      ctx.beginPath();
      ctx.moveTo(x, y - r); ctx.lineTo(x + r * 0.17, y - r * 0.17); ctx.lineTo(x + r, y); ctx.lineTo(x + r * 0.17, y + r * 0.17);
      ctx.lineTo(x, y + r); ctx.lineTo(x - r * 0.17, y + r * 0.17); ctx.lineTo(x - r, y); ctx.lineTo(x - r * 0.17, y - r * 0.17);
      ctx.closePath();
      ctx.fill();
    } else ctx.fillRect(x - s.r, y - s.r, s.r * 2, s.r * 2);
  }
  // The moon.
  ctx.globalAlpha = night;
  const mr = unit * 0.045;
  const mx = w * 0.055 + mr * 0.6;
  const my = h * (0.62 - 0.36 * clamp((altitude - 6300) / 3700));
  if (moonlit) glow(ctx, mx, my, mr * 3.2, '#bcd2ff', 0.4);
  const moon = sprite('moon', 100, 100, 2, (g) => {
    const grad = g.createLinearGradient(80, 15, 20, 90);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(1, '#a9bdf0');
    g.fillStyle = grad;
    circle(g, 50, 50, 48);
    g.fill();
    g.fillStyle = 'rgba(112, 136, 208, 0.42)';
    for (const [x, y, r] of [[34, 36, 11], [58, 60, 14], [70, 32, 7], [36, 68, 7], [54, 24, 4], [22, 54, 5], [76, 54, 4]]) { circle(g, x, y, r); g.fill(); }
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = 'rgba(24, 38, 110, 0.5)';
    g.beginPath();
    g.rect(0, 0, 100, 100);
    g.arc(66, 40, 52, 0, TAU, true);
    g.fill();
  });
  if (moonlit) ctx.drawImage(moon, mx - mr, my - mr, mr * 2, mr * 2);
  // The curve of the planet rises at the bottom.
  const limb = clamp((altitude - 7600) / 2200);
  if (limb > 0.01) {
    const lh = Math.ceil(h * 0.36);
    const lw = Math.ceil(w) + 60;
    ctx.globalAlpha = clamp(limb * 1.6);
    ctx.drawImage(limbPicture(lw, lh), -30, h - lh * lerp(0.34, 0.92, limb) + 6, lw, lh);
  }
  ctx.globalAlpha = 1;
}

function drawStreaks(ctx, w, h, time, sky, speed, calm) {
  ctx.lineCap = 'round';
  ctx.strokeStyle = COLOR.paper;
  ctx.lineWidth = Math.max(1.5, Math.min(w, h) * 0.0022);
  for (const s of sky.streaks) {
    const len = s.len * h * (0.4 + speed);
    const y = ((s.y + time * s.v * (0.5 + 1.1 * speed)) % 1) * (h + len * 2) - len;
    const x = s.x * w;
    ctx.globalAlpha = speed * 0.6 * (1 - calmAt(calm, x, h * 0.5, 24));
    if (ctx.globalAlpha < 0.02) continue;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y - len);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

// A quiet, slightly darker field behind the drill. Light text and the active
// object keep their contrast on a bright day sky.
function drawCalm(ctx, r) {
  const img = sprite('calm', 160, 100, 1, (g) => {
    const grad = g.createRadialGradient(80, 50, 0, 80, 50, 80);
    grad.addColorStop(0, 'rgba(10, 18, 62, 1)');
    grad.addColorStop(0.55, 'rgba(10, 18, 62, 0.82)');
    grad.addColorStop(1, 'rgba(10, 18, 62, 0)');
    g.setTransform(1, 0, 0, 0.625, 0, 18.75);
    g.fillStyle = grad;
    g.fillRect(0, -40, 160, 200);
  });
  const px = r.w * 0.16;
  const py = r.h * 0.16;
  ctx.globalAlpha = 0.3;
  ctx.drawImage(img, r.x - px, r.y - py, r.w + px * 2, r.h + py * 2);
  ctx.globalAlpha = 1;
}

// Rank lines across the sky and an altitude tape on the left edge.
function drawLadder(ctx, w, h, altitude, ppm, rankNames, calm, hud) {
  const mid = h * 0.5;
  const small = w < h || h < 520;
  const size = clamp(Math.min(w, h) * 0.0165, 12, 20);
  const room = calm ? calm.x : w * 0.1; // free space left of the play area
  const from = Math.max(0, Math.ceil((altitude - METERS_PER_SCREEN / 2) / 100) * 100);
  const to = Math.min(MAX_CEILING, altitude + METERS_PER_SCREEN / 2);
  ctx.lineCap = 'butt';
  ctx.lineWidth = 2;
  ctx.strokeStyle = COLOR.paper;
  for (let pass = 0; pass < 2; pass++) {
    ctx.globalAlpha = pass ? 0.75 : 0.34;
    ctx.beginPath();
    for (let m = from; m <= to; m += 100) {
      const major = m % 500 === 0;
      if (major !== (pass === 1)) continue;
      const y = Math.round(mid - (m - altitude) * ppm);
      ctx.moveTo(0, y);
      ctx.lineTo(major ? size * 1.1 : size * 0.6, y);
    }
    ctx.stroke();
  }
  if (!small && room > size * 4) {
    for (let m = Math.ceil(from / 500) * 500; m <= to; m += 500) {
      const y = mid - (m - altitude) * ppm;
      if (y < h * 0.11 || RANKS.some((r) => r.min === m && m > 0)) continue;
      ctx.globalAlpha = 0.72;
      drawText(ctx, m === 0 ? '0' : `${Math.floor(m / 1000) ? `${Math.floor(m / 1000)},` : ''}${m < 1000 ? m : String(m % 1000).padStart(3, '0')}`, size * 1.6, y, size * 0.92, { align: 'left', weight: 700 });
    }
  }
  const next = RANKS.find((r) => r.min > altitude);
  for (const rank of RANKS) {
    if (rank.min === 0) continue;
    const y = Math.round(mid - (rank.min - altitude) * ppm);
    if (y < -20 || y > h + 20) continue;
    const clear = hud ? clamp((y - hud) / 24) : 1; // no line through the numbers at the top
    if (!clear) continue;
    const ahead = rank.min > altitude;
    const isNext = rank === next;
    if (ahead) {
      // A ceiling you still have to break: a solid edge with hatching above it.
      const img = sprite('hatch', 48, 12, 1, (g) => {
        g.strokeStyle = 'rgba(245, 247, 255, 0.9)';
        g.lineWidth = 1.6;
        g.beginPath();
        for (let x = -12; x < 60; x += 12) { g.moveTo(x, 12); g.lineTo(x + 12, 0); }
        g.stroke();
      });
      ctx.globalAlpha = clear * (isNext ? 0.26 : 0.14);
      for (let x = 0; x < w + 48; x += 48) ctx.drawImage(img, x, y - 12);
      ctx.globalAlpha = clear * (isNext ? 0.8 : 0.4);
      ctx.fillStyle = COLOR.paper;
      ctx.fillRect(-30, y - 1, w + 60, isNext ? 3 : 2);
    } else {
      // Broken: only the stumps at the sides are left.
      ctx.globalAlpha = 0.32;
      ctx.fillStyle = COLOR.paper;
      const stump = w * 0.045;
      ctx.beginPath();
      ctx.moveTo(-30, y); ctx.lineTo(stump, y); ctx.lineTo(stump - 9, y + 3); ctx.lineTo(-30, y + 3);
      ctx.moveTo(w + 30, y); ctx.lineTo(w - stump * 1.2, y); ctx.lineTo(w - stump * 1.2 + 7, y + 3); ctx.lineTo(w + 30, y + 3);
      ctx.fill();
    }
    if (rankNames && y > h * 0.13 && y < h - size * 0.5) { // keep clear of the HUD
      ctx.globalAlpha = isNext ? 1 : ahead ? 0.7 : 0.6;
      drawText(ctx, rank.name.toUpperCase(), size * (small ? 1 : 1.4), y + size * 1.15, size * (small ? 1 : 1.02), { align: 'left', weight: 800, spacing: 0.08, halo: 0.45 });
    }
  }
  ctx.globalAlpha = 1;
}

/** Paints every cloud picture once, so the first run has no small stops. */
export function warmSky() {
  for (const [kind] of CLOUD_BANDS) for (let v = 0; v < VARIANTS; v++) for (let z = 0; z < HAZE.length; z++) cloudPicture(kind, v, z);
  for (let row = 0; row < 3; row++) for (const tone of [0, 1]) deckPicture(row, tone);
}
