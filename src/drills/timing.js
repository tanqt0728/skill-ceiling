// SYNC: timing drill. A marker runs around a ring; press while it is inside
// the bright window. Each hit reverses the marker, speeds it up and narrows
// the next window. Pressing at random costs more than it earns.

import { angDiff, clamp, leadOf, TAU } from '../util.js';
import { randRange } from '../rng.js';

export const TIMING_CFG = Object.freeze({
  duration: 12,
  omega0: 2.3, // marker speed, radians per second
  omegaGain: 1.06,
  omegaMax: 4.6,
  hw0: 0.36, // half-width of the window, radians
  hwShrink: 0.9,
  hwMin: 0.13,
  hwGrow: 1.2,
  hitBase: 0.6, // points for any hit; the rest is for precision
  missCost: 0.3,
  minGap: 1.3, // the next window is at least this far ahead, radians
  full: 16, // points for full marks
});

export function create(rng, arena, cfg = TIMING_CFG) {
  const theta = randRange(rng, 0, TAU);
  return {
    id: 'timing', cfg, rng, arena, t: 0, done: false,
    theta, dir: 1, omega: cfg.omega0, hw: cfg.hw0,
    phi: theta + randRange(rng, cfg.minGap, Math.PI),
    points: 0, hits: 0, misses: 0, streak: 0, bestStreak: 0, perfects: 0, lastPrecision: 0,
  };
}

export function step(s, dt) {
  const ev = [];
  if (s.done) return ev;
  s.t += dt;
  s.theta += s.dir * s.omega * dt;
  if (s.t >= s.cfg.duration) {
    s.done = true;
    ev.push({ type: 'done' });
  }
  return ev;
}

export function input(s, e) {
  const ev = [];
  if (s.done || e.type !== 'down') return ev;
  const { cfg, rng } = s;
  const theta = s.theta + s.dir * s.omega * leadOf(e);
  const off = Math.abs(angDiff(theta, s.phi));
  if (off <= s.hw) {
    const precision = 1 - off / s.hw;
    s.points += cfg.hitBase + (1 - cfg.hitBase) * precision;
    s.hits += 1;
    s.streak += 1;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
    s.lastPrecision = precision;
    if (precision >= 0.8) s.perfects += 1;
    s.omega = Math.min(cfg.omegaMax, s.omega * cfg.omegaGain);
    s.hw = Math.max(cfg.hwMin, s.hw * cfg.hwShrink);
    s.dir = -s.dir;
    s.phi = s.theta + s.dir * randRange(rng, cfg.minGap, Math.PI);
    ev.push({ type: 'hit', streak: s.streak, precision, perfect: precision >= 0.8 });
  } else {
    s.points = Math.max(0, s.points - cfg.missCost);
    s.misses += 1;
    s.streak = 0;
    s.hw = Math.min(cfg.hw0, s.hw * cfg.hwGrow);
    ev.push({ type: 'miss' });
  }
  return ev;
}

/** The score so far, 0 to 100, not rounded. A miss takes a little back. */
export const running = (s) => 100 * clamp(s.points / s.cfg.full);

export function score(s) {
  return {
    score: Math.round(running(s)),
    stats: { hits: s.hits, misses: s.misses, perfects: s.perfects, bestStreak: s.bestStreak },
  };
}

export const progress = (s) => clamp(s.t / s.cfg.duration);

export function summary(s) {
  const { stats } = score(s);
  return `${stats.hits} on time · ${stats.perfects} dead center · ${stats.misses} off`;
}
