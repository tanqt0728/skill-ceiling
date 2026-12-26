// Canvas drawing for the five drills. Reads drill state, never changes it.
// Shapes carry meaning as well as color (circle = go, diamond = fake, tick
// and cross marks), so the game does not depend on color vision.
// The edge of every object you can hit is exactly its hit radius.

import { clamp, lerp, TAU } from '../util.js';
import { COLOR, circle, drawText, glow, pixelRatio, rrect, sprite, withAlpha } from './theme.js';

const X = (v, x) => v.ox + x * v.s;
const Y = (v, y) => v.oy + y * v.s;
const MIN_TEXT = 12; // pixels

/** Jokes for the fake signal. All of them start like GO or hide it. */
export const FAKES = Object.freeze(['GOAT', 'GOOSE', 'NOPE', 'GONE', 'OG', 'GHOST']);

/** The joke of one trial. It never touches the random stream of the drill. */
export function fakeWord(trial, waitFor) {
  return FAKES[(trial * 5 + Math.floor((waitFor || 0) * 997)) % FAKES.length];
}

// What the renderer remembers about a drill, so a hit can be shown with weight.
const memory = new WeakMap();
function recall(s, time) {
  let m = memory.get(s);
  if (!m) {
    m = { hits: 0, misses: 0, hitT: -9, missT: -9, lock: 0, lockAt: time, last: time, path: [], heading: [] };
    memory.set(s, m);
  }
  m.dt = clamp(time - m.last, 0, 0.1);
  m.last = time;
  return m;
}

// ---------- shared pieces ----------

function label(ctx, v, text, x, y, size, color = COLOR.paper, weight = 800, opt = {}) {
  drawText(ctx, text, X(v, x), Y(v, y), Math.max(MIN_TEXT, size * v.s), { color, weight, halo: 0.6, ...opt });
}

function ring(ctx, v, x, y, r, color, width = 0.008) {
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, width * v.s);
  circle(ctx, X(v, x), Y(v, y), r * v.s);
  ctx.stroke();
}

function disc(ctx, v, x, y, r, color) {
  ctx.fillStyle = color;
  circle(ctx, X(v, x), Y(v, y), r * v.s);
  ctx.fill();
}

function halo(ctx, v, x, y, r, color, alpha) {
  glow(ctx, X(v, x), Y(v, y), r * v.s, color, alpha);
}

function strokeMark(ctx, v, pts, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, width * v.s);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (const [x, y, move] of pts) {
    if (move) ctx.moveTo(X(v, x), Y(v, y));
    else ctx.lineTo(X(v, x), Y(v, y));
  }
  ctx.stroke();
}

const tick = (ctx, v, x, y, r, color, width = 0.012) =>
  strokeMark(ctx, v, [[x - r * 0.5, y + r * 0.02, 1], [x - r * 0.12, y + r * 0.42], [x + r * 0.56, y - r * 0.4]], color, width);

const cross = (ctx, v, x, y, r, color, width = 0.012) =>
  strokeMark(ctx, v, [[x - r * 0.42, y - r * 0.42, 1], [x + r * 0.42, y + r * 0.42], [x + r * 0.42, y - r * 0.42, 1], [x - r * 0.42, y + r * 0.42]], color, width);

function chevron(ctx, x, y, s) {
  ctx.moveTo(x - s, y + s * 0.5);
  ctx.lineTo(x, y - s * 0.5);
  ctx.lineTo(x + s, y + s * 0.5);
  ctx.lineTo(x + s, y + s * 1.15);
  ctx.lineTo(x, y + s * 0.15);
  ctx.lineTo(x - s, y + s * 1.15);
  ctx.closePath();
}

/** Ten arrows, the shape from the logo. Each hit in a row lights one. */
function streakMeter(ctx, v, cx, y, n, time, reduced) {
  const full = n >= 10;
  const s = Math.max(4.4, 0.0098 * v.s);
  const gap = s * 3.06;
  const x0 = X(v, cx) - gap * 4.5;
  const lit = Math.min(10, n);
  for (let pass = 0; pass < 2; pass++) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      if ((i < lit) !== (pass === 1)) continue;
      const wave = full && !reduced ? Math.max(0, Math.sin(time * 9 - i * 0.7)) * s * 0.55 : 0;
      chevron(ctx, x0 + i * gap, Y(v, y) - wave, s);
    }
    ctx.lineWidth = Math.max(2, 0.0045 * v.s);
    ctx.strokeStyle = 'rgba(8, 12, 36, 0.5)';
    ctx.stroke();
    ctx.fillStyle = pass ? (full ? COLOR.amberLight : COLOR.amber) : 'rgba(245, 247, 255, 0.24)';
    ctx.fill();
  }
}

/** Corner brackets that mark the play area. They wake up at the end. */
export function drawArenaFrame(ctx, v, arena, opt = {}) {
  const { urgent = 0, hot = 0 } = opt;
  const len = (0.05 + 0.03 * urgent) * v.s;
  const w = arena.w * v.s;
  const h = arena.h * v.s;
  const path = () => {
    ctx.beginPath();
    for (const [x, y, dx, dy] of [[0, 0, 1, 1], [w, 0, -1, 1], [0, h, 1, -1], [w, h, -1, -1]]) {
      ctx.moveTo(v.ox + x + dx * len, v.oy + y);
      ctx.lineTo(v.ox + x, v.oy + y);
      ctx.lineTo(v.ox + x, v.oy + y + dy * len);
    }
  };
  ctx.lineCap = 'square';
  ctx.lineJoin = 'miter';
  const base = Math.max(2, 0.0045 * v.s);
  path();
  ctx.strokeStyle = 'rgba(8, 12, 36, 0.4)';
  ctx.lineWidth = base * (2 + urgent);
  ctx.stroke();
  path();
  ctx.strokeStyle = urgent ? COLOR.coral : hot ? COLOR.amber : 'rgba(245, 247, 255, 0.55)';
  ctx.lineWidth = base * (1 + urgent);
  ctx.stroke();
}

/** Seconds left as big quiet numbers behind the object. They wait while the name of a broken ceiling is up (opt.quiet). */
function finalCount(ctx, v, s, left, places, opt) {
  const n = Math.ceil(left);
  if (n < 1 || n > 3 || opt.quiet) return;
  const k = n - left; // 0 to 1 within this second
  ctx.globalAlpha = 0.5 * (1 - k) + 0.12;
  for (const [x, y, size] of places) {
    drawText(ctx, String(n), X(v, x), Y(v, y), size * (1.16 - 0.16 * clamp(k * 5)) * v.s, { color: COLOR.coral, weight: 900 });
    // The word keeps it apart from a score.
    drawText(ctx, 'SEC', X(v, x), Y(v, y + size * 0.5), Math.max(MIN_TEXT, size * 0.2 * v.s), { color: COLOR.coral, weight: 900, spacing: 0.1 });
  }
  ctx.globalAlpha = 1;
}

function remainingOf(s, opt) {
  if (Number.isFinite(opt.remaining)) return opt.remaining;
  return s.cfg.duration ? s.cfg.duration - s.t : Infinity;
}

// Turned metal: light and dark bands around the center.
function turned(g, cx, cy, from = -0.7) {
  if (!g.createConicGradient) return COLOR.steel;
  const c = g.createConicGradient(from, cx, cy);
  const stops = [COLOR.steelEdge, COLOR.steelDark, COLOR.steelLight, COLOR.steelDark, COLOR.steel, COLOR.steelLight, COLOR.steelDark, COLOR.steelEdge];
  stops.forEach((color, i) => c.addColorStop(i / (stops.length - 1), color));
  return c;
}

function bolt(g, x, y, r) {
  g.fillStyle = COLOR.inkDeep;
  circle(g, x, y, r * 1.25);
  g.fill();
  const grad = g.createLinearGradient(x, y - r, x, y + r);
  grad.addColorStop(0, COLOR.steelEdge);
  grad.addColorStop(1, COLOR.steel);
  g.fillStyle = grad;
  circle(g, x, y, r);
  g.fill();
  g.strokeStyle = 'rgba(5, 8, 24, 0.75)';
  g.lineWidth = r * 0.4;
  g.beginPath();
  g.moveTo(x - r * 0.55, y - r * 0.35);
  g.lineTo(x + r * 0.55, y + r * 0.35);
  g.stroke();
}

/** Paints a part once, in arena units around (0, 0), and draws it at (x, y). */
function part(ctx, v, key, half, x, y, paint) {
  const s = Math.round(v.s);
  const px = Math.ceil(half * 2 * s);
  const img = sprite(key + s, px, px, pixelRatio(ctx), (g) => {
    g.translate(px / 2, px / 2);
    g.scale(s, s);
    paint(g);
  });
  ctx.drawImage(img, X(v, x) - (half * v.s), Y(v, y) - (half * v.s), half * 2 * v.s, half * 2 * v.s);
}

// ---------- SNAP: a launch signal that hangs from the ceiling ----------

const LENS = 0.2;

function paintHousing(g) {
  g.fillStyle = 'rgba(8, 12, 36, 0.7)';
  circle(g, 0, 0, 0.269);
  g.fill();
  // Fins that hold the ring.
  for (const a of [0.25, 0.75, 1.25, 1.75]) {
    g.save();
    g.rotate(a * Math.PI);
    g.fillStyle = COLOR.steelDark;
    rrect(g, 0.225, -0.05, 0.066, 0.1, 0.014);
    g.fill();
    g.strokeStyle = COLOR.inkDeep;
    g.lineWidth = 0.005;
    g.stroke();
    bolt(g, 0.274, 0, 0.009);
    g.restore();
  }
  g.fillStyle = turned(g, 0, 0);
  circle(g, 0, 0, 0.262);
  g.fill();
  g.strokeStyle = COLOR.inkDeep;
  g.lineWidth = 0.006;
  g.stroke();
  g.fillStyle = COLOR.steelDark;
  circle(g, 0, 0, 0.248);
  g.fill();
  g.fillStyle = COLOR.inkDeep;
  circle(g, 0, 0, 0.212);
  g.fill();
  g.strokeStyle = 'rgba(147, 163, 226, 0.6)';
  g.lineWidth = 0.0025;
  circle(g, 0, 0, 0.2475);
  g.stroke();
}

function paintDarkLens(g) {
  const base = g.createRadialGradient(0, -0.04, 0.02, 0, 0, LENS);
  base.addColorStop(0, '#22306f');
  base.addColorStop(0.7, '#141c4a');
  base.addColorStop(1, '#0a0f2e');
  g.fillStyle = base;
  circle(g, 0, 0, LENS);
  g.fill();
  g.strokeStyle = 'rgba(147, 163, 226, 0.13)';
  g.lineWidth = 0.003;
  for (const r of [0.06, 0.1, 0.14, 0.18]) { circle(g, 0, 0, r); g.stroke(); }
  paintGlare(g, 0.42);
}

// A crescent of light along the upper left edge of the glass.
function paintGlare(g, alpha) {
  g.save();
  g.rotate(-0.55);
  const light = g.createLinearGradient(0, -LENS, 0, -0.06);
  light.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
  light.addColorStop(1, 'rgba(255, 255, 255, 0)');
  g.fillStyle = light;
  g.beginPath();
  g.arc(0, 0, LENS * 0.93, Math.PI * 1.12, Math.PI * 1.88);
  g.quadraticCurveTo(0, -LENS * 0.82, Math.cos(Math.PI * 1.12) * LENS * 0.93, Math.sin(Math.PI * 1.12) * LENS * 0.93);
  g.fill();
  g.restore();
}

function paintGoLens(g) {
  const base = g.createRadialGradient(0, 0, 0, 0, 0, LENS);
  base.addColorStop(0, '#f4fffb');
  base.addColorStop(0.45, '#a5ffe6');
  base.addColorStop(0.85, COLOR.mint);
  base.addColorStop(1, '#1fc7a3');
  g.fillStyle = base;
  circle(g, 0, 0, LENS);
  g.fill();
  paintGlare(g, 0.85);
}

const raysPicture = () => sprite('rays', 512, 512, 1, (g) => {
  g.translate(256, 256);
  const light = g.createRadialGradient(0, 0, 96, 0, 0, 256);
  light.addColorStop(0, 'rgba(160, 255, 230, 0.75)');
  light.addColorStop(0.5, 'rgba(77, 240, 200, 0.4)');
  light.addColorStop(1, 'rgba(77, 240, 200, 0)');
  g.fillStyle = light;
  g.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU;
    const half = i % 2 ? 0.07 : 0.115;
    g.moveTo(0, 0);
    g.lineTo(Math.cos(a - half) * 256, Math.sin(a - half) * 256);
    g.lineTo(Math.cos(a + half) * 256, Math.sin(a + half) * 256);
    g.closePath();
  }
  g.fill();
});

function drawReact(ctx, s, v, time, fx, opt) {
  const cx = s.arena.w / 2;
  const cy = s.arena.h / 2 - 0.03;
  const go = s.phase === 'go';
  const last = s.phase === 'feedback' ? s.results[s.results.length - 1] : null;
  const good = last && last.outcome === 'hit';

  if (go) {
    // Light that floods out of the lamp. It is there from the first frame.
    halo(ctx, v, cx, cy, 0.72, COLOR.mint, 0.75);
    const R = 0.6 * v.s * (opt.reduced ? 1 : 0.82 + 0.18 * clamp(s.phaseT / 0.12));
    ctx.save();
    ctx.translate(X(v, cx), Y(v, cy));
    if (!opt.reduced) ctx.rotate(time * 0.2);
    ctx.drawImage(raysPicture(), -R, -R, R * 2, R * 2);
    ctx.restore();
  }

  // Two braced rods up to the top of the play area.
  ctx.lineCap = 'butt';
  const top = Number.isFinite(opt.hang) ? opt.hang : s.arena.w >= s.arena.h ? -4 : Y(v, 0);
  const bot = Y(v, cy - 0.2);
  const l = X(v, cx - 0.055);
  const r = X(v, cx + 0.055);
  const steps = Math.max(2, Math.round((bot - top) / (0.07 * v.s)));
  for (const [color, width] of [[COLOR.ink, 0.013], [COLOR.steelLight, 0.006]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width * v.s;
    ctx.beginPath();
    ctx.moveTo(l, top); ctx.lineTo(l, bot);
    ctx.moveTo(r, top); ctx.lineTo(r, bot);
    for (let i = 0; i < steps; i++) {
      const y0 = lerp(top, bot, i / steps);
      const y1 = lerp(top, bot, (i + 1) / steps);
      ctx.moveTo(i % 2 ? r : l, y0);
      ctx.lineTo(i % 2 ? l : r, y1);
    }
    ctx.stroke();
  }
  ctx.fillStyle = COLOR.steelLight;
  rrect(ctx, X(v, cx - 0.1), top - 0.004 * v.s, 0.2 * v.s, 0.016 * v.s, 3);
  ctx.fill();

  part(ctx, v, 'housing', 0.31, cx, cy, paintHousing);
  part(ctx, v, go ? 'lens-go' : 'lens-dark', 0.21, cx, cy, go ? paintGoLens : paintDarkLens);

  // 24 small lamps in the bezel.
  const lit = go ? 24 : good ? Math.round((24 * last.points) / 100) : 0;
  for (let pass = 0; pass < 2; pass++) {
    ctx.beginPath();
    for (let i = 0; i < 24; i++) {
      if ((i < lit) !== (pass === 1)) continue;
      const a = -TAU / 4 + (i / 24) * TAU;
      const x = X(v, cx + Math.cos(a) * 0.23);
      const y = Y(v, cy + Math.sin(a) * 0.23);
      const q = 0.0078 * v.s;
      ctx.moveTo(x + q, y);
      ctx.arc(x, y, q, 0, TAU);
    }
    ctx.fillStyle = pass ? COLOR.mint : last && !good ? 'rgba(255, 107, 122, 0.75)' : 'rgba(5, 8, 24, 0.85)';
    ctx.fill();
  }

  if (go) {
    label(ctx, v, 'GO', cx, cy + 0.004, 0.18, COLOR.ink, 900, { halo: 0, spacing: 0.02 });
    // Arrows that shoot up on both sides.
    ctx.fillStyle = COLOR.mint;
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const k = opt.reduced ? (i + 1) / 4 : (s.phaseT * 2.6 + i / 3) % 1;
        ctx.globalAlpha = Math.sin(k * Math.PI) * 0.9;
        ctx.beginPath();
        chevron(ctx, X(v, cx + side * 0.41), Y(v, cy + 0.16 - k * 0.34), 0.032 * v.s);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  } else if (s.phase === 'wait' && s.decoyOn) {
    drawFake(ctx, s, v, cx, cy);
  } else if (s.phase === 'wait') {
    label(ctx, v, 'WAIT', cx, cy, 0.064, 'rgba(245, 247, 255, 0.78)', 800, { spacing: 0.14, halo: 0 });
    const q = 0.42 + 0.4 * (opt.reduced ? 0.5 : 0.5 + 0.5 * Math.sin(time * 3));
    ctx.fillStyle = withAlpha(COLOR.amber, q);
    for (const dx of [-0.035, 0, 0.035]) { circle(ctx, X(v, cx + dx), Y(v, cy + 0.075), 0.0062 * v.s); ctx.fill(); }
  } else if (last) {
    const pop = opt.reduced ? 1 : 1 + 0.28 * (1 - clamp(s.phaseT / 0.12)) ** 2;
    if (good) {
      const word = last.points >= 85 ? 'LIGHTNING' : last.points >= 65 ? 'FAST' : last.points >= 40 ? 'SOLID' : 'LATE';
      label(ctx, v, word, cx, cy - 0.098, 0.036, COLOR.mint, 800, { spacing: 0.12, halo: 0 });
      label(ctx, v, `${Math.round(last.rt * 1000)}`, cx, cy + 0.002, 0.132 * pop, COLOR.paper, 900, { halo: 0 });
      label(ctx, v, 'ms', cx, cy + 0.098, 0.046, COLOR.mint, 700, { halo: 0 });
    } else {
      disc(ctx, v, cx, cy, LENS, 'rgba(120, 22, 52, 0.55)');
      cross(ctx, v, cx, cy - 0.05, 0.13 * pop, COLOR.coral, 0.022);
      const text = { early: 'TOO EARLY', fake: 'FAKED OUT', slow: 'TOO SLOW' }[last.outcome];
      label(ctx, v, text, cx, cy + 0.065, 0.05, COLOR.paper, 900, { halo: 0, spacing: 0.02 });
    }
  }
  drawTrials(ctx, s, v, cx, cy + 0.365, last);
}

// Fake signal: a diamond with a joke, never a circle.
function drawFake(ctx, s, v, cx, cy) {
  const x = X(v, cx);
  const y = Y(v, cy);
  const diamond = (r) => {
    ctx.beginPath();
    ctx.moveTo(x, y - r * v.s);
    ctx.lineTo(x + r * v.s, y);
    ctx.lineTo(x, y + r * v.s);
    ctx.lineTo(x - r * v.s, y);
    ctx.closePath();
  };
  ctx.lineJoin = 'miter';
  halo(ctx, v, cx, cy, 0.4, COLOR.coral, 0.5);
  diamond(0.245);
  ctx.fillStyle = COLOR.ink;
  ctx.fill();
  diamond(0.228);
  ctx.fillStyle = COLOR.coral;
  ctx.fill();
  diamond(0.202);
  ctx.strokeStyle = COLOR.ink;
  ctx.lineWidth = 0.006 * v.s;
  ctx.stroke();
  const word = fakeWord(s.trial, s.waitFor);
  label(ctx, v, word, cx, cy + 0.002, word.length > 4 ? 0.075 : word.length < 3 ? 0.13 : 0.088, COLOR.ink, 900, { halo: 0 });
}

// One window per try, with its time.
function drawTrials(ctx, s, v, cx, y, last) {
  const n = s.cfg.trials;
  const cw = 0.118;
  const ch = 0.074;
  const x0 = cx - (n * cw) / 2;
  rrect(ctx, X(v, x0 - 0.014), Y(v, y - ch / 2 - 0.013), (n * cw + 0.028) * v.s, (ch + 0.026) * v.s, 0.02 * v.s);
  ctx.fillStyle = 'rgba(8, 12, 36, 0.86)';
  ctx.fill();
  ctx.strokeStyle = COLOR.steelLight;
  ctx.lineWidth = Math.max(1.5, 0.003 * v.s);
  ctx.stroke();
  for (let i = 0; i < n; i++) {
    const r = s.results[i];
    const x = x0 + i * cw + 0.005;
    const now = i === s.trial && !last;
    rrect(ctx, X(v, x), Y(v, y - ch / 2), (cw - 0.01) * v.s, ch * v.s, 0.011 * v.s);
    ctx.fillStyle = !r ? 'rgba(85, 102, 174, 0.2)' : r.outcome === 'hit' ? COLOR.mint : COLOR.coral;
    ctx.fill();
    if (now) {
      ctx.strokeStyle = COLOR.amber;
      ctx.lineWidth = Math.max(2, 0.0045 * v.s);
      ctx.stroke();
    }
    const mx = x + (cw - 0.01) / 2;
    if (!r) disc(ctx, v, mx, y, 0.0065, now ? COLOR.amber : 'rgba(245, 247, 255, 0.4)');
    else if (r.outcome === 'hit') label(ctx, v, `${Math.round(r.rt * 1000)}`, mx, y + 0.001, 0.042, COLOR.ink, 800, { halo: 0 });
    else cross(ctx, v, mx, y, 0.036, COLOR.ink, 0.0085);
  }
}

// ---------- FLICK: small drones ----------

function drawFlick(ctx, s, v, time, fx, opt) {
  const m = recall(s, time);
  const t = s.target;
  const age = s.t - t.born;
  const left = clamp(1 - age / s.cfg.life);
  const hot = s.streak >= 10;
  const cx = s.arena.w / 2;
  const rem = remainingOf(s, opt);
  if (rem <= 3) finalCount(ctx, v, s, rem, [[cx, s.arena.h * 0.52, 0.5]], opt);

  // Score of this drill, behind the target.
  if (s.hits !== m.hits) { if (s.hits > m.hits) m.hitT = time; m.hits = s.hits; }
  const punch = opt.reduced ? 1 : 1 + 0.3 * (1 - clamp((time - m.hitT) / 0.14)) ** 2;
  const head = s.arena.h > 1.2 ? 0.05 : 0.047;
  label(ctx, v, `${s.hits}`, cx - 0.012, head, 0.074 * punch, COLOR.paper, 900, { align: 'right' });
  label(ctx, v, s.hits === 1 ? 'HIT' : 'HITS', cx + 0.004, head + 0.012, 0.034, COLOR.soft, 800, { align: 'left', spacing: 0.08 });
  streakMeter(ctx, v, cx, head + 0.058, s.streak, time, opt.reduced);

  const x = X(v, t.x);
  const y = Y(v, t.y);
  const r = t.r * v.s;
  // A new drone calls for attention: a ring closes in on it.
  if (age < 0.2 && !opt.reduced) {
    const k = age / 0.2;
    ctx.globalAlpha = 0.75 * (1 - k);
    ring(ctx, v, t.x, t.y, t.r * lerp(3.4, 1.3, k), hot ? COLOR.amberLight : COLOR.paper, 0.005);
    ctx.globalAlpha = 1;
  }
  halo(ctx, v, t.x, t.y, t.r * 2.5, hot ? COLOR.amberLight : COLOR.amber, hot ? 0.8 : 0.5);
  drawDrone(ctx, x, y, r * (0.7 + 0.3 * clamp(age / 0.05)), opt.reduced ? 0.4 : time, hot, left);

  // Time left before it slips away, as an arc around it.
  const late = left <= 0.35;
  const arc = r + Math.max(7, 0.017 * v.s);
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.arc(x, y, arc, -TAU / 4, -TAU / 4 + TAU * left);
  ctx.strokeStyle = COLOR.ink;
  ctx.lineWidth = Math.max(6, 0.0145 * v.s);
  ctx.stroke();
  ctx.strokeStyle = late ? COLOR.coral : COLOR.mint;
  ctx.lineWidth = Math.max(3, 0.0085 * v.s);
  ctx.stroke();
}

// Seen from the front: a guard ring, three spinning blades and one eye.
// The outside of the guard ring is the hit edge.
function drawDrone(ctx, x, y, r, time, hot, left) {
  ctx.save();
  ctx.translate(x, y);
  // Feet that break the round outline.
  ctx.fillStyle = COLOR.ink;
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.rotate(Math.PI / 4 + (i * Math.PI) / 2);
    ctx.fillRect(r * 0.86, -r * 0.13, r * 0.25, r * 0.26);
    ctx.restore();
  }
  ctx.fillStyle = COLOR.ink;
  circle(ctx, 0, 0, r * 1.03);
  ctx.fill();
  ctx.fillStyle = hot ? COLOR.amberLight : COLOR.paper;
  circle(ctx, 0, 0, r * 0.99);
  ctx.fill();
  ctx.fillStyle = '#121a47';
  circle(ctx, 0, 0, r * 0.82);
  ctx.fill();
  // Blades.
  const spin = time * 11;
  ctx.fillStyle = hot ? COLOR.amberDeep : COLOR.steelLight;
  ctx.beginPath();
  for (let i = 0; i < 3; i++) {
    const a = spin + (i * TAU) / 3;
    ctx.moveTo(Math.cos(a) * r * 0.3, Math.sin(a) * r * 0.3);
    ctx.arc(0, 0, r * 0.78, a - 0.1, a + 0.5);
    ctx.closePath();
  }
  ctx.fill();
  // Four rivets in the guard ring.
  ctx.fillStyle = COLOR.ink;
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const q = r * 0.045;
    ctx.moveTo(Math.cos(a) * r * 0.905 + q, Math.sin(a) * r * 0.905);
    ctx.arc(Math.cos(a) * r * 0.905, Math.sin(a) * r * 0.905, q, 0, TAU);
  }
  ctx.fill();
  // The eye.
  ctx.fillStyle = COLOR.ink;
  circle(ctx, 0, 0, r * 0.5);
  ctx.fill();
  ctx.fillStyle = left <= 0.35 ? COLOR.coral : COLOR.amber;
  circle(ctx, 0, 0, r * 0.43);
  ctx.fill();
  ctx.fillStyle = left <= 0.35 ? COLOR.coralDeep : COLOR.amberDeep;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.43, 0.15, Math.PI - 0.15);
  ctx.quadraticCurveTo(0, r * 0.3, Math.cos(0.15) * r * 0.43, Math.sin(0.15) * r * 0.43);
  ctx.fill();
  ctx.fillStyle = COLOR.ink;
  circle(ctx, 0, 0, r * 0.16);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  circle(ctx, -r * 0.17, -r * 0.2, r * 0.085);
  ctx.fill();
  ctx.restore();
}

// ---------- TRACK: a comet and a lock-on reticle ----------

const TAIL = 0.42; // seconds of path the tail is made of

function ribbon(ctx, v, pts, from, width, now) {
  // Two edges along the path, thin at the old end.
  const list = [];
  for (const p of pts) if (now - p.t <= from) list.push(p);
  if (list.length < 3) return false;
  const n = list.length;
  const lx = [];
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const a = list[Math.max(0, i - 1)];
    const b = list[Math.min(n - 1, i + 1)];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const w = width * (i / (n - 1)) ** 0.8;
    const px = list[i].x;
    const py = list[i].y;
    if (i === 0) ctx.moveTo(X(v, px), Y(v, py));
    else ctx.lineTo(X(v, px + (-dy / len) * w), Y(v, py + (dx / len) * w));
    lx.push([px + (dy / len) * w, py - (dx / len) * w]);
  }
  for (let i = n - 1; i > 0; i--) ctx.lineTo(X(v, lx[i][0]), Y(v, lx[i][1]));
  ctx.closePath();
  return true;
}

function paintComet(g) {
  // Painted for a radius of 1.
  const core = g.createRadialGradient(-0.2, -0.25, 0.05, 0, 0, 1);
  core.addColorStop(0, '#fffdf5');
  core.addColorStop(0.35, COLOR.amberLight);
  core.addColorStop(0.75, COLOR.amber);
  core.addColorStop(1, '#f08a2c');
  g.fillStyle = core;
  circle(g, 0, 0, 0.98);
  g.fill();
  g.save();
  circle(g, 0, 0, 0.98);
  g.clip();
  // Glowing rock: dark faces on the far side, one bright face, thin cracks.
  g.fillStyle = 'rgba(186, 78, 18, 0.55)';
  for (const f of [[[0.05, 1.1], [0.95, 0.8], [1.1, -0.1], [0.66, 0.14], [0.36, 0.6]], [[-0.95, 0.6], [-0.5, 0.46], [0.0, 0.74], [-0.1, 1.2], [-0.8, 1.1]]]) {
    g.beginPath();
    f.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.fill();
  }
  g.fillStyle = 'rgba(255, 255, 255, 0.6)';
  g.beginPath();
  g.moveTo(-0.84, -0.34); g.lineTo(-0.34, -0.88); g.lineTo(0.24, -0.76); g.lineTo(-0.3, -0.4);
  g.closePath();
  g.fill();
  g.strokeStyle = 'rgba(200, 88, 20, 0.6)';
  g.lineWidth = 0.05;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(-0.3, -0.4); g.lineTo(-0.5, 0.46);
  g.moveTo(-0.3, -0.4); g.lineTo(0.66, 0.14); g.lineTo(0.24, -0.76);
  g.moveTo(0.66, 0.14); g.lineTo(0, 0.74);
  g.stroke();
  g.restore();
}

function drawTrack(ctx, s, v, time, fx, opt) {
  const m = recall(s, time);
  const o = s.orb;
  const x = X(v, o.x);
  const y = Y(v, o.y);
  const r = o.r * v.s;
  const cx = s.arena.w / 2;
  const total = Math.max(0.001, s.cfg.duration - s.cfg.grace);
  const rem = remainingOf(s, opt);
  if (rem <= 3) finalCount(ctx, v, s, rem, [[cx, s.arena.h * 0.55, 0.5]], opt);
  if (s.on !== m.on) { m.on = s.on; m.lockAt = time; }
  m.lock = clamp(m.lock + (s.on ? 1 : -1) * m.dt * 9);
  const held = s.on ? time - m.lockAt : 0;

  // How much of the whole drill you have been on it. The pale part is lost time.
  const share = s.countTime > 0 ? Math.round((100 * s.onTime) / s.countTime) : 0;
  const bw = Math.min(0.56, s.arena.w * 0.5);
  const by = 0.098;
  // The counter steps back while the comet flies through it.
  const under = Math.abs(o.x - cx) < bw / 2 + o.r * 1.6 ? clamp((by + 0.03 + o.r * 1.5 - o.y) / 0.08) : 0;
  ctx.globalAlpha = 1 - 0.72 * under;
  if (s.t <= s.cfg.grace) label(ctx, v, 'CATCH THE COMET', cx, 0.05, 0.05, COLOR.paper, 900, { spacing: 0.04 });
  else {
    label(ctx, v, `${share}%`, cx - 0.01, 0.047, 0.07, s.on ? COLOR.mint : COLOR.paper, 900, { align: 'right' });
    label(ctx, v, 'ON TARGET', cx + 0.006, 0.055, 0.034, COLOR.soft, 800, { align: 'left', spacing: 0.06 });
  }
  const bx = X(v, cx - bw / 2);
  const bh = Math.max(6, 0.013 * v.s);
  rrect(ctx, bx - 2, Y(v, by) - 2, bw * v.s + 4, bh + 4, bh);
  ctx.fillStyle = 'rgba(8, 12, 36, 0.62)';
  ctx.fill();
  const seen = clamp(s.countTime / total) * bw * v.s;
  const got = clamp(s.onTime / total) * bw * v.s;
  if (seen > 2) { rrect(ctx, bx, Y(v, by), seen, bh, bh / 2); ctx.fillStyle = 'rgba(245, 247, 255, 0.34)'; ctx.fill(); }
  if (got > 2) { rrect(ctx, bx, Y(v, by), got, bh, bh / 2); ctx.fillStyle = COLOR.mint; ctx.fill(); }
  ctx.globalAlpha = 1;

  // The tail follows the real path.
  const path = m.path;
  const lastP = path[path.length - 1];
  if (!lastP || time > lastP.t) path.push({ t: time, x: o.x, y: o.y });
  while (path.length && time - path[0].t > TAIL) path.shift();
  const main = s.on ? COLOR.mint : COLOR.amber;
  // Which way it flies, smoothed, so the flame turns and never jumps.
  const old = path[0] || o;
  const vx = o.x - old.x;
  const vy = o.y - old.y;
  if (Math.hypot(vx, vy) > 0.004) {
    let turn = (Math.atan2(vy, vx) - (m.fly ?? Math.atan2(vy, vx))) % TAU;
    if (turn > Math.PI) turn -= TAU;
    if (turn < -Math.PI) turn += TAU;
    m.fly = (m.fly ?? Math.atan2(vy, vx)) + turn * (1 - Math.exp(-10 * m.dt));
  }
  if (!opt.reduced) {
    const layers = [
      [TAIL, o.r * 0.94, s.on ? 'rgba(47, 207, 174, 0.6)' : 'rgba(239, 127, 38, 0.62)'],
      [TAIL * 0.72, o.r * 0.7, s.on ? 'rgba(141, 251, 224, 0.75)' : 'rgba(255, 181, 71, 0.85)'],
      [TAIL * 0.45, o.r * 0.4, 'rgba(255, 244, 210, 0.9)'],
    ];
    for (const [from, width, color] of layers) {
      if (ribbon(ctx, v, path, from, width, time)) { ctx.fillStyle = color; ctx.fill(); }
    }
    // Bits that break off.
    ctx.fillStyle = s.on ? COLOR.mintLight : COLOR.amberLight;
    for (let i = 0; i < path.length; i += 3) {
      const p = path[i];
      const age = (time - p.t) / TAIL;
      const h = Math.sin(p.t * 917.3) * 43758.5;
      const f = h - Math.floor(h);
      const q = Math.max(1.2, 0.006 * v.s * (1 - age));
      const side = (f - 0.5) * 2 * (0.4 + age) * r * 1.1;
      ctx.globalAlpha = (1 - age) * 0.9;
      ctx.fillRect(X(v, p.x) + side, Y(v, p.y) + side * (f > 0.5 ? -0.7 : 0.7), q, q);
    }
    ctx.globalAlpha = 1;
  }
  halo(ctx, v, o.x, o.y, o.r * 2.7, main, s.on ? 0.85 : 0.55);
  drawFlame(ctx, x, y, r, (m.fly ?? -Math.PI / 4) + Math.PI, s.on, opt.reduced ? 0 : time);
  disc(ctx, v, o.x, o.y, o.r * 1.07, COLOR.ink);
  const img = sprite('comet', 220, 220, 1, (g) => { g.translate(110, 110); g.scale(108, 108); paintComet(g); });
  ctx.drawImage(img, x - r, y - r, r * 2, r * 2);
  ctx.lineWidth = Math.max(2, r * 0.09);
  ctx.strokeStyle = s.on ? COLOR.mint : COLOR.paper;
  circle(ctx, x, y, r - ctx.lineWidth / 2);
  ctx.stroke();

  drawReticle(ctx, x, y, r, m.lock, opt.reduced ? 0 : time, v);
  if (s.on && held > 0.35 && !opt.quiet) {
    const below = o.y + o.r * 1.75 + 0.03 < s.arena.h - 0.02;
    const ty = below ? o.y + o.r * 1.6 + 0.028 : o.y - o.r * 1.6 - 0.028;
    label(ctx, v, `LOCKED ${held.toFixed(1)}s`, o.x, ty, 0.034, COLOR.mint, 800, { spacing: 0.05, halo: 0.75 });
  }
}

// Fire around the back of the rock. It is there even when the comet is slow.
function drawFlame(ctx, x, y, r, back, on, time) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(back);
  const drop = (len, wide, turn, color) => {
    const a = Math.cos(turn);
    const b = Math.sin(turn);
    const at = (px, py) => [(px * a - py * b) * r, (px * b + py * a) * r];
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(...at(-0.1, -wide));
    ctx.quadraticCurveTo(...at(len * 0.45, -wide * 0.95), ...at(len, 0));
    ctx.quadraticCurveTo(...at(len * 0.45, wide * 0.95), ...at(-0.1, wide));
    ctx.closePath();
    ctx.fill();
  };
  const w1 = Math.sin(time * 15) * 0.1;
  const w2 = Math.sin(time * 19 + 2) * 0.1;
  const outer = on ? '#2fcfae' : '#ef7f26';
  drop(2.6 + w1, 1.1, 0, 'rgba(8, 12, 36, 0.28)');
  drop(1.75 + w2, 0.62, 0.42, outer);
  drop(1.75 + w1, 0.62, -0.42, outer);
  drop(2.45 + w1, 1, 0, outer);
  drop(1.95 + w2, 0.78, w1 * 0.4, on ? '#8dfbe0' : COLOR.amber);
  drop(1.5 + w1, 0.52, w2 * 0.5, '#fff4d2');
  ctx.restore();
}

// Four brackets. They swing around while searching and snap shut on a lock.
function drawReticle(ctx, x, y, r, lock, time, v) {
  const R = r * lerp(1.7, 1.3, lock);
  const turn = (1 - lock) * (0.35 * Math.sin(time * 1.9)) + Math.PI / 4;
  const span = lerp(0.36, 0.52, lock);
  for (const [color, width] of [[COLOR.ink, 0.018], [lock > 0.5 ? COLOR.mint : COLOR.paper, 0.0092]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(color === COLOR.ink ? 5 : 2.5, width * v.s);
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = turn + (i * Math.PI) / 2;
      ctx.moveTo(x + Math.cos(a - span) * R, y + Math.sin(a - span) * R);
      ctx.arc(x, y, R, a - span, a + span);
      ctx.moveTo(x + Math.cos(a) * R, y + Math.sin(a) * R);
      const tip = R - r * 0.15; // a short pin that points at the rock
      ctx.lineTo(x + Math.cos(a) * tip, y + Math.sin(a) * tip);
    }
    ctx.stroke();
  }
}

// ---------- RADAR: a dark scope with small craft ----------

function scopePicture(ctx, v, arena) {
  const s = Math.round(v.s);
  const w = Math.ceil(arena.w * s);
  const h = Math.ceil(arena.h * s);
  return sprite(`scope${arena.w.toFixed(3)}-${s}`, w, h, pixelRatio(ctx), (g) => {
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.hypot(cx, cy);
    const edge = 0.028 * s;
    rrect(g, 0, 0, w, h, edge);
    g.fillStyle = turned(g, cx, cy, -0.9);
    g.fill();
    rrect(g, 0.006 * s, 0.006 * s, w - 0.012 * s, h - 0.012 * s, edge * 0.8);
    const field = g.createRadialGradient(cx, cy, 0, cx, cy, R);
    field.addColorStop(0, '#11305a');
    field.addColorStop(0.55, '#0b1b43');
    field.addColorStop(1, '#070c26');
    g.fillStyle = field;
    g.fill();
    g.save();
    g.clip();
    g.lineWidth = Math.max(1, 0.0022 * s);
    for (let i = 1; i * 0.16 * s < R; i++) {
      g.strokeStyle = `rgba(77, 240, 200, ${i % 2 ? 0.16 : 0.26})`;
      circle(g, cx, cy, i * 0.16 * s);
      g.stroke();
    }
    g.strokeStyle = 'rgba(77, 240, 200, 0.17)';
    g.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 6;
      g.moveTo(cx - Math.cos(a) * R, cy - Math.sin(a) * R);
      g.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
    }
    g.stroke();
    // Distance marks on the cross lines.
    g.strokeStyle = 'rgba(77, 240, 200, 0.4)';
    g.beginPath();
    for (let q = -20; q <= 20; q++) {
      const d = q * 0.04 * s;
      const t = (q % 4 ? 0.006 : 0.012) * s;
      g.moveTo(cx + d, cy - t); g.lineTo(cx + d, cy + t);
      g.moveTo(cx - t, cy + d); g.lineTo(cx + t, cy + d);
    }
    g.stroke();
    g.restore();
    // Bezel ticks.
    g.strokeStyle = 'rgba(147, 163, 226, 0.75)';
    g.lineWidth = Math.max(1, 0.002 * s);
    g.beginPath();
    for (let x = 0.05 * s; x < w - 0.04 * s; x += 0.05 * s) { g.moveTo(x, 0.009 * s); g.lineTo(x, 0.02 * s); g.moveTo(x, h - 0.009 * s); g.lineTo(x, h - 0.02 * s); }
    for (let y = 0.05 * s; y < h - 0.04 * s; y += 0.05 * s) { g.moveTo(0.009 * s, y); g.lineTo(0.02 * s, y); g.moveTo(w - 0.009 * s, y); g.lineTo(w - 0.02 * s, y); }
    g.stroke();
  });
}

const sweepPicture = () => sprite('sweep', 400, 400, 1, (g) => {
  g.translate(200, 200);
  if (g.createConicGradient) {
    const beam = g.createConicGradient(0, 0, 0);
    beam.addColorStop(0, 'rgba(77, 240, 200, 0)');
    beam.addColorStop(0.8, 'rgba(77, 240, 200, 0)');
    beam.addColorStop(0.93, 'rgba(77, 240, 200, 0.1)');
    beam.addColorStop(1, 'rgba(77, 240, 200, 0.36)');
    g.fillStyle = beam;
    circle(g, 0, 0, 200);
    g.fill();
  } else for (let i = 0; i < 70; i++) {
    const a = -(i / 70) * 1.15;
    g.fillStyle = `rgba(77, 240, 200, ${(0.34 * (1 - i / 70) ** 1.7).toFixed(3)})`;
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, 200, a - 0.0165, a);
    g.closePath();
    g.fill();
  }
  g.strokeStyle = 'rgba(211, 255, 243, 0.75)';
  g.lineWidth = 0.8;
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(200, 0);
  g.stroke();
});

// A small craft seen from above, nose up, inside a circle of radius 1.
const CRAFT = [[0, -0.8], [0.15, -0.42], [0.17, -0.16], [0.76, 0.24], [0.76, 0.42], [0.17, 0.26], [0.13, 0.5], [0.34, 0.68], [0.34, 0.78], [0, 0.7]];
function craft(ctx, x, y, r, angle, color) {
  const c = Math.cos(angle) * r;
  const s = Math.sin(angle) * r;
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < CRAFT.length; i++) ctx.lineTo(x + CRAFT[i][0] * c - CRAFT[i][1] * s, y + CRAFT[i][0] * s + CRAFT[i][1] * c);
  for (let i = CRAFT.length - 2; i > 0; i--) ctx.lineTo(x - CRAFT[i][0] * c - CRAFT[i][1] * s, y - CRAFT[i][0] * s + CRAFT[i][1] * c);
  ctx.closePath();
  ctx.fill();
}

function roundMark(ctx, v, x, y, kind) {
  const r = 0.0135;
  disc(ctx, v, x, y, r * 1.35, 'rgba(8, 12, 36, 0.8)');
  if (kind === 'full') {
    disc(ctx, v, x, y, r, COLOR.mint);
    tick(ctx, v, x, y, r * 0.95, COLOR.ink, 0.004);
  } else if (kind === 'partial') {
    ring(ctx, v, x, y, r, COLOR.amber, 0.0035);
    ctx.fillStyle = COLOR.amber;
    ctx.beginPath();
    ctx.arc(X(v, x), Y(v, y), r * v.s, Math.PI / 2, Math.PI * 1.5);
    ctx.fill();
  } else if (kind === 'missed') cross(ctx, v, x, y, r * 1.7, COLOR.coral, 0.0055);
  else ring(ctx, v, x, y, r * 0.9, kind === 'now' ? COLOR.paper : 'rgba(245, 247, 255, 0.4)', kind === 'now' ? 0.005 : 0.003);
}

function drawAware(ctx, s, v, time, fx, opt) {
  const m = recall(s, time);
  const r = s.cfg.r;
  const cx = s.arena.w / 2;
  const cy = s.arena.h / 2;
  const w = s.arena.w * v.s;
  const h = s.arena.h * v.s;
  ctx.drawImage(scopePicture(ctx, v, s.arena), v.ox, v.oy, w, h);
  const turn = opt.reduced ? -0.9 : (time * 1.5) % TAU;
  const inset = 0.007 * v.s;
  if (!opt.reduced) {
    const R = Math.hypot(w, h) / 2;
    ctx.save();
    rrect(ctx, v.ox + inset, v.oy + inset, w - inset * 2, h - inset * 2, 0.022 * v.s);
    ctx.clip();
    ctx.translate(X(v, cx), Y(v, cy));
    ctx.rotate(turn);
    ctx.drawImage(sweepPicture(), -R, -R, R * 2, R * 2);
    ctx.restore();
  }

  const left = s.need - s.picks;
  const result = s.phase === 'reveal' && s.roundResults ? s.roundResults[s.round] : null;
  let text = '';
  let color = COLOR.paper;
  if (s.phase === 'mark') { text = s.need === 1 ? 'REMEMBER THIS ONE' : `REMEMBER THESE ${s.need}`; color = COLOR.amber; }
  else if (s.phase === 'shuffle') { text = 'FOLLOW THEM'; }
  else if (s.phase === 'pick') { text = `PICK ${left}`; color = COLOR.mint; }
  else if (result) {
    text = { full: 'ALL FOUND', partial: `${result.correct} OF ${result.need} FOUND`, missed: 'LOST THEM' }[result.outcome] || '';
    color = { full: COLOR.mint, partial: COLOR.amber, missed: COLOR.coral }[result.outcome] || COLOR.paper;
  }
  // The headline moves to the bottom when craft stand in its way.
  if (m.phase !== s.phase || m.round !== s.round) {
    m.phase = s.phase;
    const wide = s.phase === 'mark' ? 0.34 : 0.2;
    const crowd = (y0, y1) => s.dots.reduce((n, d) => n + (Math.abs(d.x - cx) < wide + r && d.y > y0 - r && d.y < y1 + r ? (d.marked && s.phase !== 'pick' ? 10 : 1) : 0), 0);
    m.low = s.phase !== 'shuffle' && crowd(0.03, 0.14) > crowd(s.arena.h - 0.14, s.arena.h - 0.03);
  }
  const hy = m.low ? s.arena.h - 0.112 : 0.066;
  // While craft must be followed, the words step back when one flies through them.
  const wordsOf = text.length * 0.018 + r;
  const crossed = s.phase === 'shuffle' && s.dots.some((d) => Math.abs(d.x - cx) < wordsOf && Math.abs(d.y - hy - 0.02) < 0.07 + r);
  m.fade = clamp((m.fade ?? 0) + (crossed ? 1 : -1) * m.dt * 6);
  const headline = () => {
    if (!text) return;
    ctx.globalAlpha = 1 - 0.8 * m.fade;
    label(ctx, v, text, cx, hy, s.phase === 'pick' ? 0.06 : 0.046, color, 900, { spacing: 0.05 });
    ctx.globalAlpha = 1;
  };
  const marks = () => s.cfg.rounds.forEach((_, i) => {
    const done = s.roundResults ? s.roundResults[i] : null;
    const kind = done ? done.outcome : i < s.round || (i === s.round && s.phase === 'reveal') ? 'full' : i === s.round ? 'now' : 'todo';
    roundMark(ctx, v, cx + (i - (s.cfg.rounds.length - 1) / 2) * 0.05, hy + 0.056, kind);
  });
  // Craft stay on top while they must be followed or picked. The words stay on top when they are the message.
  const wordsFirst = s.phase === 'mark' || s.phase === 'reveal';
  if (!wordsFirst) { headline(); marks(); }

  if (s.phase === 'pick') {
    // Time left to answer: the edge of the scope runs out.
    const k = clamp(1 - s.phaseT / s.cfg.pick);
    const x0 = v.ox + inset;
    const y0 = v.oy + inset;
    const ww = w - inset * 2;
    const hh = h - inset * 2;
    const half = ww + hh; // from the middle of the top to the middle of the bottom
    ctx.lineWidth = Math.max(4, 0.011 * v.s);
    ctx.strokeStyle = k < 0.34 ? COLOR.coral : COLOR.mint;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    ctx.setLineDash([half * k, half * 2]);
    for (const side of [1, -1]) {
      ctx.beginPath();
      const mx = x0 + ww / 2;
      ctx.moveTo(mx, y0 + hh);
      const ex = mx + (side * ww) / 2;
      const bend = 0.024 * v.s;
      ctx.arcTo(ex, y0 + hh, ex, y0, bend);
      ctx.arcTo(ex, y0, mx, y0, bend);
      ctx.lineTo(mx, y0);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  if (m.round !== s.round) { m.round = s.round; m.heading = []; }
  s.dots.forEach((d, i) => {
    // Turn smoothly after a bounce.
    const goal = Math.atan2(d.vx, -d.vy);
    if (m.heading[i] == null) m.heading[i] = goal;
    let diff = (goal - m.heading[i]) % TAU;
    if (diff > Math.PI) diff -= TAU;
    if (diff < -Math.PI) diff += TAU;
    m.heading[i] += diff * (1 - Math.exp(-14 * m.dt));
    drawBlip(ctx, s, v, d, r, m.heading[i], time, turn, cx, cy, opt);
  });
  if (wordsFirst) { headline(); marks(); }
}

function drawBlip(ctx, s, v, d, r, heading, time, turn, cx, cy, opt) {
  const x = X(v, d.x);
  const y = Y(v, d.y);
  const pr = r * v.s;
  const mark = d.marked && s.phase === 'mark';
  const shown = d.marked && s.phase === 'reveal' && !d.picked;
  if (d.picked) {
    const good = d.marked;
    halo(ctx, v, d.x, d.y, r * 2.2, good ? COLOR.mint : COLOR.coral, 0.6);
    disc(ctx, v, d.x, d.y, r, good ? COLOR.mint : COLOR.coral);
    (good ? tick : cross)(ctx, v, d.x, d.y, r * 1.1, COLOR.ink, 0.0135);
    return;
  }
  if (mark || shown) {
    halo(ctx, v, d.x, d.y, r * 2.6, COLOR.amber, mark ? 0.85 : 0.4);
    disc(ctx, v, d.x, d.y, r, mark ? COLOR.amber : 'rgba(255, 181, 71, 0.22)');
    craft(ctx, x, y, pr, heading, mark ? COLOR.ink : COLOR.amber);
    // Four brackets: shape says "this one", not only the color.
    const R = pr * (1.42 + (opt.reduced || shown ? 0 : 0.1 * Math.sin(time * 11)));
    ctx.strokeStyle = COLOR.amber;
    ctx.lineWidth = Math.max(2.5, 0.0075 * v.s);
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      ctx.moveTo(x + Math.cos(a - 0.45) * R, y + Math.sin(a - 0.45) * R);
      ctx.arc(x, y, R, a - 0.45, a + 0.45);
    }
    ctx.stroke();
    if (shown) label(ctx, v, 'MISSED', d.x, d.y + (d.y > s.arena.h - 0.13 ? -r * 1.95 : r * 1.95), 0.031, COLOR.amberLight, 800, { spacing: 0.04 });
    return;
  }
  // The sweep line wakes every craft it passes.
  let behind = (turn - Math.atan2(d.y - cy, d.x - cx)) % TAU;
  if (behind < 0) behind += TAU;
  const wake = opt.reduced ? 0.3 : clamp(1 - behind / 1.4);
  disc(ctx, v, d.x, d.y, r, '#17325c');
  ctx.globalAlpha = 0.3 * wake;
  disc(ctx, v, d.x, d.y, r, COLOR.mint);
  ctx.globalAlpha = 1;
  ring(ctx, v, d.x, d.y, r - 0.0025, s.phase === 'pick' ? COLOR.paper : 'rgba(211, 255, 243, 0.8)', s.phase === 'pick' ? 0.0062 : 0.0042);
  craft(ctx, x, y, pr, heading, COLOR.paper);
}

// ---------- SYNC: a machined dial with a gate ----------

const TRACK_R = 0.3;

function paintDial(g) {
  g.fillStyle = COLOR.inkDeep;
  circle(g, 0, 0, 0.408);
  g.fill();
  g.fillStyle = turned(g, 0, 0);
  circle(g, 0, 0, 0.402);
  g.fill();
  // Grip on the rim.
  g.strokeStyle = 'rgba(5, 8, 24, 0.6)';
  g.lineWidth = 0.0036;
  g.beginPath();
  for (let i = 0; i < 120; i++) {
    const a = (i / 120) * TAU;
    g.moveTo(Math.cos(a) * 0.387, Math.sin(a) * 0.387);
    g.lineTo(Math.cos(a) * 0.402, Math.sin(a) * 0.402);
  }
  g.stroke();
  const face = g.createRadialGradient(0, -0.1, 0.05, 0, 0, 0.376);
  face.addColorStop(0, '#26336e');
  face.addColorStop(1, '#0f1640');
  g.fillStyle = face;
  circle(g, 0, 0, 0.376);
  g.fill();
  g.strokeStyle = COLOR.inkDeep;
  g.lineWidth = 0.004;
  g.stroke();
  for (const [every, from, color, width] of [[1, 0.355, 'rgba(147, 163, 226, 0.6)', 0.0024], [5, 0.348, COLOR.paper, 0.0042]]) {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    for (let i = 0; i < 60; i += every) {
      const a = (i / 60) * TAU;
      g.moveTo(Math.cos(a) * from, Math.sin(a) * from);
      g.lineTo(Math.cos(a) * 0.368, Math.sin(a) * 0.368);
    }
    g.stroke();
  }
  // The groove the marker runs in.
  g.strokeStyle = '#060a20';
  g.lineWidth = 0.074;
  circle(g, 0, 0, TRACK_R);
  g.stroke();
  g.lineWidth = 0.003;
  g.strokeStyle = 'rgba(147, 163, 226, 0.75)';
  circle(g, 0, 0, TRACK_R - 0.037);
  g.stroke();
  g.strokeStyle = 'rgba(85, 102, 174, 0.75)';
  circle(g, 0, 0, TRACK_R + 0.037);
  g.stroke();
  g.strokeStyle = 'rgba(147, 163, 226, 0.16)';
  g.lineWidth = 0.002;
  circle(g, 0, 0, TRACK_R);
  g.stroke();
  // Inner plate.
  g.fillStyle = turned(g, 0, 0, 0.5);
  circle(g, 0, 0, 0.258);
  g.fill();
  g.fillStyle = 'rgba(20, 27, 68, 0.62)';
  circle(g, 0, 0, 0.255);
  g.fill();
  g.strokeStyle = 'rgba(5, 8, 24, 0.35)';
  g.lineWidth = 0.0015;
  for (let r = 0.18; r < 0.255; r += 0.008) { circle(g, 0, 0, r); g.stroke(); }
  g.fillStyle = turned(g, 0, 0, 2.2);
  circle(g, 0, 0, 0.172);
  g.fill();
  g.fillStyle = '#080d28';
  circle(g, 0, 0, 0.16);
  g.fill();
}

function arcBand(ctx, x, y, r, half, a0, a1) {
  ctx.beginPath();
  ctx.arc(x, y, r + half, a0, a1);
  ctx.arc(x, y, r - half, a1, a0, true);
  ctx.closePath();
}

function drawTiming(ctx, s, v, time, fx, opt) {
  const m = recall(s, time);
  const cx = s.arena.w / 2;
  const cy = s.arena.h / 2;
  const x = X(v, cx);
  const y = Y(v, cy);
  const u = v.s;
  const R = TRACK_R * u;
  const rem = remainingOf(s, opt);
  if (rem <= 3) {
    const room = (s.arena.w - 0.82) / 2;
    finalCount(ctx, v, s, rem, room > 0.24 ? [[room / 2, cy, 0.34], [s.arena.w - room / 2, cy, 0.34]] : [[cx, Math.max(0.12, (cy - 0.41) / 2 - 0.03), 0.22]], opt);
  }
  if (s.hits > m.hits) {
    m.hitT = time;
    m.oldPhi = m.phi;
    m.oldHw = m.hw;
    m.sharp = s.lastPrecision >= 0.8;
  }
  if (s.misses > m.misses) { m.missT = time; m.missAt = s.theta; }
  m.hits = s.hits;
  m.misses = s.misses;
  m.phi = s.phi;
  m.hw = s.hw;
  const since = time - m.hitT;
  const wrong = time - m.missT;

  halo(ctx, v, cx, cy, 0.56, '#0a1030', 0.6);
  part(ctx, v, 'dial', 0.43, cx, cy, paintDial);

  // Streak lamps around the display.
  const lit = Math.min(10, s.streak);
  for (let pass = 0; pass < 2; pass++) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      if ((i < lit) !== (pass === 1)) continue;
      const a = -TAU / 4 + (i / 10) * TAU;
      const q = 0.0105 * u;
      const px = x + Math.cos(a) * 0.214 * u;
      const py = y + Math.sin(a) * 0.214 * u;
      ctx.moveTo(px + q, py);
      ctx.arc(px, py, q, 0, TAU);
    }
    ctx.fillStyle = pass ? (s.streak >= 10 ? COLOR.amberLight : COLOR.amber) : COLOR.inkDeep;
    ctx.fill();
    ctx.lineWidth = Math.max(1, 0.002 * u);
    ctx.strokeStyle = 'rgba(147, 163, 226, 0.5)';
    ctx.stroke();
  }
  if (s.streak >= 10) halo(ctx, v, cx, cy, 0.3, COLOR.amber, opt.reduced ? 0.3 : 0.3 + 0.12 * Math.sin(time * 9));

  // The gate: an amber window, a brighter middle for "dead center", two posts.
  ctx.fillStyle = COLOR.amber;
  arcBand(ctx, x, y, R, 0.034 * u, s.phi - s.hw, s.phi + s.hw);
  ctx.fill();
  ctx.fillStyle = '#fff4d6';
  arcBand(ctx, x, y, R, 0.034 * u, s.phi - s.hw * 0.2, s.phi + s.hw * 0.2);
  ctx.fill();
  ctx.lineCap = 'round';
  for (const [color, width] of [[COLOR.ink, 0.02], [COLOR.paper, 0.0105]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width * u;
    ctx.beginPath();
    for (const side of [-1, 1]) {
      const a = s.phi + side * (s.hw + 0.012);
      ctx.moveTo(x + Math.cos(a) * 0.256 * u, y + Math.sin(a) * 0.256 * u);
      ctx.lineTo(x + Math.cos(a) * 0.344 * u, y + Math.sin(a) * 0.344 * u);
    }
    ctx.stroke();
  }
  // A pointer on the rim, so the eye finds the next gate at once.
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(s.phi);
  ctx.fillStyle = COLOR.ink;
  ctx.beginPath();
  ctx.moveTo(0.349 * u, 0); ctx.lineTo(0.424 * u, -0.036 * u); ctx.lineTo(0.424 * u, 0.036 * u);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = COLOR.amber;
  ctx.beginPath();
  ctx.moveTo(0.36 * u, 0); ctx.lineTo(0.416 * u, -0.025 * u); ctx.lineTo(0.416 * u, 0.025 * u);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // The gate you just hit bursts outward.
  if (since < 0.34 && m.oldPhi != null) {
    const k = since / 0.34;
    const e = 1 - (1 - k) ** 2;
    ctx.globalAlpha = (1 - k) ** 1.3;
    ctx.fillStyle = m.sharp ? COLOR.mint : COLOR.amberLight;
    const grow = opt.reduced ? 0 : e;
    arcBand(ctx, x, y, R + 0.1 * u * grow, 0.034 * u * (1 - 0.6 * k), m.oldPhi - m.oldHw * (1 + 0.5 * grow), m.oldPhi + m.oldHw * (1 + 0.5 * grow));
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // The marker: a hand from the hub, a bead in the groove and its wake.
  const dir = s.dir;
  for (const [span, width, alpha] of [[0.62, 0.026, 0.28], [0.34, 0.02, 0.6]]) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = COLOR.paper;
    ctx.beginPath();
    const n = 9;
    for (let i = 0; i <= n; i++) {
      const a = s.theta - dir * span * (1 - i / n);
      const q = R + width * u * (i / n);
      ctx.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
    }
    for (let i = n; i >= 0; i--) {
      const a = s.theta - dir * span * (1 - i / n);
      const q = R - width * u * (i / n);
      ctx.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(s.theta);
  ctx.beginPath();
  ctx.moveTo(0.166 * u, -0.014 * u); ctx.lineTo(0.3 * u, -0.006 * u); ctx.lineTo(0.3 * u, 0.006 * u); ctx.lineTo(0.166 * u, 0.014 * u);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = COLOR.ink;
  ctx.lineWidth = 0.009 * u;
  ctx.stroke();
  ctx.fillStyle = COLOR.paper;
  ctx.fill();
  ctx.fillStyle = COLOR.ink;
  circle(ctx, R, 0, 0.0405 * u);
  ctx.fill();
  ctx.fillStyle = COLOR.paper;
  circle(ctx, R, 0, 0.0335 * u);
  ctx.fill();
  // Which way it runs.
  ctx.strokeStyle = COLOR.ink;
  ctx.lineWidth = 0.0085 * u;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(R - 0.013 * u, -dir * 0.007 * u); ctx.lineTo(R, dir * 0.009 * u); ctx.lineTo(R + 0.013 * u, -dir * 0.007 * u);
  ctx.stroke();
  ctx.restore();

  // A miss leaves its mark in the groove.
  if (wrong < 0.4 && m.missAt != null) {
    ctx.globalAlpha = clamp((0.4 - wrong) * 5);
    const px = cx + Math.cos(m.missAt) * TRACK_R;
    const py = cy + Math.sin(m.missAt) * TRACK_R;
    cross(ctx, v, px, py, 0.05, COLOR.ink, 0.02);
    cross(ctx, v, px, py, 0.05, COLOR.coral, 0.011);
    ring(ctx, v, cx, cy, 0.166, COLOR.coral, 0.013);
    ctx.globalAlpha = 1;
  }

  // The display in the hub.
  const punch = opt.reduced ? 1 : 1 + 0.32 * (1 - clamp(since / 0.15)) ** 2;
  label(ctx, v, `${s.hits}`, cx, cy - 0.022, 0.15 * punch, since < 0.3 && m.sharp ? COLOR.mint : COLOR.paper, 900, { halo: 0 });
  const low = wrong < 0.4 ? 'OFF' : s.streak >= 2 ? `STREAK ${s.streak}` : 'ON TIME';
  label(ctx, v, low, cx, cy + 0.078, 0.034, wrong < 0.4 ? COLOR.coral : s.streak >= 2 ? COLOR.amber : COLOR.soft, 800, { halo: 0, spacing: 0.04 });
}

// ---------- entry points ----------

const DRAW = { react: drawReact, flick: drawFlick, track: drawTrack, aware: drawAware, timing: drawTiming };

/**
 * Draws the active drill.
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} drill drill state
 * @param {{ox: number, oy: number, s: number}} view arena units to pixels
 * @param {number} time seconds
 * @param {object} fx from createFx()
 * @param {{reduced?: boolean, remaining?: number, hang?: number, quiet?: boolean}} [opt] remaining: seconds left, taken from the
 *   drill when missing; hang: the height in pixels the SNAP signal hangs from (default: the top of the screen);
 *   quiet: no big countdown right now
 */
export function drawDrill(ctx, drill, view, time, fx, opt = {}) {
  if (!drill) return;
  ctx.save();
  if (fx && fx.flash > 0.005 && !opt.reduced) {
    // A light behind everything you aim at.
    const k = pixelRatio(ctx);
    ctx.globalAlpha = Math.min(0.3, fx.flash);
    ctx.globalCompositeOperation = 'screen'; // light, not paint
    ctx.fillStyle = fx.flashColor;
    ctx.fillRect(0, 0, ctx.canvas.width / k, ctx.canvas.height / k);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
  const left = remainingOf(drill, opt);
  const urgent = left <= 3 && left > 0 ? (opt.reduced ? 0.5 : 0.35 + 0.65 * (1 - ((3 - left) % 1))) : 0;
  if (drill.id !== 'aware') drawArenaFrame(ctx, view, drill.arena, { urgent, hot: drill.streak >= 10 ? 1 : 0 });
  DRAW[drill.id](ctx, drill, view, time, fx, opt);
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
