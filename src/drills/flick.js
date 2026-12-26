// FLICK: aim drill. One target at a time, each far from the last.
// Targets shrink while you keep hitting and grow back after a miss.

import { clamp, dist } from '../util.js';
import { randRange } from '../rng.js';

export const FLICK_CFG = Object.freeze({
  duration: 13,
  r0: 0.075, // starting radius, in arena units (short side = 1)
  rMin: 0.036,
  shrink: 0.95,
  grow: 1.12,
  life: 1.5, // seconds before an untouched target moves away
  minJump: 0.38, // minimum distance between consecutive targets
  margin: 0.06,
  missCost: 0.5, // a miss cancels half a hit
  full: 34, // net hits for full marks: about 0.38 s per target
});

function spawn(s) {
  const { cfg, rng, arena } = s;
  const r = s.r;
  // The spawn area uses the starting radius, not the current one, so target k
  // lands on the same spot for every player of the same seed.
  const pad = cfg.margin + cfg.r0;
  let x = arena.w / 2;
  let y = arena.h / 2;
  for (let i = 0; i < 24; i++) {
    x = randRange(rng, pad, arena.w - pad);
    y = randRange(rng, pad, arena.h - pad);
    if (!s.target || dist(x, y, s.target.x, s.target.y) >= cfg.minJump) break;
  }
  s.target = { x, y, r, born: s.t };
}

export function create(rng, arena, cfg = FLICK_CFG) {
  const s = {
    id: 'flick', cfg, rng, arena, t: 0, done: false,
    r: cfg.r0, target: null, hits: 0, misses: 0, expired: 0, streak: 0, bestStreak: 0,
  };
  spawn(s);
  return s;
}

export function step(s, dt) {
  const ev = [];
  if (s.done) return ev;
  s.t += dt;
  if (s.t >= s.cfg.duration) {
    s.done = true;
    ev.push({ type: 'done' });
    return ev;
  }
  if (s.t - s.target.born > s.cfg.life) {
    s.expired += 1;
    s.streak = 0;
    ev.push({ type: 'expire', x: s.target.x, y: s.target.y });
    spawn(s);
  }
  return ev;
}

export function input(s, e) {
  const ev = [];
  if (s.done || e.type !== 'down') return ev;
  const { cfg, target } = s;
  if (dist(e.x, e.y, target.x, target.y) <= target.r + (e.slop || 0)) {
    s.hits += 1;
    s.streak += 1;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
    s.r = Math.max(cfg.rMin, s.r * cfg.shrink);
    ev.push({ type: 'hit', x: target.x, y: target.y, streak: s.streak });
    spawn(s);
  } else {
    s.misses += 1;
    s.streak = 0;
    s.r = Math.min(cfg.r0, s.r * cfg.grow);
    ev.push({ type: 'miss', x: e.x, y: e.y });
  }
  return ev;
}

/** The score so far, 0 to 100, not rounded. A miss takes a little back. */
export const running = (s) => 100 * clamp((s.hits - s.cfg.missCost * s.misses) / s.cfg.full);

export function score(s) {
  const shots = s.hits + s.misses;
  return {
    score: Math.round(running(s)),
    stats: { hits: s.hits, misses: s.misses, expired: s.expired, bestStreak: s.bestStreak, accuracy: shots ? Math.round((100 * s.hits) / shots) : 0 },
  };
}

export const progress = (s) => clamp(s.t / s.cfg.duration);

export function summary(s) {
  const { stats } = score(s);
  return `${stats.hits} hit${stats.hits === 1 ? '' : 's'} · ${stats.accuracy}% accuracy · best streak ${stats.bestStreak}`;
}
