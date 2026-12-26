// Colors, fonts and small drawing helpers used by the canvas renderer.
// The CSS file mirrors the first group of colors.

import { TAU } from '../util.js';

export const COLOR = Object.freeze({
  ink: '#0a0f2a',
  paper: '#f5f7ff',
  amber: '#ffb547',
  mint: '#4df0c8',
  coral: '#ff6b7a',
  dim: 'rgba(245, 247, 255, 0.38)',
  faint: 'rgba(245, 247, 255, 0.14)',
  // Shades of the same family, for volume and machine parts.
  soft: 'rgba(245, 247, 255, 0.72)',
  inkDeep: '#050818',
  inkSoft: '#141b44',
  steelDark: '#1b2450',
  steel: '#2d3a76',
  steelLight: '#5566ae',
  steelEdge: '#93a3e2',
  amberLight: '#ffe6b0',
  amberDeep: '#d9701c',
  mintLight: '#d3fff3',
  mintDeep: '#0f9f86',
  coralLight: '#ffc2c8',
  coralDeep: '#b32647',
});

export const FONT_STACK = '"Segoe UI", system-ui, -apple-system, "Helvetica Neue", Roboto, Arial, sans-serif';

export const font = (px, weight = 800) => `${weight} ${Math.max(8, Math.round(px))}px ${FONT_STACK}`;

/** "#rrggbb" -> [r, g, b] */
export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function mixHex(a, b, t) {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const c = ca.map((v, i) => Math.round(v + (cb[i] - v) * t));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

export function withAlpha(hex, alpha) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ---------- sprites ----------

const sprites = new Map();
const MAX_SPRITES = 170;

/** Device pixels per CSS pixel of a context, so sprites stay sharp on phones. */
export function pixelRatio(ctx) {
  const m = ctx.getTransform();
  return Math.min(2, Math.max(1, Math.hypot(m.a, m.b) || 1));
}

/**
 * A picture that is drawn once and then reused. `paint(g, w, h)` gets a context
 * in the same units as w and h. The oldest pictures leave when the cache is full
 * (this happens only when the window is resized again and again).
 */
export function sprite(key, w, h, ratio, paint) {
  const id = `${key}|${w}|${h}|${ratio}`;
  const hit = sprites.get(id);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w * ratio));
  c.height = Math.max(1, Math.ceil(h * ratio));
  const g = c.getContext('2d');
  g.scale(ratio, ratio);
  paint(g, w, h);
  sprites.set(id, c);
  if (sprites.size > MAX_SPRITES) sprites.delete(sprites.keys().next().value);
  return c;
}

/** A soft light. One small picture per color, scaled when drawn. */
export function glow(ctx, x, y, r, color, alpha = 0.5) {
  if (r <= 0 || alpha <= 0.004) return;
  const img = sprite(`glow${color}`, 128, 128, 1, (g) => {
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, withAlpha(color, 1));
    grad.addColorStop(0.35, withAlpha(color, 0.5));
    grad.addColorStop(0.7, withAlpha(color, 0.13));
    grad.addColorStop(1, withAlpha(color, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  });
  const before = ctx.globalAlpha;
  ctx.globalAlpha = before * Math.min(1, alpha);
  ctx.drawImage(img, x - r, y - r, r * 2, r * 2);
  ctx.globalAlpha = before;
}

// ---------- shapes and text ----------

export function rrect(ctx, x, y, w, h, r) {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}

export function circle(ctx, x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, TAU);
}

/**
 * Text in pixels. `halo` (0 to 1) puts a dark edge behind the letters, so they
 * stay readable on a bright cloud and on a dark night sky.
 */
export function drawText(ctx, text, x, y, px, opt = {}) {
  ctx.font = font(px, opt.weight || 800);
  ctx.textAlign = opt.align || 'center';
  ctx.textBaseline = opt.base || 'middle';
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${opt.spacing ? (px * opt.spacing).toFixed(1) : 0}px`;
  if (opt.halo) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.min(16, Math.max(2.5, px * 0.16));
    ctx.strokeStyle = `rgba(8, 12, 36, ${opt.halo})`;
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = opt.color || COLOR.paper;
  ctx.fillText(text, x, y);
  if (opt.spacing && 'letterSpacing' in ctx) ctx.letterSpacing = '0px';
}

/**
 * The climber: a small kite-like glider shaped like the arrow in the logo.
 * It points up when angle is 0. `style` is 'solid' or 'hollow'.
 */
export function drawGlider(ctx, x, y, size, opt = {}) {
  const { angle = 0, light = COLOR.amberLight, main = COLOR.amber, dark = COLOR.amberDeep, hollow = false } = opt;
  const s = size;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.lineJoin = 'round';
  const outline = () => {
    ctx.beginPath();
    ctx.moveTo(0, -s);
    ctx.lineTo(s * 0.92, s * 0.5);
    ctx.lineTo(s * 0.34, s * 0.34);
    ctx.lineTo(0, s * 0.92);
    ctx.lineTo(-s * 0.34, s * 0.34);
    ctx.lineTo(-s * 0.92, s * 0.5);
    ctx.closePath();
  };
  outline();
  ctx.lineWidth = Math.max(4, s * 0.42);
  ctx.strokeStyle = COLOR.ink;
  ctx.stroke();
  if (hollow) {
    ctx.fillStyle = COLOR.steel;
    ctx.fill();
    ctx.lineWidth = Math.max(1.6, s * 0.17);
    ctx.strokeStyle = main;
    ctx.stroke();
    // Two lamps: this one is a machine.
    ctx.fillStyle = main;
    ctx.fillRect(-s * 0.32, -s * 0.06, s * 0.2, s * 0.24);
    ctx.fillRect(s * 0.12, -s * 0.06, s * 0.2, s * 0.24);
  } else {
    ctx.fillStyle = main;
    ctx.fill();
    // Folded wings: one side in the light, one in the shade.
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.moveTo(0, -s);
    ctx.lineTo(-s * 0.34, s * 0.34);
    ctx.lineTo(-s * 0.92, s * 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.moveTo(0, -s);
    ctx.lineTo(s * 0.34, s * 0.34);
    ctx.lineTo(0, s * 0.92);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}
