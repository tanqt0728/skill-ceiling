// Short-lived visual effects: sparks, shards, shock rings and floating text.
// Positions are in arena units; the view maps them to pixels when drawing.
// Nothing here ever moves a target: `kick` is read by the background only.

import { clamp, TAU } from '../util.js';
import { COLOR, drawText, glow } from './theme.js';

const GRAVITY = 1.5; // arena units per second squared, for shards
const LIMIT = { sparks: 400, shards: 160, shocks: 14, texts: 24, flies: 8, marks: 8 };

export function createFx() {
  return {
    sparks: [], texts: [], flash: 0, flashColor: '#ffffff', trail: [],
    shards: [], shocks: [], flies: [], marks: [],
    kick: { x: 0, y: 0 }, // pixels the background is pushed by
    kickPower: 0, kickT: 0,
    reduced: false, // set to true for people who ask for less motion
    flyTo: null, // { x, y } in pixels: where "+60 m" flies to
  };
}

const trim = (list, max) => { if (list.length > max) list.splice(0, list.length - max); };

/** Sparks. `ring` starts them that far away from the middle. */
export function burst(fx, x, y, color, count = 12, power = 0.5, ring = 0) {
  const n = fx.reduced ? Math.min(4, count) : count;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU;
    const v = power * (0.3 + Math.random() * 0.7);
    fx.sparks.push({ x: x + Math.cos(a) * ring, y: y + Math.sin(a) * ring, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.45, max: 0.45, color, r: 0.003 + Math.random() * 0.004 });
  }
  trim(fx.sparks, LIMIT.sparks);
}

export function floatText(fx, x, y, text, color, size = 0.05) {
  fx.texts.push({ x, y, text, color, size, life: 0.7, max: 0.7 });
  trim(fx.texts, LIMIT.texts);
}

export function flash(fx, color, strength = 0.25) {
  fx.flash = strength;
  fx.flashColor = color;
}

/** Hard-edged pieces of a broken thing. They fly out, turn and fall. */
export function shards(fx, x, y, colors, count = 14, power = 1) {
  const list = Array.isArray(colors) ? colors : [colors];
  const n = fx.reduced ? 0 : count;
  for (let i = 0; i < n; i++) {
    const a = ((i + Math.random() * 0.8) / n) * TAU;
    const v = power * (0.35 + Math.random() * 0.75);
    const size = 0.008 + Math.random() * 0.017;
    const life = 0.42 + Math.random() * 0.34;
    fx.shards.push({
      x: x + Math.cos(a) * 0.025, y: y + Math.sin(a) * 0.025,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v - 0.22 * power,
      rot: Math.random() * TAU, vr: (Math.random() - 0.5) * 22,
      a: size, b: size * (0.35 + Math.random() * 0.5), skew: (Math.random() - 0.5) * size,
      color: list[i % list.length], life, max: life,
    });
  }
  trim(fx.shards, LIMIT.shards);
}

/** A ring that jumps out from a hit. */
export function shock(fx, x, y, color, size = 0.16, from = size * 0.3) {
  fx.shocks.push({ x, y, color, size, from, life: 0.34, max: 0.34 });
  trim(fx.shocks, LIMIT.shocks);
}

/** A cross where a press went wrong. */
export function missMark(fx, x, y, color = COLOR.coral) {
  fx.marks.push({ x, y, color, life: 0.4, max: 0.4 });
  trim(fx.marks, LIMIT.marks);
}

/** Pushes the background. 0.3 is a tap, 1 is a big moment. */
export function kick(fx, amount = 0.4) {
  if (fx.reduced) return;
  fx.kickPower = Math.min(1.4, fx.kickPower + amount);
  fx.kickT = 0;
}

/** "+60 m": pops up at the hit, then flies to the altitude readout. */
export function flyText(fx, x, y, text, color = COLOR.amber) {
  fx.flies.push({ x, y, text, color, life: 0.75, max: 0.75 });
  trim(fx.flies, LIMIT.flies);
}

/**
 * One call for everything a hit shows. Streaks make it bigger.
 * @param {object} fx
 * @param {string} id drill id
 * @param {{x: number, y: number, streak?: number, perfect?: boolean, meters?: number, arena?: {w: number, h: number}}} o
 */
export function hitFx(fx, id, o) {
  const streak = o.streak || 1;
  const hot = streak >= 10;
  const big = clamp(streak / 10);
  if (id === 'flick') {
    shards(fx, o.x, o.y, hot ? [COLOR.amber, COLOR.amberLight, COLOR.paper, COLOR.coral] : [COLOR.amber, COLOR.steelLight, COLOR.paper, COLOR.steelDark], 14 + Math.round(8 * big), 0.85 + 0.4 * big);
    burst(fx, o.x, o.y, COLOR.amberLight, 8, 0.9);
    shock(fx, o.x, o.y, hot ? COLOR.amberLight : COLOR.paper, 0.14 + 0.07 * big);
    if (hot) shock(fx, o.x, o.y, COLOR.amber, 0.3);
    kick(fx, 0.28 + 0.3 * big);
  } else if (id === 'aware') {
    burst(fx, o.x, o.y, COLOR.mint, 12, 0.5);
    shock(fx, o.x, o.y, COLOR.mint, 0.12);
    kick(fx, 0.25);
  } else if (id === 'react') {
    // Around the lamp, so the time in the middle stays readable.
    shock(fx, o.x, o.y, COLOR.mint, 0.335, 0.262);
    burst(fx, o.x, o.y, COLOR.mint, 26, 1.2, 0.29);
    flash(fx, COLOR.mint, 0.2);
    kick(fx, 0.6);
  } else if (id === 'timing') {
    burst(fx, o.x, o.y, o.perfect ? COLOR.mint : COLOR.amber, o.perfect ? 16 : 9, 0.7);
    shock(fx, o.x, o.y, o.perfect ? COLOR.mint : COLOR.amber, o.perfect ? 0.16 : 0.1);
    flash(fx, o.perfect ? COLOR.mint : COLOR.amber, 0.14);
    kick(fx, o.perfect ? 0.5 : 0.3);
  }
  if (streak > 0 && streak % 10 === 0 && id !== 'react' && id !== 'aware' && o.arena) {
    floatText(fx, o.arena.w / 2, o.arena.h * (id !== 'timing' ? 0.74 : o.y < o.arena.h / 2 ? 0.955 : 0.045), `${streak} IN A ROW`, COLOR.amberLight, id === 'timing' ? 0.06 : 0.085);
    flash(fx, COLOR.amber, 0.3);
    kick(fx, 0.5);
  }
  // The number starts beside the thing that was hit: beside the lamp or the craft, or outside the dial, never on the needle.
  let tx = o.x;
  let ty = o.y - 0.02;
  if (id === 'react') { tx += 0.2; ty -= 0.25; }
  if (id === 'aware') { tx += o.x > o.arena.w - 0.3 ? -0.135 : 0.135; ty += 0.02; } // beside the check mark
  if (id === 'timing') { tx += (o.x - o.arena.w / 2) * 0.5; ty += (o.y - o.arena.h / 2) * 0.5; }
  if (o.meters) flyText(fx, tx, ty, `+${Math.round(o.meters)} m`, COLOR.amber);
}

/** One call for everything a miss shows. */
export function missFx(fx, id, o) {
  flash(fx, COLOR.coral, 0.16);
  kick(fx, 0.16);
  if (o && o.x != null) {
    missMark(fx, o.x, o.y);
    if (id !== 'react') burst(fx, o.x, o.y, COLOR.coral, 6, 0.3);
  }
}

export function updateFx(fx, dt) {
  const drag = 0.94 ** (dt * 120);
  for (const s of fx.sparks) {
    s.life -= dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.vx *= drag;
    s.vy *= drag;
  }
  const slow = 0.975 ** (dt * 120);
  for (const s of fx.shards) {
    s.life -= dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.vx *= slow;
    s.vy = s.vy * slow + GRAVITY * dt;
    s.rot += s.vr * dt;
  }
  for (const t of fx.texts) {
    t.life -= dt;
    t.y -= 0.09 * dt;
  }
  for (const list of [fx.shocks, fx.flies, fx.marks]) for (const s of list) s.life -= dt;
  for (const key of ['sparks', 'shards', 'texts', 'shocks', 'flies', 'marks']) {
    if (fx[key].length && fx[key].some((s) => s.life <= 0)) fx[key] = fx[key].filter((s) => s.life > 0);
  }
  fx.flash = Math.max(0, fx.flash - dt * 1.2);
  if (fx.kickPower > 0) {
    fx.kickT += dt;
    fx.kickPower *= Math.exp(-8 * dt);
    if (fx.kickPower < 0.01 || fx.reduced) fx.kickPower = 0;
    fx.kick.x = fx.kickPower * 13 * Math.sin(fx.kickT * 61 + 0.9);
    fx.kick.y = fx.kickPower * 16 * Math.cos(fx.kickT * 47);
  }
}

export function clearFx(fx) {
  for (const key of ['sparks', 'texts', 'trail', 'shards', 'shocks', 'flies', 'marks']) fx[key].length = 0;
  fx.flash = 0;
  fx.kickPower = 0;
  fx.kick.x = 0;
  fx.kick.y = 0;
}

export function drawFx(ctx, fx, view) {
  const X = (x) => view.ox + x * view.s;
  const Y = (y) => view.oy + y * view.s;
  ctx.save();
  for (const s of fx.shocks) {
    const k = 1 - s.life / s.max;
    const e = 1 - (1 - k) ** 3;
    ctx.globalAlpha = (1 - k) ** 1.7;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = Math.max(1.5, s.size * 0.12 * (1 - k) ** 1.4 * view.s);
    ctx.beginPath();
    ctx.arc(X(s.x), Y(s.y), (s.from + (s.size - s.from) * e) * view.s, 0, TAU);
    ctx.stroke();
    if (k < 0.3 && s.size < 0.25) glow(ctx, X(s.x), Y(s.y), s.size * 1.1 * view.s, s.color, 0.8 * (1 - k / 0.3));
  }
  for (const s of fx.shards) {
    ctx.globalAlpha = clamp((s.life / s.max) * 2.2);
    ctx.fillStyle = s.color;
    const c = Math.cos(s.rot) * view.s;
    const d = Math.sin(s.rot) * view.s;
    const px = X(s.x);
    const py = Y(s.y);
    ctx.beginPath();
    ctx.moveTo(px + s.a * c, py + s.a * d);
    ctx.lineTo(px + s.skew * c - s.b * d, py + s.skew * d + s.b * c);
    ctx.lineTo(px - s.a * 0.8 * c, py - s.a * 0.8 * d);
    ctx.lineTo(px + s.b * d, py - s.b * c);
    ctx.closePath();
    ctx.fill();
  }
  // Sparks are short streaks, not dots.
  ctx.lineCap = 'round';
  for (const s of fx.sparks) {
    ctx.globalAlpha = Math.max(0, s.life / s.max);
    ctx.strokeStyle = s.color;
    ctx.lineWidth = Math.max(1.5, s.r * 1.5 * view.s);
    ctx.beginPath();
    ctx.moveTo(X(s.x), Y(s.y));
    ctx.lineTo(X(s.x - s.vx * 0.045), Y(s.y - s.vy * 0.045));
    ctx.stroke();
  }
  for (const m of fx.marks) {
    const k = m.life / m.max;
    const r = 0.026 * (1 + 0.5 * (k > 0.8 ? (k - 0.8) / 0.2 : 0)) * view.s;
    const x = X(m.x);
    const y = Y(m.y);
    ctx.globalAlpha = clamp(k * 2.5);
    for (const [color, width] of [[COLOR.ink, 0.017], [m.color, 0.009]]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2, width * view.s);
      ctx.beginPath();
      ctx.moveTo(x - r, y - r);
      ctx.lineTo(x + r, y + r);
      ctx.moveTo(x + r, y - r);
      ctx.lineTo(x - r, y + r);
      ctx.stroke();
    }
  }
  for (const t of fx.texts) {
    const k = t.life / t.max;
    ctx.globalAlpha = Math.min(1, k * 2.2);
    const punch = fx.reduced ? 1 : 1 + 0.35 * clamp((k - 0.85) / 0.15);
    drawText(ctx, t.text, X(t.x), Y(t.y), Math.max(14, t.size * view.s * punch), { color: t.color, halo: 0.75, weight: 900 });
  }
  const goal = fx.flyTo || { x: ctx.canvas.clientWidth ? ctx.canvas.clientWidth - 90 : view.ox + view.s, y: 40 };
  for (const f of fx.flies) {
    const k = 1 - f.life / f.max;
    const go = fx.reduced ? 0 : clamp((k - 0.3) / 0.7) ** 2.2;
    const rise = Math.min(1, k / 0.3);
    const x0 = X(f.x);
    const y0 = Y(f.y) - (0.03 + 0.035 * (1 - (1 - rise) ** 2)) * view.s;
    const x = x0 + (goal.x - x0) * go;
    const y = y0 + (goal.y - y0) * go;
    ctx.globalAlpha = k > 0.8 ? (1 - k) / 0.2 : 1;
    const px = Math.max(15, 0.042 * view.s) * (1 - 0.3 * go) * (fx.reduced ? 1 : 1 + 0.4 * clamp(1 - k / 0.1));
    drawText(ctx, f.text, x, y, px, { color: f.color, halo: 0.8, weight: 900 });
  }
  ctx.restore();
}
