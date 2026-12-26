// TRACK: smooth-aim drill. Keep the pointer on a drifting orb that speeds up
// and shrinks. The path is a sum of sine waves, so it is smooth, stays inside
// the arena and is fully determined by the seed.

import { clamp, dist, lerp, TAU } from '../util.js';
import { randRange } from '../rng.js';

export const TRACK_CFG = Object.freeze({
  duration: 12,
  grace: 0.8, // seconds at the start that do not count
  r0: 0.11,
  r1: 0.06,
  speed0: 0.7, // time-warp rate at the start
  speed1: 1.45, // and at the end
  margin: 0.14,
  floor: 0.05, // share of time on target that scores 0: about half a second, so the climb starts almost at once
  span: 0.9, // floor + span scores 100
});

function place(s) {
  const { arena, cfg, path } = s;
  const ax = arena.w / 2 - cfg.margin;
  const ay = arena.h / 2 - cfg.margin;
  s.orb.x = arena.w / 2 + ax * (0.62 * Math.sin(path.fx1 * s.tau + path.px1) + 0.38 * Math.sin(path.fx2 * s.tau + path.px2));
  s.orb.y = arena.h / 2 + ay * (0.62 * Math.sin(path.fy1 * s.tau + path.py1) + 0.38 * Math.sin(path.fy2 * s.tau + path.py2));
  s.orb.r = lerp(cfg.r0, cfg.r1, clamp(s.t / cfg.duration));
}

export function create(rng, arena, cfg = TRACK_CFG) {
  const s = {
    id: 'track', cfg, rng, arena, t: 0, tau: 0, done: false,
    path: {
      fx1: randRange(rng, 0.9, 1.3), fx2: randRange(rng, 2.0, 2.8),
      fy1: randRange(rng, 1.0, 1.4), fy2: randRange(rng, 2.2, 3.0),
      px1: randRange(rng, 0, TAU), px2: randRange(rng, 0, TAU),
      py1: randRange(rng, 0, TAU), py2: randRange(rng, 0, TAU),
    },
    orb: { x: 0, y: 0, r: cfg.r0 },
    pointer: null, slop: 0, on: false, onTime: 0, countTime: 0,
  };
  place(s);
  return s;
}

export function step(s, dt) {
  const ev = [];
  if (s.done) return ev;
  const { cfg } = s;
  s.t += dt;
  s.tau += dt * lerp(cfg.speed0, cfg.speed1, clamp(s.t / cfg.duration));
  place(s);
  const on = !!s.pointer && dist(s.pointer.x, s.pointer.y, s.orb.x, s.orb.y) <= s.orb.r + s.slop;
  if (on !== s.on) ev.push({ type: on ? 'lock' : 'unlock', x: s.orb.x, y: s.orb.y });
  s.on = on;
  if (s.t > cfg.grace) {
    s.countTime += dt;
    if (on) s.onTime += dt;
  }
  if (s.t >= cfg.duration) {
    s.done = true;
    ev.push({ type: 'done' });
  }
  return ev;
}

export function input(s, e) {
  if (s.done) return [];
  if (e.type === 'move' || e.type === 'down') {
    s.pointer = { x: e.x, y: e.y };
    s.slop = e.slop || 0;
  } else if (e.type === 'up') {
    s.pointer = null; // a lifted finger is not on the target
  }
  return [];
}

export function onTargetShare(s) {
  return s.countTime > 0 ? s.onTime / s.countTime : 0;
}

const pointsFor = (share, cfg) => 100 * clamp((share - cfg.floor) / cfg.span);

/**
 * The score so far, 0 to 100, not rounded. It divides by the whole counted
 * time of the drill, not by the time that has passed, so it only ever rises
 * and lands on the final score.
 */
export const running = (s) => pointsFor(s.onTime / (s.cfg.duration - s.cfg.grace), s.cfg);

export function score(s) {
  const share = onTargetShare(s);
  return {
    score: Math.round(pointsFor(share, s.cfg)),
    stats: { onTargetPct: Math.round(share * 100) },
  };
}

export const progress = (s) => clamp(s.t / s.cfg.duration);

export function summary(s) {
  return `On target ${score(s).stats.onTargetPct}% of the time`;
}
