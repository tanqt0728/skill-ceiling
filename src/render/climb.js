// The race: a live window on the climb with both gliders, the rank ceilings
// and the gap. A tall area becomes a tower, a wide one becomes a race strip
// (used on phones). Also draws the moment a ceiling breaks.

import { clamp } from '../util.js';
import { RANKS, MAX_CEILING, formatMeters } from '../scoring.js';
import { createLead, updateLead } from '../rival.js';
import { METERS_PER_SCREEN } from './sky.js';
import { COLOR, drawGlider, drawText, font, glow, rrect, sprite, withAlpha } from './theme.js';

const FLASH = 1.6; // seconds an overtake lights up the tower
const PASS_TIME = 1.25; // seconds the plate "YOU PASSED KAI" stays
const BREAK_TIME = 1.35; // seconds of falling shards
const NAME_HOLD = 0.7; // seconds the big rank name stays at full strength
const NAME_FADE = 0.3;

export function createClimb() {
  const c = {};
  resetClimb(c);
  return c;
}

export function resetClimb(c) {
  c.altitude = 0; // smoothed, meters; pass this to drawSky as well
  c.goal = 0;
  c.rival = null; // smoothed, or null when nobody races
  c.gap = 0;
  c.vel = 0; // meters per second, smoothed
  c.rivalVel = 0;
  c.peak = 0;
  c.span = 1800; // meters shown in the strip
  c.t = 0; // seconds of this race
  c.front = createLead();
  c.lead = 0; // 1 player, -1 rival, 0 not decided yet
  c.pass = null; // { lead, t }: the plate of the last overtake
  c.flash = 0;
  c.flashLead = 0;
  c.reduced = false;
  c.breaks = [];
  c.bump = 0; // jumps to 1 when a ceiling breaks
  c.cx = null; // middle of the free part of the screen, set by drawClimb
}

/**
 * Moves the race on by dt seconds.
 * @param {Object} c from createClimb()
 * @param {{altitude: number, rivalAltitude?: (number|null), dt: number, reduced?: boolean}} now the true heights of this moment, in meters
 * @returns {('overtake'|'overtaken'|null)} set in the step where a change of the lead is called out
 */
export function updateClimb(c, { altitude, rivalAltitude = null, dt, reduced = false }) {
  c.goal = clamp(altitude || 0, 0, MAX_CEILING);
  c.reduced = reduced;
  const k = 1 - Math.exp(-7 * dt);
  const before = c.altitude;
  c.altitude += (c.goal - c.altitude) * k;
  if (Math.abs(c.goal - c.altitude) < 0.5) c.altitude = c.goal;
  const ease = 1 - Math.exp(-9 * dt);
  if (dt > 0) c.vel += ((c.altitude - before) / dt - c.vel) * ease;
  c.peak = Math.max(c.peak, c.altitude);
  c.bump = Math.max(0, c.bump - dt * 2.5);
  c.flash = Math.max(0, c.flash - dt);
  c.t += dt;
  for (const b of c.breaks) b.t += dt;
  if (c.pass && !ceilingNews(c)) c.pass.t += dt; // one piece of news at a time
  if (c.pass && c.pass.t > PASS_TIME) c.pass = null;
  if (c.breaks.length && c.breaks[0].t > BREAK_TIME + 0.2) c.breaks = c.breaks.filter((b) => b.t <= BREAK_TIME + 0.2);
  let event = null;
  if (rivalAltitude == null) {
    c.rival = null;
    c.gap = 0;
    c.lead = 0;
  } else {
    const was = c.rival == null ? rivalAltitude : c.rival;
    c.rival = was + (clamp(rivalAltitude, 0, MAX_CEILING) - was) * k;
    if (dt > 0) c.rivalVel += ((c.rival - was) / dt - c.rivalVel) * ease;
    c.gap = c.altitude - c.rival;
    const passed = updateLead(c.front, c.gap, c.t);
    c.lead = c.front.lead;
    if (passed) {
      event = passed > 0 ? 'overtake' : 'overtaken';
      c.flash = FLASH;
      c.flashLead = passed;
      c.pass = { lead: passed, t: 0 };
    }
  }
  const want = clamp(Math.abs(c.gap) * 2.3 + 700, 1700, 4600);
  c.span += (want - c.span) * (1 - Math.exp(-2.2 * dt));
  return event;
}

/** True while the name of a broken ceiling is on the screen. */
export const ceilingNews = (c) => c.breaks.length > 0 && c.breaks[c.breaks.length - 1].t < NAME_HOLD + NAME_FADE;

/** Starts the crack of one rank line. Call it once per line and run. */
export function breakCeiling(c, rank) {
  const pieces = [];
  const n = 30;
  for (let i = 0; i < n; i++) {
    const x = (i + 0.15 + Math.random() * 0.7) / n;
    const near = 1 - Math.min(1, Math.abs(x - 0.5) * 1.9);
    const w = (0.6 + Math.random() * 0.8) / n;
    pieces.push({
      x, w, h: 0.012 + Math.random() * 0.026,
      cut: Math.random() * 0.7 - 0.35,
      vx: (x - 0.5) * (0.25 + Math.random() * 0.4),
      vy: -(0.1 + 0.5 * near) * (0.5 + Math.random() * 0.8),
      vr: (Math.random() - 0.5) * 9,
      wait: Math.abs(x - 0.5) * 0.24, // the crack runs outward from the middle
      tone: (i >> 1) % 4, odd: i % 2 === 1,
    });
  }
  // A jagged line and a few side cracks, in shares of the screen.
  const crack = [];
  for (let i = 0; i <= 44; i++) crack.push([(i + (Math.random() - 0.5) * 0.8) / 44, (i % 2 ? 1 : -1) * (0.002 + Math.random() * 0.012)]);
  const forks = [];
  for (let i = 0; i < 12; i++) {
    const at = Math.floor(3 + Math.random() * 38);
    const up = Math.random() < 0.5 ? -1 : 1;
    const dx = (Math.random() - 0.5) * 0.02;
    forks.push([at, dx, up * (0.012 + Math.random() * 0.02), dx * 2.6, up * (0.03 + Math.random() * 0.045)]);
  }
  c.breaks.push({ rank, t: 0, pieces, crack, forks });
  if (c.breaks.length > 3) c.breaks.shift();
  c.bump = 1;
}

const GLASS = ['#ffffff', '#c9dcff', '#8fb4ff', '#eaf2ff'];

/**
 * The breaking ceiling. Draw it after the sky and before the drill.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w
 * @param {number} h
 * @param {object} c from createClimb()
 * @param {number} time
 * @param {boolean} [reduced] only a flash of the line and the name
 * @param {boolean} [named] write the name of the rank into the break
 */
export function drawCeilingBreak(ctx, w, h, c, time, reduced = c.reduced, named = true) {
  if (!c.breaks.length) return;
  const ppm = h / METERS_PER_SCREEN;
  const tall = w < h; // a narrow screen gets fewer, wider pieces
  const forkH = tall ? w * 0.9 : h;
  ctx.save();
  for (const b of c.breaks) {
    const t = b.t;
    const y = clamp(h * 0.5 - (b.rank.min - c.altitude) * ppm, h * 0.2, h * 1.1);
    if (!reduced) {
      // Light that shoots through the hole.
      const beam = clamp(1 - t / 0.5);
      glow(ctx, w * 0.5, y, h * (0.35 + 0.5 * t), COLOR.amberLight, 0.75 * beam);
      ctx.globalAlpha = 0.9 * clamp(1 - t / 0.28);
      ctx.fillStyle = COLOR.paper;
      const thick = h * 0.014 * clamp(1 - t / 0.28);
      ctx.fillRect(0, y - thick / 2, w, thick);
      // The crack.
      const reach = clamp(t / 0.16);
      ctx.globalAlpha = clamp(1 - (t - 0.2) / 0.5);
      ctx.lineJoin = 'bevel';
      const inside = (u) => Math.abs(u - 0.5) * 2 <= reach;
      for (const [color, width] of [['rgba(10, 15, 42, 0.75)', 0.0062], [COLOR.paper, 0.0028]]) {
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1.5, width * h);
        ctx.beginPath();
        let on = false;
        for (let i = 0; i < b.crack.length; i += tall ? 3 : 1) {
          const [u, dy] = b.crack[i];
          if (!inside(u)) { on = false; continue; }
          if (on) ctx.lineTo(u * w, y + dy * h);
          else ctx.moveTo(u * w, y + dy * h);
          on = true;
        }
        for (const [from, x1, y1, x2, y2] of b.forks) {
          const at = tall ? from - (from % 3) : from;
          if (tall && from % 2) continue;
          const [u, dy] = b.crack[at];
          if (!inside(u)) continue;
          ctx.moveTo(u * w, y + dy * h);
          ctx.lineTo((u + x1) * w, y + dy * h + y1 * forkH);
          ctx.lineTo((u + x2) * w, y + dy * h + y2 * forkH);
        }
        ctx.stroke();
      }
      // The slab in pieces.
      for (const p of b.pieces) {
        const q = t - p.wait;
        if (q < 0 || (tall && p.odd)) continue;
        const px = (p.x + p.vx * q) * w;
        const py = y + (p.vy * q + 1.15 * q * q) * h;
        if (py > h + 60) continue;
        const a = p.vr * q;
        const hw = ((p.w * w) / 2) * (tall ? 2 : 1);
        const hh = p.h * forkH;
        ctx.globalAlpha = 0.95 * clamp((BREAK_TIME - t) / 0.55);
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(a);
        ctx.fillStyle = GLASS[p.tone];
        ctx.beginPath();
        ctx.moveTo(-hw, -hh * 0.5);
        ctx.lineTo(hw * (0.5 + p.cut), -hh * 0.7);
        ctx.lineTo(hw, hh * 0.35);
        ctx.lineTo(-hw * (0.4 - p.cut), hh * 0.8);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(42, 78, 170, 0.5)';
        ctx.beginPath();
        ctx.moveTo(hw, hh * 0.35);
        ctx.lineTo(-hw * (0.4 - p.cut), hh * 0.8);
        ctx.lineTo(-hw * 0.1, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    } else {
      ctx.globalAlpha = 0.8 * clamp(1 - t / 0.6);
      ctx.fillStyle = COLOR.paper;
      ctx.fillRect(0, y - 3, w, 6);
    }
    if (named) drawRankName(ctx, w, h, b, reduced, c.cx ?? w / 2);
  }
  ctx.restore();
}

/**
 * The news of a broken ceiling as one plate, for drills whose dial or scope
 * would hide the big name. Draw it last; y is its middle in pixels.
 */
export function drawCeilingPlate(ctx, w, h, c, y, reduced = c.reduced) {
  const b = c.breaks[c.breaks.length - 1];
  if (b) drawPlate(ctx, w, h, `${b.rank.name.toUpperCase()} BROKEN \u00b7 ${formatMeters(b.rank.min)}`, COLOR.amber, c.cx ?? w / 2, y, b.t, NAME_HOLD + NAME_FADE, reduced);
}

/**
 * The news that the lead has changed. It stands right under the bar at the
 * top, away from everything a player aims at. Draw it before the drill, except
 * where the drill itself draws something in that place. name is the rival's tag.
 */
export function drawPassPlate(ctx, w, h, c, name, y, reduced = c.reduced) {
  if (!c.pass || ceilingNews(c)) return;
  const { lead, t } = c.pass;
  const color = lead > 0 ? COLOR.mint : COLOR.coral;
  const cx = c.cx ?? w / 2;
  if (!reduced) glow(ctx, cx, y, Math.min(w, h) * 0.42, color, 0.55 * clamp(1 - t / 0.7));
  drawPlate(ctx, w, h, lead > 0 ? `YOU PASSED ${name}` : `${name} PASSED YOU`, color, cx, y, t, PASS_TIME, reduced);
}

function drawPlate(ctx, w, h, text, color, cx, y, t, life, reduced) {
  if (t > life) return;
  const px = Math.min(h * 0.04, w * 0.072, (w * 0.86) / (text.length * 0.72));
  ctx.save();
  ctx.globalAlpha = clamp(t / 0.05) * clamp((life - t) / NAME_FADE);
  ctx.translate(cx, y);
  if (!reduced) ctx.scale(1 + 0.35 * (1 - clamp(t / 0.11)) ** 2, 1 + 0.35 * (1 - clamp(t / 0.11)) ** 2);
  ctx.font = font(px, 900);
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${(px * 0.05).toFixed(1)}px`;
  const half = ctx.measureText(text).width / 2 + px * 0.8;
  const skew = px * 0.32;
  ctx.beginPath();
  ctx.moveTo(-half + skew, -px * 0.78);
  ctx.lineTo(half + skew, -px * 0.78);
  ctx.lineTo(half - skew, px * 0.78);
  ctx.lineTo(-half - skew, px * 0.78);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineWidth = px * 0.2;
  ctx.strokeStyle = COLOR.ink;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fill();
  drawText(ctx, text, 0, px * 0.05, px, { color: COLOR.ink, weight: 900, spacing: 0.05 });
  ctx.restore();
}

function drawRankName(ctx, w, h, b, reduced, cx) {
  const t = b.t;
  if (t > NAME_HOLD + NAME_FADE) return;
  const name = b.rank.name.toUpperCase();
  const base = Math.min(h * 0.14, (w * 0.84) / (name.length * 0.76));
  const punch = reduced ? 1 : 1 + 0.5 * (1 - clamp(t / 0.11)) ** 2;
  const y = h * (w < h ? 0.36 : 0.31) - (reduced ? 0 : t * h * 0.012);
  ctx.globalAlpha = clamp(t / 0.05) * clamp((NAME_HOLD + NAME_FADE - t) / NAME_FADE);
  drawText(ctx, name, cx + base * 0.02, y, base * punch, { weight: 900, spacing: 0.04, halo: 0.6 });
  // A small plate under the name.
  const small = Math.max(14, base * 0.23);
  const line = `CEILING BROKEN · ${formatMeters(b.rank.min)}`;
  ctx.font = font(small, 800);
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${(small * 0.06).toFixed(1)}px`;
  const half = ctx.measureText(line).width / 2 + small * 1.1;
  const by = y + base * 0.8;
  const skew = small * 0.45;
  ctx.fillStyle = COLOR.amber;
  ctx.beginPath();
  ctx.moveTo(cx - half + skew, by - small * 0.85);
  ctx.lineTo(cx + half + skew, by - small * 0.85);
  ctx.lineTo(cx + half - skew, by + small * 0.85);
  ctx.lineTo(cx - half - skew, by + small * 0.85);
  ctx.closePath();
  ctx.fill();
  drawText(ctx, line, cx, by + small * 0.04, small, { color: COLOR.ink, weight: 800, spacing: 0.06 });
}

// ---------- the race itself ----------

/**
 * Where the race and the drill go in a window. Pure geometry, for the page.
 * @param {number} w window width
 * @param {number} h window height
 * @param {number} hud height of the bar at the top
 * @returns {{stage: {x: number, y: number, w: number, h: number}, rect: {x: number, y: number, w: number, h: number}, compact: boolean}}
 */
export function climbLayout(w, h, hud) {
  const pad = Math.round(Math.min(w, h) * 0.03);
  const y = hud + pad * 0.5;
  if (w >= h * 1.15) {
    const tw = Math.round(clamp(w * 0.146, 112, 360));
    const rect = { x: w - tw - pad * 0.6, y, w: tw, h: h - y - pad };
    return { rect, stage: { x: pad, y, w: rect.x - pad * 1.6, h: h - y - pad }, compact: tw < 140 };
  }
  const th = Math.round(clamp(h * 0.088, 62, 104));
  const rect = { x: pad, y: hud + 4, w: w - pad * 2, h: th };
  const top = rect.y + th + pad * 0.6;
  return { rect, stage: { x: pad, y: top, w: w - pad * 2, h: h - top - pad }, compact: true };
}

const signed = (gap) => `${gap >= 0 ? '+' : '-'}${formatMeters(Math.round(Math.abs(gap) / 10) * 10)}`;

/**
 * Draws the race into `rect` (pixels).
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w
 * @param {number} h
 * @param {object} c from createClimb()
 * @param {object} o
 * @param {{x: number, y: number, w: number, h: number}} o.rect
 * @param {string} [o.rivalTag]
 * @param {boolean} [o.house] the rival is the HOUSE BOT
 * @param {boolean} [o.compact] less text
 * @param {number} [o.time]
 */
export function drawClimb(ctx, w, h, c, o) {
  if (!o || !o.rect) return;
  c.cx = o.rect.x > w * 0.6 ? o.rect.x / 2 : w / 2;
  ctx.save();
  if (o.rect.w > o.rect.h * 1.4) drawStrip(ctx, c, o);
  else drawTower(ctx, h, c, o);
  ctx.restore();
}

const rivalName = (o) => (o.house ? 'HOUSE BOT' : String(o.rivalTag || 'RIVAL'));

function panel(ctx, r, c) {
  const hot = c.flash > 0 ? c.flash / FLASH : 0;
  rrect(ctx, r.x, r.y, r.w, r.h, Math.min(16, r.w * 0.09, r.h * 0.2));
  ctx.fillStyle = 'rgba(8, 12, 38, 0.74)';
  ctx.fill();
  if (hot > 0) {
    ctx.fillStyle = withAlpha(c.flashLead > 0 ? COLOR.mint : COLOR.coral, 0.5 * hot);
    ctx.fill();
  }
  ctx.lineWidth = 1.5 + 4 * hot;
  ctx.strokeStyle = hot > 0 ? withAlpha(c.flashLead > 0 ? COLOR.mint : COLOR.coral, 0.35 + 0.65 * hot) : 'rgba(245, 247, 255, 0.2)';
  ctx.stroke();
}

const EVEN = 5; // meters; a smaller gap is shown as EVEN

// The gap, with an arrow that says the same thing as the color.
function drawGap(ctx, c, x, y, px, align) {
  const ahead = c.gap >= 0;
  const even = Math.abs(c.gap) < EVEN;
  const color = even ? COLOR.paper : ahead ? COLOR.mint : COLOR.coral;
  const text = even ? 'EVEN' : signed(c.gap);
  ctx.save();
  drawText(ctx, text, x, y, px, { color, weight: 900, align });
  const tw = ctx.measureText(text).width;
  if (!even) {
    const ax = align === 'center' ? x - tw / 2 - px * 0.52 : x + tw + px * 0.5;
    const s = px * 0.26 * (ahead ? 1 : -1);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(ax, y - s * 1.1);
    ctx.lineTo(ax + Math.abs(s) * 1.15, y + s * 0.9);
    ctx.lineTo(ax - Math.abs(s) * 1.15, y + s * 0.9);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  return tw;
}

const PLAYER = { light: COLOR.amberLight, main: COLOR.amber, dark: COLOR.amberDeep };
const RIVAL = { light: '#ffffff', main: '#dfe7ff', dark: '#97a7de' };

/** The shout after a pass. In a close race the lead can be gone again while it stands; then it gives way to the number. */
export function leadText(c, o) {
  if (c.flash > 0 && c.gap * c.flashLead >= EVEN) return c.flashLead > 0 ? 'YOU LEAD!' : `${rivalName(o)} LEADS`;
  return `VS ${rivalName(o)}`;
}

// The tower uses the scale of the sky: the same meters stand at the same height
// on the whole screen, so a ceiling is one line from the sky into the tower.
function drawTower(ctx, h, c, o) {
  const { rect: r, time = 0 } = o;
  const wide = r.w >= 140;
  const text = clamp(r.w * 0.072, 12, 24);
  const race = c.rival != null;
  const head = race ? clamp(r.w * 0.4, 58, 132) : 0;
  panel(ctx, r, c);

  // Header: who you race and by how much.
  if (race) {
    const label = leadText(c, o);
    const px = Math.min(text, (r.w * 0.88) / (label.length * 0.68));
    drawText(ctx, label, r.x + r.w / 2, r.y + head * 0.29, Math.max(12, px), { weight: 800, spacing: 0.05, color: c.flash > 0 ? COLOR.paper : COLOR.soft });
    drawGap(ctx, c, r.x + r.w / 2 + r.w * 0.05, r.y + head * 0.69, clamp(r.w * 0.142, 17, 48), 'center');
    ctx.fillStyle = 'rgba(245, 247, 255, 0.16)';
    ctx.fillRect(r.x + 1, r.y + head, r.w - 2, 1.5);
  }

  // The window on the climb.
  const top = r.y + head + 2;
  const hgt = r.h - head - 4;
  const ppm = h / METERS_PER_SCREEN;
  const yOf = (m) => h * 0.5 - (m - c.altitude) * ppm;
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x + 1, top, r.w - 2, hgt);
  ctx.clip();

  // Shaft: lighter where you are going.
  const shaft = sprite('shaft', 8, 256, 1, (g) => {
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, 'rgba(110, 150, 255, 0.3)');
    grad.addColorStop(0.55, 'rgba(80, 110, 220, 0.1)');
    grad.addColorStop(1, 'rgba(255, 171, 110, 0.12)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 8, 256);
  });
  ctx.drawImage(shaft, r.x, top, r.w, hgt);

  // Ticks every 100 m.
  const bottomM = c.altitude - (top + hgt - h * 0.5) / ppm;
  const topM = c.altitude + (h * 0.5 - top) / ppm;
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = COLOR.paper;
  for (let pass = 0; pass < 2; pass++) {
    ctx.globalAlpha = pass ? 0.6 : 0.26;
    ctx.beginPath();
    for (let m = Math.max(0, Math.ceil(bottomM / 100) * 100); m <= Math.min(MAX_CEILING, topM); m += 100) {
      const major = m % 500 === 0;
      if (major !== (pass === 1)) continue;
      const y = Math.round(yOf(m)) + 0.5;
      ctx.moveTo(r.x + r.w - 2, y);
      ctx.lineTo(r.x + r.w - (major ? 15 : 8), y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // The ground.
  const gy = yOf(0);
  if (gy < top + hgt + 4) {
    ctx.fillStyle = 'rgba(16, 19, 58, 0.45)';
    ctx.fillRect(r.x, gy, r.w, hgt);
    ctx.fillStyle = COLOR.steelLight;
    ctx.fillRect(r.x, gy, r.w, 2.5);
    ctx.globalAlpha = 0.75;
    drawText(ctx, 'START', r.x + r.w - 8, gy + text * 1.2, text * 0.9, { weight: 800, spacing: 0.1, align: 'right' });
    ctx.globalAlpha = 1;
  }

  // Two lanes on the left, rank names on the right.
  const px = r.x + r.w * (wide ? 0.19 : race ? 0.32 : 0.5);
  const rx = r.x + r.w * (wide ? 0.48 : 0.7);
  const size = clamp(r.w * 0.098, 9, 36);
  const py = yOf(c.altitude);
  const ry = race ? yOf(c.rival) : 0;

  // Trails first, then the ceilings over them, then the gliders.
  drawTrail(ctx, px, py + size, Math.min(top + hgt, gy), size, c.vel, time, c.reduced);
  if (race) {
    ctx.strokeStyle = 'rgba(245, 247, 255, 0.85)';
    ctx.lineWidth = Math.max(2, size * 0.24);
    ctx.lineCap = 'butt';
    ctx.setLineDash([size * 0.62, size * 0.55]);
    ctx.lineDashOffset = c.reduced ? 0 : -time * 16;
    ctx.beginPath();
    ctx.moveTo(rx, clamp(ry, top - 20, top + hgt + 20) + size);
    ctx.lineTo(rx, Math.min(top + hgt, gy));
    ctx.stroke();
    ctx.setLineDash([]);
  }

  const next = RANKS.find((k) => k.min > c.peak);
  for (const rank of RANKS) {
    if (!rank.min) continue;
    const y = Math.round(yOf(rank.min));
    if (y < top + 2 || y > top + hgt - 4) continue; // no half names at the edges
    drawCeiling(ctx, r, y, rank, { broken: rank.min <= c.peak, isNext: rank === next, text, wide, hole: px, size, top });
  }
  const crown = yOf(MAX_CEILING);
  if (crown > top - 10) {
    ctx.fillStyle = COLOR.amber;
    ctx.fillRect(r.x, crown - 3, r.w, 4);
    drawText(ctx, 'TOP 10,000', r.x + r.w - 7, crown + text * 1.1, text * 0.9, { color: COLOR.amber, weight: 900, align: 'right' });
  }

  // Bracket that shows the gap between the two.
  if (race && Math.abs(ry - py) > size * 2.4) {
    const mx = (px + rx) / 2;
    const y0 = clamp(py, top, top + hgt);
    const y1 = clamp(ry, top + 4, top + hgt - 4);
    ctx.strokeStyle = c.gap >= 0 ? COLOR.mint : COLOR.coral;
    ctx.globalAlpha = 0.75;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(mx - 5, y0); ctx.lineTo(mx + 5, y0);
    ctx.moveTo(mx, y0); ctx.lineTo(mx, y1);
    ctx.moveTo(mx - 5, y1); ctx.lineTo(mx + 5, y1);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  if (race) {
    const off = ry < top + size * 1.6 ? -1 : ry > top + hgt - size * 1.6 ? 1 : 0;
    const y = off ? (off < 0 ? top + size * 2 : top + hgt - size * 2) : ry;
    if (off) { // out of the picture: arrows say in which direction
      ctx.fillStyle = COLOR.paper;
      for (let i = 0; i < 3; i++) {
        const ax = rx + size * 1.75;
        const ay = y - off * size * (0.6 - i * 0.6); // one after the other, towards the rival
        ctx.globalAlpha = c.reduced ? 0.8 : 0.3 + 0.7 * Math.max(0, Math.sin(time * 5 - i * 1.1));
        ctx.beginPath();
        ctx.moveTo(ax - size * 0.45, ay - off * size * 0.2);
        ctx.lineTo(ax, ay + off * size * 0.25);
        ctx.lineTo(ax + size * 0.45, ay - off * size * 0.2);
        ctx.lineTo(ax, ay + off * size * 0.02);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    drawGlider(ctx, rx, y, size, { ...RIVAL, hollow: !!o.house, angle: off > 0 ? Math.PI : 0 });
    const fits = off <= 0 && y + size * 2.05 + text * 0.7 < top + hgt;
    if (wide) nameTag(ctx, o.house ? 'BOT' : rivalName(o), rx, y + size * (fits ? 2.05 : -1.75), text * 0.92, COLOR.paper, r); // above the glider when there is no room below
  }
  const lean = c.reduced ? 0 : Math.sin(time * 2.1) * 0.05;
  if (c.vel > 25 && !c.reduced) glow(ctx, px, py, size * 3.4, COLOR.amber, clamp(c.vel / 260) * 0.75);
  drawGlider(ctx, px, py, size * (1 + 0.22 * c.bump), { ...PLAYER, angle: lean });
  if (wide) nameTag(ctx, 'YOU', px, py + size * 2.05, text * 0.92, COLOR.amber, r);
  ctx.restore();
}

function nameTag(ctx, text, x, y, px, color, r) {
  const half = text.length * px * 0.36 + px * 0.42;
  const cx = clamp(x, r.x + half + 3, r.x + r.w - half - 3);
  rrect(ctx, cx - half, y - px * 0.72, half * 2, px * 1.44, px * 0.3);
  ctx.fillStyle = 'rgba(8, 12, 38, 0.88)';
  ctx.fill();
  drawText(ctx, text, cx, y + px * 0.04, px, { color, weight: 800, spacing: 0.04 });
}

function drawTrail(ctx, x, y, bottom, size, vel, time, reduced) {
  if (bottom <= y) return;
  const img = sprite('trail', 16, 256, 1, (g) => {
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, withAlpha(COLOR.amber, 0.95));
    grad.addColorStop(0.25, withAlpha(COLOR.amber, 0.5));
    grad.addColorStop(1, withAlpha(COLOR.amberDeep, 0.12));
    g.fillStyle = grad;
    g.fillRect(0, 0, 16, 256);
  });
  const tw = size * 0.52;
  ctx.drawImage(img, x - tw / 2, y, tw, bottom - y);
  const push = clamp(vel / 240);
  if (push > 0.05) {
    // The glider burns brighter while it rises.
    const len = size * (1 + 3.4 * push) * (reduced ? 1 : 1 + 0.16 * Math.sin(time * 46));
    ctx.fillStyle = COLOR.amberLight;
    ctx.beginPath();
    ctx.moveTo(x - size * 0.38, y - size * 0.4);
    ctx.quadraticCurveTo(x - size * 0.2, y + len * 0.5, x, y + len);
    ctx.quadraticCurveTo(x + size * 0.2, y + len * 0.5, x + size * 0.38, y - size * 0.4);
    ctx.closePath();
    ctx.fill();
  }
}

function drawCeiling(ctx, r, y, rank, o) {
  const x0 = r.x + 1;
  const x1 = r.x + r.w - 1;
  if (o.broken) {
    const gap = o.size * 1.5;
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = COLOR.steelEdge;
    ctx.beginPath();
    ctx.moveTo(x0, y - 2); ctx.lineTo(o.hole - gap, y - 2); ctx.lineTo(o.hole - gap - 6, y + 2); ctx.lineTo(x0, y + 2);
    ctx.moveTo(x1, y - 2); ctx.lineTo(o.hole + gap + 5, y - 2); ctx.lineTo(o.hole + gap, y + 2); ctx.lineTo(x1, y + 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  } else {
    // Hatching above the line: this is a ceiling.
    const high = o.isNext ? 9 : 6;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y - high, x1 - x0, high);
    ctx.clip();
    ctx.globalAlpha = o.isNext ? 0.6 : 0.3;
    ctx.strokeStyle = COLOR.paper;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = x0 - 12; x < x1; x += 9) { ctx.moveTo(x, y); ctx.lineTo(x + 11, y - 11); }
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = o.isNext ? COLOR.paper : 'rgba(245, 247, 255, 0.55)';
    ctx.fillRect(x0, y - 1, x1 - x0, o.isNext ? 3 : 2);
  }
  if (!o.wide) return;
  const name = rank.name.toUpperCase();
  const px = Math.max(12, Math.min(o.text * 0.96, (r.w * 0.55) / (name.length * 0.68)));
  const above = y - (o.broken ? 6 : o.isNext ? 13 : 10) - px * 0.5;
  ctx.globalAlpha = o.broken ? 0.7 : 1;
  drawText(ctx, name, r.x + r.w - 7, above - px * 0.6 < o.top ? y + px : above, px, { align: 'right', weight: 800, halo: 0.7 });
  ctx.globalAlpha = 1;
}

// ---------- the strip for phones: the same race lying on its side ----------

function drawStrip(ctx, c, o) {
  const { rect: r, time = 0 } = o;
  const race = c.rival != null;
  const px = clamp(r.h * 0.2, 13, 19);
  panel(ctx, r, c);
  const pad = 10;
  const row = r.y + r.h * 0.23;
  if (race) {
    drawGap(ctx, c, r.x + pad, row, px * 1.2, 'left');
    const label = leadText(c, o);
    drawText(ctx, label, r.x + r.w - pad, row, Math.max(12, px * 0.9), { align: 'right', weight: 800, color: c.flash > 0 ? COLOR.paper : COLOR.soft });
  } else {
    drawText(ctx, 'YOUR CLIMB', r.x + pad, row, Math.max(12, px * 0.9), { align: 'left', weight: 800, color: COLOR.soft });
  }
  const top = r.y + r.h * 0.42;
  const hgt = r.h * 0.58;
  const ppm = r.w / c.span;
  const center = clamp(c.altitude, c.span * 0.4, MAX_CEILING - c.span * 0.45);
  const xOf = (m) => r.x + r.w * 0.45 + (m - center) * ppm;
  ctx.save();
  rrect(ctx, r.x + 1, top, r.w - 2, hgt - 1, 8);
  ctx.clip();
  const lane = top + hgt * (race ? 0.22 : 0.36);
  const lane2 = top + hgt * 0.52;
  const size = clamp(r.h * 0.105, 7, 11);
  const next = RANKS.find((k) => k.min > c.peak);
  const small = clamp(r.h * 0.155, 12, 14);
  // Ticks along the bottom.
  ctx.strokeStyle = COLOR.paper;
  ctx.lineWidth = 1.2;
  ctx.globalAlpha = 0.3;
  ctx.beginPath();
  const from = Math.max(0, Math.ceil((center - (r.w * 0.45) / ppm) / 100) * 100);
  for (let m = from; m <= Math.min(MAX_CEILING, center + (r.w * 0.55) / ppm); m += 100) {
    const x = xOf(m);
    ctx.moveTo(x, r.y + r.h - 1);
    ctx.lineTo(x, r.y + r.h - (m % 500 === 0 ? 8 : 4));
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
  const x0 = xOf(0);
  if (x0 > r.x) {
    ctx.fillStyle = COLOR.steelLight;
    ctx.fillRect(x0 - 2.5, top, 2.5, hgt);
  }
  const start = Math.max(r.x, x0);
  const gx = xOf(c.altitude);
  if (gx - size > start) {
    ctx.fillStyle = withAlpha(COLOR.amber, 0.55);
    ctx.fillRect(start, lane - size * 0.22, gx - size - start, size * 0.44);
  }
  let rx = 0;
  if (race) {
    rx = clamp(xOf(c.rival), r.x + size * 1.5, r.x + r.w - size * 1.5);
    ctx.strokeStyle = 'rgba(245, 247, 255, 0.85)';
    ctx.lineWidth = Math.max(2, size * 0.26);
    ctx.setLineDash([5, 5]);
    ctx.lineDashOffset = c.reduced ? 0 : time * 14;
    ctx.beginPath();
    ctx.moveTo(rx - size, lane2);
    ctx.lineTo(start, lane2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  for (const rank of RANKS) {
    if (!rank.min) continue;
    const x = xOf(rank.min);
    if (x < r.x - 120 || x > r.x + r.w + 4) continue;
    const broken = rank.min <= c.peak;
    ctx.globalAlpha = broken ? 0.45 : 1;
    ctx.fillStyle = COLOR.paper;
    if (broken) {
      ctx.fillRect(x - 1, top, 2, hgt * 0.12);
      ctx.fillRect(x - 1, top + hgt * 0.55, 2, hgt);
    } else {
      ctx.fillRect(x - 1, top, rank === next ? 3.5 : 2, hgt);
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = COLOR.paper;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      for (let y = top; y < top + hgt; y += 7) { ctx.moveTo(x + 2, y + 7); ctx.lineTo(x + 9, y); }
      ctx.stroke();
    }
    ctx.globalAlpha = broken ? 0.55 : 0.95;
    // The name stands right of its line, or moves left when it would be cut off.
    if (x < r.x + 2) continue;
    const name = rank.name.toUpperCase();
    ctx.font = font(small, 800);
    const room = r.x + r.w - 8 - ctx.measureText(name).width;
    if (rank !== next && x > room) continue;
    const beside = x + (broken ? 5 : 13);
    const fits = beside <= room;
    drawText(ctx, name, fits ? beside : x - 7, r.y + r.h - small * 0.8, small, { align: fits ? 'left' : 'right', weight: 800, halo: 0.75 });
  }
  ctx.globalAlpha = 1;
  if (race) drawGlider(ctx, rx, lane2, size, { ...RIVAL, hollow: !!o.house, angle: Math.PI / 2 });
  if (c.vel > 25 && !c.reduced) glow(ctx, gx, lane, size * 3, COLOR.amber, clamp(c.vel / 260) * 0.8);
  drawGlider(ctx, gx, lane, size * (1 + 0.25 * c.bump), { ...PLAYER, angle: Math.PI / 2 });
  ctx.restore();
}

// ---------- the end of the race, for the result screen ----------

/**
 * Both climbs side by side, from the ground to the final heights. The two rise
 * together; the lower one stops first.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w pixels
 * @param {number} h
 * @param {{mine: number, theirs: number, at: number, house?: boolean, time?: number, reduced?: boolean}} o at: meters both have climbed so far
 */
export function drawDuelClimb(ctx, w, h, { mine, theirs, at, house = false, time = 0, reduced = false }) {
  ctx.clearRect(0, 0, w, h);
  const size = clamp(Math.min(w * 0.06, h * 0.12), 13, 40);
  const best = Math.max(mine, theirs, 500);
  const base = h - 3;
  const yOf = (m) => base - (m / best) * (base - size * 1.25);
  const xm = w * 0.36;
  const xr = w * 0.78;
  const small = clamp(h * 0.066, 12, 22);
  let named = -Infinity; // the last name; names that would touch are left out
  ctx.save();
  for (const rank of [...RANKS].reverse()) {
    if (!rank.min || rank.min > best) continue;
    const y = Math.round(yOf(rank.min));
    ctx.fillStyle = 'rgba(245, 247, 255, 0.22)';
    ctx.fillRect(0, y, w, 1.5);
    if (w <= 260 || y < small * 1.2 || y - named < small * 1.15) continue;
    named = y;
    drawText(ctx, rank.name.toUpperCase(), 2, y - small * 0.6, small, { align: 'left', weight: 700, spacing: 0.04, color: 'rgba(245, 247, 255, 0.62)' });
  }
  ctx.fillStyle = COLOR.steelLight;
  ctx.fillRect(0, base, w, 3);
  const ym = yOf(Math.min(mine, at));
  const yr = yOf(Math.min(theirs, at));
  const rising = (final) => (at < final && !reduced ? 260 : 0);
  drawTrail(ctx, xm, ym + size * 0.5, base, size * 1.3, rising(mine), time, reduced);
  ctx.strokeStyle = 'rgba(245, 247, 255, 0.9)';
  ctx.lineWidth = Math.max(3, size * 0.3);
  ctx.setLineDash([size * 0.6, size * 0.5]);
  ctx.beginPath();
  ctx.moveTo(xr, yr + size * 0.8);
  ctx.lineTo(xr, base);
  ctx.stroke();
  ctx.setLineDash([]);
  drawGlider(ctx, xr, yr, size, { ...RIVAL, hollow: house });
  glow(ctx, xm, ym, size * 2.6, COLOR.amber, 0.5);
  drawGlider(ctx, xm, ym, size, PLAYER);
  if (at >= best) { // both have arrived: the gap between them
    const mid = (xm + xr) / 2;
    const gap = mine - theirs;
    const color = gap > 0 ? COLOR.mint : COLOR.coral;
    const arm = (xr - xm) / 2 - size * 1.25;
    ctx.strokeStyle = gap ? color : COLOR.paper;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(mid - arm, ym); ctx.lineTo(mid, ym);
    ctx.lineTo(mid, yr); ctx.lineTo(mid + arm, yr);
    ctx.stroke();
    const text = gap ? signed(gap) : 'EVEN';
    const px = clamp(h * 0.12, 16, 40);
    const y = Math.max((ym + yr) / 2 + (Math.abs(ym - yr) < px * 2.2 ? px * 1.35 : 0), px);
    ctx.font = font(px, 900);
    const half = ctx.measureText(text).width / 2 + px * 0.5;
    rrect(ctx, mid - half, y - px * 0.72, half * 2, px * 1.44, px * 0.3);
    ctx.fillStyle = gap ? color : COLOR.paper;
    ctx.fill();
    drawText(ctx, text, mid, y + px * 0.04, px, { color: COLOR.ink, weight: 900 });
  }
  ctx.restore();
}
