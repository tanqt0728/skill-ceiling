// Canvas drawing for the five drills. Reads drill state, never changes it.
// Shapes carry meaning as well as colour (circle = go, diamond = fake, tick
// and cross marks), so the game does not depend on colour vision.

import { clamp, TAU } from '../util.js';
import { COLOR, font, withAlpha } from './theme.js';

const X = (v, x) => v.ox + x * v.s;
const Y = (v, y) => v.oy + y * v.s;

function label(ctx, v, text, x, y, size, color = COLOR.paper, weight = 800) {
  ctx.font = font(size * v.s, weight);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, X(v, x), Y(v, y));
}

function ring(ctx, v, x, y, r, color, width = 0.008) {
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, width * v.s);
  ctx.beginPath();
  ctx.arc(X(v, x), Y(v, y), Math.max(0, r * v.s), 0, TAU);
  ctx.stroke();
}

function disc(ctx, v, x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(X(v, x), Y(v, y), Math.max(0, r * v.s), 0, TAU);
  ctx.fill();
}

function glow(ctx, v, x, y, r, color, alpha = 0.5) {
  const g = ctx.createRadialGradient(X(v, x), Y(v, y), 0, X(v, x), Y(v, y), r * v.s);
  g.addColorStop(0, withAlpha(color, alpha));
  g.addColorStop(1, withAlpha(color, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(X(v, x), Y(v, y), r * v.s, 0, TAU);
  ctx.fill();
}

function tick(ctx, v, x, y, r, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, 0.012 * v.s);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(X(v, x - r * 0.5), Y(v, y));
  ctx.lineTo(X(v, x - r * 0.1), Y(v, y + r * 0.4));
  ctx.lineTo(X(v, x + r * 0.55), Y(v, y - r * 0.4));
  ctx.stroke();
}

function cross(ctx, v, x, y, r, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, 0.012 * v.s);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(X(v, x - r * 0.42), Y(v, y - r * 0.42));
  ctx.lineTo(X(v, x + r * 0.42), Y(v, y + r * 0.42));
  ctx.moveTo(X(v, x + r * 0.42), Y(v, y - r * 0.42));
  ctx.lineTo(X(v, x - r * 0.42), Y(v, y + r * 0.42));
  ctx.stroke();
}

function pips(ctx, v, cx, y, items) {
  const gap = 0.05;
  const x0 = cx - ((items.length - 1) * gap) / 2;
  items.forEach((it, i) => {
    const x = x0 + i * gap;
    if (it === 'hit') disc(ctx, v, x, y, 0.012, COLOR.mint);
    else if (it === 'bad') cross(ctx, v, x, y, 0.024, COLOR.coral);
    else ring(ctx, v, x, y, 0.011, COLOR.dim, 0.004);
  });
}

/** Corner brackets that mark the play area. */
export function drawArenaFrame(ctx, v, arena) {
  const len = 0.05;
  ctx.strokeStyle = COLOR.faint;
  ctx.lineWidth = Math.max(1.5, 0.004 * v.s);
  ctx.lineCap = 'round';
  const corners = [[0, 0, 1, 1], [arena.w, 0, -1, 1], [0, arena.h, 1, -1], [arena.w, arena.h, -1, -1]];
  for (const [x, y, dx, dy] of corners) {
    ctx.beginPath();
    ctx.moveTo(X(v, x + dx * len), Y(v, y));
    ctx.lineTo(X(v, x), Y(v, y));
    ctx.lineTo(X(v, x), Y(v, y + dy * len));
    ctx.stroke();
  }
}

function drawReact(ctx, s, v, time) {
  const cx = s.arena.w / 2;
  const cy = s.arena.h / 2;
  const R = 0.2;
  if (s.phase === 'go') {
    glow(ctx, v, cx, cy, R * 2.1, COLOR.mint, 0.5);
    disc(ctx, v, cx, cy, R, COLOR.mint);
    label(ctx, v, 'GO', cx, cy, 0.13, COLOR.ink);
  } else if (s.phase === 'wait' && s.decoyOn) {
    // Fake signal: a diamond, never a filled circle.
    ctx.strokeStyle = COLOR.coral;
    ctx.lineWidth = Math.max(2, 0.014 * v.s);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(X(v, cx), Y(v, cy - R));
    ctx.lineTo(X(v, cx + R), Y(v, cy));
    ctx.lineTo(X(v, cx), Y(v, cy + R));
    ctx.lineTo(X(v, cx - R), Y(v, cy));
    ctx.closePath();
    ctx.stroke();
    label(ctx, v, 'FAKE', cx, cy, 0.07, COLOR.coral);
  } else if (s.phase === 'wait') {
    const breathe = 1 + 0.03 * Math.sin(time * 3);
    ring(ctx, v, cx, cy, R * breathe, COLOR.dim, 0.01);
    label(ctx, v, 'WAIT', cx, cy, 0.06, COLOR.dim, 700);
  } else if (s.phase === 'feedback') {
    const last = s.results[s.results.length - 1];
    if (last && last.outcome === 'hit') {
      ring(ctx, v, cx, cy, R, COLOR.mint, 0.012);
      label(ctx, v, `${Math.round(last.rt * 1000)}`, cx, cy - 0.015, 0.12, COLOR.paper);
      label(ctx, v, 'ms', cx, cy + 0.085, 0.045, COLOR.mint, 700);
    } else if (last) {
      ring(ctx, v, cx, cy, R, COLOR.coral, 0.012);
      const text = { early: 'TOO EARLY', fake: 'FAKE!', slow: 'TOO SLOW' }[last.outcome];
      label(ctx, v, text, cx, cy, 0.055, COLOR.coral);
    }
  }
  const marks = [];
  for (let i = 0; i < s.cfg.trials; i++) {
    const r = s.results[i];
    marks.push(!r ? 'todo' : r.outcome === 'hit' ? 'hit' : 'bad');
  }
  pips(ctx, v, cx, cy + R + 0.1, marks);
}

function drawFlick(ctx, s, v) {
  const t = s.target;
  const age = s.t - t.born;
  const pop = clamp(age / 0.07);
  const r = t.r * (0.6 + 0.4 * pop);
  const left = clamp(1 - age / s.cfg.life);
  glow(ctx, v, t.x, t.y, r * 2.4, COLOR.amber, 0.35);
  disc(ctx, v, t.x, t.y, r, withAlpha(COLOR.ink, 0.55));
  ring(ctx, v, t.x, t.y, r, COLOR.paper, 0.007);
  disc(ctx, v, t.x, t.y, r * 0.52, COLOR.amber);
  disc(ctx, v, t.x, t.y, r * 0.14, COLOR.ink);
  // Remaining life, as an arc around the target.
  ctx.strokeStyle = left > 0.35 ? COLOR.mint : COLOR.coral;
  ctx.lineWidth = Math.max(2, 0.008 * v.s);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(X(v, t.x), Y(v, t.y), (r + 0.018) * v.s, -TAU / 4, -TAU / 4 + TAU * left);
  ctx.stroke();
  label(ctx, v, `${s.hits} HIT${s.hits === 1 ? '' : 'S'}`, s.arena.w / 2, 0.055, 0.045, COLOR.dim, 700);
  if (s.streak >= 3) label(ctx, v, `STREAK ${s.streak}`, s.arena.w / 2, 0.11, 0.035, COLOR.mint, 700);
}

function drawTrack(ctx, s, v, time, fx) {
  const o = s.orb;
  const color = s.on ? COLOR.mint : COLOR.amber;
  fx.trail.push({ x: o.x, y: o.y });
  if (fx.trail.length > 22) fx.trail.shift();
  fx.trail.forEach((p, i) => {
    ctx.globalAlpha = (i / fx.trail.length) * 0.22;
    disc(ctx, v, p.x, p.y, o.r * (0.35 + (0.5 * i) / fx.trail.length), color);
  });
  ctx.globalAlpha = 1;
  glow(ctx, v, o.x, o.y, o.r * 2.6, color, s.on ? 0.55 : 0.3);
  disc(ctx, v, o.x, o.y, o.r, withAlpha(color, s.on ? 0.9 : 0.28));
  ring(ctx, v, o.x, o.y, o.r, color, 0.008);
  if (s.on) ring(ctx, v, o.x, o.y, o.r * (1.25 + 0.08 * Math.sin(time * 14)), withAlpha(COLOR.mint, 0.5), 0.004);
  disc(ctx, v, o.x, o.y, o.r * 0.14, s.on ? COLOR.ink : COLOR.paper);
  const share = s.countTime > 0 ? Math.round((100 * s.onTime) / s.countTime) : 0;
  label(ctx, v, s.t <= s.cfg.grace ? 'GET ON IT' : `${share}%`, s.arena.w / 2, 0.07, 0.055, s.on ? COLOR.mint : COLOR.dim);
}

function drawAware(ctx, s, v, time) {
  const r = s.cfg.r;
  const cx = s.arena.w / 2;
  for (const d of s.dots) {
    const lit = d.marked && (s.phase === 'mark' || s.phase === 'reveal');
    if (lit) {
      glow(ctx, v, d.x, d.y, r * 2.6, COLOR.amber, 0.5);
      disc(ctx, v, d.x, d.y, r, s.phase === 'mark' ? COLOR.amber : withAlpha(COLOR.amber, 0.35));
      ring(ctx, v, d.x, d.y, r * (1.35 + 0.12 * Math.sin(time * 10)), COLOR.amber, 0.006);
    } else {
      disc(ctx, v, d.x, d.y, r, 'rgba(245, 247, 255, 0.8)');
      ring(ctx, v, d.x, d.y, r, 'rgba(10, 15, 42, 0.35)', 0.004);
    }
    if (d.picked) {
      const good = d.marked;
      disc(ctx, v, d.x, d.y, r, good ? COLOR.mint : COLOR.coral);
      (good ? tick : cross)(ctx, v, d.x, d.y, r * 1.1, COLOR.ink);
    }
  }
  const left = s.need - s.picks;
  const text = {
    mark: s.need === 1 ? 'REMEMBER THIS ONE' : `REMEMBER THESE ${s.need}`,
    shuffle: 'KEEP YOUR EYES ON THEM',
    pick: left === 1 ? 'PICK 1' : `PICK ${left}`,
    reveal: '',
  }[s.phase];
  if (text) label(ctx, v, text, cx, 0.06, 0.045, s.phase === 'pick' ? COLOR.mint : COLOR.paper, 700);
  if (s.phase === 'pick') {
    // Time left to answer.
    const k = clamp(1 - s.phaseT / s.cfg.pick);
    ctx.fillStyle = COLOR.faint;
    ctx.fillRect(X(v, cx - 0.15), Y(v, 0.105), 0.3 * v.s, Math.max(2, 0.008 * v.s));
    ctx.fillStyle = COLOR.mint;
    ctx.fillRect(X(v, cx - 0.15), Y(v, 0.105), 0.3 * v.s * k, Math.max(2, 0.008 * v.s));
  }
  const marks = s.cfg.rounds.map((_, i) => (i < s.round || (i === s.round && s.phase === 'reveal') ? 'hit' : 'todo'));
  pips(ctx, v, cx, 0.15, marks);
}

function drawTiming(ctx, s, v, time, fx) {
  const cx = s.arena.w / 2;
  const cy = s.arena.h / 2;
  const R = 0.3;
  ring(ctx, v, cx, cy, R, COLOR.faint, 0.03);
  // The window.
  ctx.lineCap = 'butt';
  ctx.strokeStyle = COLOR.amber;
  ctx.lineWidth = 0.05 * v.s;
  ctx.beginPath();
  ctx.arc(X(v, cx), Y(v, cy), R * v.s, s.phi - s.hw, s.phi + s.hw);
  ctx.stroke();
  // Its dead centre.
  ctx.strokeStyle = COLOR.ink;
  ctx.lineWidth = Math.max(2, 0.006 * v.s);
  ctx.beginPath();
  ctx.moveTo(X(v, cx + Math.cos(s.phi) * (R - 0.025)), Y(v, cy + Math.sin(s.phi) * (R - 0.025)));
  ctx.lineTo(X(v, cx + Math.cos(s.phi) * (R + 0.025)), Y(v, cy + Math.sin(s.phi) * (R + 0.025)));
  ctx.stroke();
  // Marker with a short tail.
  for (let i = 8; i >= 1; i--) {
    const a = s.theta - s.dir * i * 0.045;
    ctx.globalAlpha = 0.5 * (1 - i / 9);
    disc(ctx, v, cx + Math.cos(a) * R, cy + Math.sin(a) * R, 0.026, COLOR.paper);
  }
  ctx.globalAlpha = 1;
  const mx = cx + Math.cos(s.theta) * R;
  const my = cy + Math.sin(s.theta) * R;
  glow(ctx, v, mx, my, 0.09, COLOR.paper, 0.5);
  disc(ctx, v, mx, my, 0.034, COLOR.paper);
  ring(ctx, v, mx, my, 0.034, COLOR.ink, 0.005);
  label(ctx, v, `${s.hits}`, cx, cy - 0.01, 0.15, COLOR.paper);
  label(ctx, v, s.streak >= 2 ? `STREAK ${s.streak}` : 'ON TIME', cx, cy + 0.1, 0.035, s.streak >= 2 ? COLOR.mint : COLOR.dim, 700);
  if (fx.flash > 0) ring(ctx, v, cx, cy, R + 0.05 + (0.25 - fx.flash) * 0.2, withAlpha(fx.flashColor, fx.flash * 2.5), 0.01);
}

const DRAW = { react: drawReact, flick: drawFlick, track: drawTrack, aware: drawAware, timing: drawTiming };

export function drawDrill(ctx, drill, view, time, fx) {
  if (!drill) return;
  ctx.save();
  drawArenaFrame(ctx, view, drill.arena);
  DRAW[drill.id](ctx, drill, view, time, fx);
  ctx.restore();
}

/** Crosshair for keyboard players and for the demo bot. */
export function drawCursor(ctx, view, x, y, color = COLOR.paper) {
  const px = X(view, x);
  const py = Y(view, y);
  const r = Math.max(9, 0.022 * view.s);
  ctx.save();
  ctx.strokeStyle = COLOR.ink;
  ctx.lineWidth = Math.max(4, 0.009 * view.s);
  for (let pass = 0; pass < 2; pass++) {
    ctx.beginPath();
    ctx.arc(px, py, r * 0.55, 0, TAU);
    ctx.moveTo(px - r * 1.3, py); ctx.lineTo(px - r * 0.55, py);
    ctx.moveTo(px + r * 0.55, py); ctx.lineTo(px + r * 1.3, py);
    ctx.moveTo(px, py - r * 1.3); ctx.lineTo(px, py - r * 0.55);
    ctx.moveTo(px, py + r * 0.55); ctx.lineTo(px, py + r * 1.3);
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, 0.0045 * view.s);
  }
  ctx.restore();
}
