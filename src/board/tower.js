// The live picture of the second screen: the whole sky from the ground to
// 10,000 m on one screen, with the ceilings, today's best runs and both
// climbers. Everything is sized to be read from the back of a crowd.

import { clamp, lerp, TAU } from '../util.js';
import { mulberry32, randRange } from '../rng.js';
import { MAX_CEILING, RANKS, formatMeters } from '../scoring.js';
import { skyColors } from '../render/sky.js';
import { COLOR, circle, drawGlider, drawText, font, glow, pixelRatio, rrect, sprite, withAlpha } from '../render/theme.js';
import { CHALLENGER, placeMarks, rivalName } from './state.js';

const BREAK = 1.5; // seconds a breaking ceiling is animated
const RIVAL_LOOK = { light: '#ffffff', main: '#dfe7ff', dark: '#97a7de' };

export const createTower = () => ({ shards: [], me: 0, lift: 0 });

/**
 * Where things are inside the tower's area.
 * @param {{x: number, y: number, w: number, h: number}} r pixels
 */
export function towerLayout(r) {
  const slim = r.w < 620;
  const u = slim ? r.w / 78 : Math.min(r.h / 100, r.w / 108);
  const top = r.y + u * (slim ? 9 : 9.5);
  const bottom = r.y + r.h - u * (slim ? 7 : 6.5);
  return {
    slim, u, top, bottom,
    left: r.x + u * 1.5, right: r.x + r.w - u * 1.5,
    me: r.x + r.w * (slim ? 0.45 : 0.48), rival: r.x + r.w * (slim ? 0.58 : 0.588),
    marks: r.x + r.w * (slim ? 0.8 : 0.825),
    yOf: (m) => bottom - (clamp(m, 0, MAX_CEILING) / MAX_CEILING) * (bottom - top),
  };
}

// ---------- the sky, painted once ----------

function paintCloud(g, rng, x, y, w, kind) {
  const h = w * { fog: 0.11, stratus: 0.13, cumulus: 0.42, alto: 0.3 }[kind];
  const grad = g.createLinearGradient(0, y - h, 0, y);
  const [lit, shade] = kind === 'fog' ? ['#ffe0c4', '#b07f9f'] : kind === 'stratus' ? ['#fff1e4', '#93a5d8'] : ['#ffffff', '#86abe4'];
  grad.addColorStop(0, lit);
  grad.addColorStop(1, shade);
  g.fillStyle = grad;
  // Puffs along a flat base, the tallest near the middle.
  const n = kind === 'cumulus' ? 6 : kind === 'alto' ? 3 : 7;
  g.save();
  g.beginPath();
  g.rect(x - w, y - w, w * 2, w);
  g.clip();
  g.beginPath();
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const arch = Math.sin(t * Math.PI);
    const r = (w / n) * randRange(rng, 0.62, 0.85) * lerp(0.7, 1.15, arch);
    const cy = kind === 'cumulus' ? y - h * arch * randRange(rng, 0.25, 0.55) : y;
    const cx = x + (t - 0.5) * w;
    const ry = kind === 'cumulus' || kind === 'alto' ? r : Math.min(r, h);
    g.moveTo(cx + r, cy);
    g.ellipse(cx, cy, r, ry, 0, 0, TAU);
    g.rect(cx - r, cy, r * 2, Math.max(0, y - cy));
  }
  g.fill();
  g.restore();
}

function paintSky(g, w, h, lay) {
  const { yOf, u } = lay;
  const grad = g.createLinearGradient(0, 0, 0, h);
  const stop = (m, color) => grad.addColorStop(clamp(yOf(m) / h), color);
  stop(MAX_CEILING, skyColors(10000).top);
  stop(8600, skyColors(8800).top);
  stop(7000, skyColors(7400).mid);
  stop(4800, skyColors(4600).mid);
  stop(3000, skyColors(3000).mid);
  stop(1700, skyColors(1500).mid);
  stop(800, '#b8749a');
  stop(0, skyColors(0).bottom);
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);

  const rng = mulberry32(27);
  // Stars, thick at the top.
  for (let i = 0; i < 190; i++) {
    const m = lerp(7300, 10900, Math.sqrt(rng()));
    const y = lay.bottom - (m / MAX_CEILING) * (lay.bottom - lay.top);
    g.globalAlpha = clamp((m - 7200) / 2400) * randRange(rng, 0.35, 0.95);
    g.fillStyle = COLOR.paper;
    circle(g, rng() * w, y, u * randRange(rng, 0.07, 0.19));
    g.fill();
  }
  // Each band of the climb has the clouds it is named after.
  const band = (count, lo, hi, small, large, alpha, kind) => {
    for (let i = 0; i < count; i++) {
      g.globalAlpha = alpha * randRange(rng, 0.7, 1);
      const x = ((i + rng()) / count) * w;
      paintCloud(g, rng, x, yOf(lerp(lo, hi, rng())), u * randRange(rng, small, large), kind);
    }
  };
  g.globalAlpha = 0.5;
  for (let i = 0; i < 16; i++) { // jet stream
    g.fillStyle = COLOR.paper;
    g.globalAlpha = randRange(rng, 0.06, 0.2);
    g.fillRect(rng() * w - u * 10, yOf(randRange(rng, 7950, 8850)), u * randRange(rng, 16, 46), u * randRange(rng, 0.12, 0.3));
  }
  g.lineCap = 'round';
  for (let i = 0; i < 26; i++) { // cirrus
    const x = rng() * w;
    const y = yOf(randRange(rng, 6600, 7800));
    const len = u * randRange(rng, 10, 26);
    g.globalAlpha = randRange(rng, 0.1, 0.32);
    g.strokeStyle = COLOR.paper;
    g.lineWidth = u * randRange(rng, 0.14, 0.4);
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + len * 0.6, y - u * 0.4, x + len, y - u * randRange(rng, 1.4, 3.2));
    g.stroke();
  }
  for (let row = 0; row < 4; row++) { // altocumulus, in rows
    for (let i = 0; i < 17; i++) {
      g.globalAlpha = 0.34 * randRange(rng, 0.5, 1);
      paintCloud(g, rng, ((i + (row % 2) * 0.5 + randRange(rng, -0.15, 0.15)) / 16) * w, yOf(5250 + row * 330), u * randRange(rng, 3.4, 5.4), 'alto');
    }
  }
  band(9, 3500, 4550, 15, 25, 0.62, 'cumulus');
  band(9, 2150, 3200, 22, 40, 0.42, 'stratus');
  band(8, 500, 1600, 24, 46, 0.4, 'fog');
  g.globalAlpha = 1;

  // The ground: two ridges and the line everybody starts from.
  const ground = yOf(0);
  for (const [color, rise, rough, seed] of [['#4a3f78', 5.2, 3.4, 3], ['#141a44', 2.2, 2.6, 8]]) {
    const r = mulberry32(seed);
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, h);
    const n = 22;
    for (let i = 0; i <= n; i++) g.lineTo((i / n) * w, ground - u * (rise + (i % 2 ? rough : 0) * randRange(r, 0.3, 1)) + u * 2.6);
    g.lineTo(w, h);
    g.closePath();
    g.fill();
  }
  g.fillStyle = '#0d1236';
  g.fillRect(0, ground, w, h - ground);
}

// ---------- pieces ----------

/** The largest size up to `px` at which the text is not wider than `max`. */
function fitPx(ctx, text, px, max, weight = 900) {
  ctx.font = font(px, weight);
  const width = ctx.measureText(text).width;
  return width > max ? Math.max(8, (px * max) / width) : px;
}

/** A ceiling: a slab of glass across the tower. Where somebody went through, it is open. */
function drawCeiling(ctx, lay, rank, broken, holes, now) {
  const { u, left, right, me, slim } = lay;
  const y = lay.yOf(rank.min);
  const thick = Math.max(3, u * 0.62);
  const fresh = broken ? clamp(1 - (now - broken.at) / BREAK) : 0;
  const end = lay.marks - u * 1.4;
  const edges = [left, end];
  for (const x of holes) edges.splice(-1, 0, x - u * 2.9, x + u * 2.9);
  for (let i = 0; i < edges.length; i += 2) {
    const [x0, x1] = [edges[i], edges[i + 1]];
    if (x1 <= x0) continue;
    // Ends next to a hole are torn and bent upward.
    const bend0 = i > 0 ? u * 0.9 : 0;
    const bend1 = i < edges.length - 2 ? u * 0.9 : 0;
    const t = u * 2.2;
    ctx.beginPath();
    ctx.moveTo(x0, y - bend0);
    if (bend0) ctx.lineTo(x0 + t, y);
    if (bend1) ctx.lineTo(x1 - t, y);
    ctx.lineTo(x1, y - bend1);
    ctx.lineTo(x1 - (bend1 ? u * 0.5 : 0), y + thick - bend1 * 0.7);
    if (bend1) ctx.lineTo(x1 - t, y + thick);
    if (bend0) ctx.lineTo(x0 + t, y + thick);
    ctx.lineTo(x0 + (bend0 ? u * 0.5 : 0), y + thick - bend0 * 0.7);
    ctx.closePath();
    ctx.fillStyle = broken ? withAlpha(COLOR.amber, 0.92) : 'rgba(228, 236, 255, 0.86)';
    ctx.fill();
  }
  if (fresh > 0) {
    ctx.globalAlpha = fresh ** 2;
    ctx.fillStyle = COLOR.paper;
    ctx.fillRect(left, y - thick * 0.6, right - left, thick * 2.2);
    ctx.globalAlpha = 1;
    glow(ctx, me, y, u * 26, COLOR.amberLight, 0.8 * fresh ** 1.5);
  }
  const px = slim ? 12 : u * 3.1;
  const base = y - u * (slim ? 1.7 : 2.3);
  drawText(ctx, rank.name.toUpperCase(), left, base, px, { align: 'left', weight: 900, spacing: 0.03, color: broken ? COLOR.amber : COLOR.paper, halo: 0.6 });
  if (!slim) drawText(ctx, formatMeters(rank.min), left, y + thick + u * 1.7, u * 2.2, { align: 'left', weight: 700, color: 'rgba(245, 247, 255, 0.9)', halo: 0.6 });
}

function drawMark(ctx, lay, mark, passed) {
  const { u, marks: x, right, slim } = lay;
  const h = slim ? 17 : u * 4.4;
  const ink = passed ? COLOR.ink : COLOR.paper;
  // A thread from the real height to the flag.
  ctx.strokeStyle = passed ? COLOR.mint : 'rgba(245, 247, 255, 0.75)';
  ctx.lineWidth = Math.max(1.5, u * 0.26);
  ctx.beginPath();
  ctx.moveTo(x - u * 1.1, mark.at);
  ctx.lineTo(x + u * 0.3, mark.at);
  ctx.lineTo(x + u * 1.7, mark.y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + u * 1.5, mark.y);
  ctx.lineTo(x + u * 1.5 + h * 0.4, mark.y - h / 2);
  ctx.lineTo(right, mark.y - h / 2);
  ctx.lineTo(right, mark.y + h / 2);
  ctx.lineTo(x + u * 1.5 + h * 0.4, mark.y + h / 2);
  ctx.closePath();
  ctx.fillStyle = passed ? COLOR.mint : 'rgba(10, 15, 42, 0.8)';
  ctx.fill();
  if (!passed) ctx.stroke();
  const from = x + u * 1.5 + h * 0.52;
  const px = slim ? 12 : u * 3.2;
  drawText(ctx, String(mark.pos), from, mark.y + px * 0.04, slim ? px : px * 0.86, { align: 'left', weight: 700, color: passed ? COLOR.ink : 'rgba(245, 247, 255, 0.75)' });
  const nameX = from + px * 0.86;
  drawText(ctx, mark.tag, nameX, mark.y + px * 0.04, fitPx(ctx, mark.tag, px, right - u - nameX), { align: 'left', weight: 900, color: ink });
}

/** Name and altitude next to a climber. `side` is -1 for the left, 1 for the right. */
function drawLabel(ctx, lay, x, y, side, name, altitude, look) {
  const { u, slim } = lay;
  const w = u * 20;
  const h = slim ? 36 : u * 9.4;
  const cy = clamp(y, lay.top - u * 2, lay.bottom + u * 5 - h / 2);
  const x0 = side < 0 ? x - w : x;
  ctx.beginPath();
  // The pointer of the bubble.
  ctx.moveTo(x - side * u * 1.3, y);
  ctx.lineTo(x + side * u * 0.4, cy - u * 1.1);
  ctx.lineTo(x + side * u * 0.4, cy + u * 1.1);
  ctx.closePath();
  ctx.fillStyle = look.edge;
  ctx.fill();
  rrect(ctx, x0, cy - h / 2, w, h, u * 1.4);
  ctx.fillStyle = look.fill;
  ctx.fill();
  ctx.lineWidth = Math.max(2, u * 0.34);
  ctx.strokeStyle = look.edge;
  if (look.dashed) ctx.setLineDash([u * 1.1, u * 0.7]);
  ctx.stroke();
  ctx.setLineDash([]);
  const mid = x0 + w / 2;
  const tagPx = fitPx(ctx, name, slim ? 17 : u * 4.4, w - u * 2);
  drawText(ctx, name, mid, cy - h * 0.2, tagPx, { weight: 900, color: look.ink });
  drawText(ctx, formatMeters(Math.round(altitude / 10) * 10), mid, cy + h * 0.24, slim ? 14 : u * 3.6, { weight: 800, color: look.ink });
}

// ---------- the scene ----------

/** Starts the shards of a ceiling that just broke. */
export function breakCeiling(tower, lay, rank) {
  const y = lay.yOf(rank.min);
  for (let i = 0; i < 30; i++) {
    const near = Math.random() * 2 - 1;
    tower.shards.push({
      x: lay.me + near * lay.u * 11, y, vx: near * lay.u * 22, vy: -lay.u * (10 + 30 * Math.random() * (1 - Math.abs(near))),
      r: lay.u * (0.5 + Math.random() * 1.1), a: Math.random() * TAU, va: (Math.random() - 0.5) * 12, t: 0, tone: i % 3,
    });
  }
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {{w: number, h: number, rect: Object, live: Object, best: Array<Object>, dt: number, reduced: boolean, bare?: boolean}} o
 *   best: today's runs, best first; bare: only the sky, as a backdrop
 * @param {Object} tower from createTower()
 */
export function drawTower(ctx, o, tower) {
  const { w, h, live, dt, reduced } = o;
  const lay = towerLayout(o.rect);
  const { u, yOf, slim } = lay;
  const now = live.at;
  const r = o.rect;
  const sky = sprite(`board-sky|${Math.round(r.x)}|${Math.round(r.y)}|${Math.round(r.h)}`, w, h, pixelRatio(ctx), (g) => paintSky(g, w, h, lay));
  ctx.drawImage(sky, 0, 0, w, h);
  if (o.bare) {
    tower.shards.length = 0;
    return;
  }

  const rival = live.msg && live.msg.rival;
  const meY = yOf(live.me);
  const rivalY = yOf(live.rival);
  const ground = yOf(0);
  tower.lift += ((dt > 0 ? (live.me - tower.me) / dt : 0) - tower.lift) * Math.min(1, dt * 6);
  tower.me = live.me;

  // The way still ahead of each climber.
  ctx.strokeStyle = 'rgba(245, 247, 255, 0.4)';
  ctx.lineWidth = Math.max(1.5, u * 0.24);
  ctx.setLineDash([u * 0.3, u * 1.2]);
  ctx.beginPath();
  for (const [x, y] of rival ? [[lay.me, meY], [lay.rival, rivalY]] : [[lay.me, meY]]) {
    ctx.moveTo(x, y - u * 0.8);
    ctx.lineTo(x, Math.min(lay.top, y - u * 0.8));
  }
  ctx.stroke();
  ctx.setLineDash([]);

  for (const rank of RANKS.slice(1)) {
    const broken = live.broken.find((b) => b.rank.min === rank.min);
    const holes = [];
    if (broken) holes.push(lay.me);
    if (rival && live.rival >= rank.min) holes.push(lay.rival);
    drawCeiling(ctx, lay, rank, broken, holes, now);
  }
  drawText(ctx, slim ? 'TOP' : `TOP OF THE SKY  ${formatMeters(MAX_CEILING)}`, lay.left, lay.top - u * 1.2, slim ? 12 : u * 2.4, { align: 'left', weight: 800, halo: 0.6 });

  // Today's best runs.
  if (o.best.length) {
    const marks = placeMarks(o.best, { limit: slim ? 3 : 5, gap: slim ? 20 : u * 5.1, yOf, top: lay.top + u * 2, bottom: ground - u * 2 });
    drawText(ctx, 'TODAY', lay.right, r.y + u * (slim ? 5 : 5.2), slim ? 12 : u * 2.6, { align: 'right', weight: 800, spacing: 0.1, halo: 0.6 });
    for (const m of marks) drawMark(ctx, lay, m, live.me > m.score);
  }

  // Falling pieces of the last ceiling.
  if (reduced) tower.shards.length = 0;
  for (const s of tower.shards) {
    s.t += dt;
    s.vy += u * 95 * dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.a += s.va * dt;
    ctx.save();
    ctx.globalAlpha = clamp((BREAK - s.t) / 0.5);
    ctx.translate(s.x, s.y);
    ctx.rotate(s.a);
    ctx.fillStyle = [COLOR.paper, COLOR.amberLight, '#9cc0ff'][s.tone];
    ctx.beginPath();
    ctx.moveTo(-s.r * 1.4, -s.r * 0.3);
    ctx.lineTo(s.r * 0.6, -s.r * 0.6);
    ctx.lineTo(s.r * 1.3, s.r * 0.5);
    ctx.lineTo(-s.r * 0.4, s.r * 0.6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  tower.shards = tower.shards.filter((s) => s.t < BREAK);

  // Trails: the player's is a solid stream, the rival's is dashed.
  const wide = u * 1.7;
  if (ground - meY > u) {
    const grad = ctx.createLinearGradient(0, ground, 0, meY);
    grad.addColorStop(0, withAlpha(COLOR.amber, 0.12));
    grad.addColorStop(1, COLOR.amber);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(lay.me - wide * 0.3, ground);
    ctx.lineTo(lay.me - wide / 2, meY + u * 3);
    ctx.lineTo(lay.me + wide / 2, meY + u * 3);
    ctx.lineTo(lay.me + wide * 0.3, ground);
    ctx.fill();
  }
  if (rival) {
    ctx.strokeStyle = 'rgba(245, 247, 255, 0.92)';
    ctx.lineWidth = u * 0.85;
    ctx.setLineDash([u * 1.7, u * 1.3]);
    ctx.beginPath();
    ctx.moveTo(lay.rival, rivalY + u * 3);
    ctx.lineTo(lay.rival, Math.max(ground, rivalY + u * 3));
    ctx.stroke();
    ctx.setLineDash([]);
    drawGlider(ctx, lay.rival, rivalY + u * 2.6, u * 2.7, { ...RIVAL_LOOK, hollow: rival.house });
    drawLabel(ctx, lay, lay.rival + u * 4.2, rivalY + u * 2.6, 1, rivalName(live.msg), live.rival, { fill: 'rgba(10, 15, 42, 0.88)', edge: COLOR.paper, ink: COLOR.paper, dashed: true });
  }
  const speed = clamp(tower.lift / 900);
  if (speed > 0.02 && !reduced) glow(ctx, lay.me, meY + u * 5, u * (6 + 5 * speed), COLOR.amber, 0.55 * speed);
  drawGlider(ctx, lay.me, meY + u * 2.9, u * 3);
  drawLabel(ctx, lay, lay.me - u * 4.4, meY + u * 2.9, -1, CHALLENGER, live.me, { fill: COLOR.amber, edge: COLOR.ink, ink: COLOR.ink });
}
