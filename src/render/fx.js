// Short-lived visual effects: sparks and floating text. Positions are in
// arena units; the view maps them to pixels when drawing.

import { TAU } from '../util.js';
import { font } from './theme.js';

export function createFx() {
  return { sparks: [], texts: [], flash: 0, flashColor: '#ffffff', trail: [] };
}

export function burst(fx, x, y, color, count = 12, power = 0.5) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * TAU;
    const v = power * (0.3 + Math.random() * 0.7);
    fx.sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.45, max: 0.45, color, r: 0.006 + Math.random() * 0.008 });
  }
  if (fx.sparks.length > 400) fx.sparks.splice(0, fx.sparks.length - 400);
}

export function floatText(fx, x, y, text, color, size = 0.05) {
  fx.texts.push({ x, y, text, color, size, life: 0.7, max: 0.7 });
  if (fx.texts.length > 24) fx.texts.shift();
}

export function flash(fx, color, strength = 0.25) {
  fx.flash = strength;
  fx.flashColor = color;
}

export function updateFx(fx, dt) {
  for (const s of fx.sparks) {
    s.life -= dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.vx *= 0.94;
    s.vy *= 0.94;
  }
  fx.sparks = fx.sparks.filter((s) => s.life > 0);
  for (const t of fx.texts) {
    t.life -= dt;
    t.y -= 0.09 * dt;
  }
  fx.texts = fx.texts.filter((t) => t.life > 0);
  fx.flash = Math.max(0, fx.flash - dt * 1.2);
}

export function clearFx(fx) {
  fx.sparks.length = 0;
  fx.texts.length = 0;
  fx.trail.length = 0;
  fx.flash = 0;
}

export function drawFx(ctx, fx, view) {
  for (const s of fx.sparks) {
    ctx.globalAlpha = Math.max(0, s.life / s.max);
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.arc(view.ox + s.x * view.s, view.oy + s.y * view.s, s.r * view.s, 0, TAU);
    ctx.fill();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const t of fx.texts) {
    ctx.globalAlpha = Math.min(1, (t.life / t.max) * 1.6);
    ctx.fillStyle = t.color;
    ctx.font = font(t.size * view.s);
    ctx.fillText(t.text, view.ox + t.x * view.s, view.oy + t.y * view.s);
  }
  ctx.globalAlpha = 1;
}
