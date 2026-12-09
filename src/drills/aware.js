// RADAR: awareness drill. Some dots light up, then every dot looks the same
// and drifts. When they stop, pick the ones that were lit. Three rounds, each
// with more dots to follow.

import { clamp, dist, TAU } from '../util.js';
import { randRange } from '../rng.js';

export const AWARE_CFG = Object.freeze({
  rounds: [[6, 1], [7, 2], [8, 3]], // [dots, lit dots]
  mark: 0.9, // seconds the lit dots are shown
  shuffle: 2.0, // seconds of drifting
  pick: 3.0, // seconds allowed to answer
  reveal: 0.7,
  r: 0.05,
  speed: 0.42, // arena units per second
  pickReach: 1.4, // a press this many radii from a dot still selects it
  wrongCost: 0.5, // a wrong pick cancels half a right one
});

export function totalMarked(cfg = AWARE_CFG) {
  return cfg.rounds.reduce((sum, [, k]) => sum + k, 0);
}

function beginRound(s) {
  const { cfg, rng, arena } = s;
  const [count, lit] = cfg.rounds[s.round];
  const pad = cfg.r * 1.6;
  const dots = [];
  for (let i = 0; i < count; i++) {
    let x = 0;
    let y = 0;
    for (let tries = 0; tries < 60; tries++) {
      x = randRange(rng, pad, arena.w - pad);
      y = randRange(rng, pad, arena.h - pad);
      if (dots.every((d) => dist(x, y, d.x, d.y) > cfg.r * 3)) break;
    }
    const a = rng() * TAU;
    dots.push({ x, y, vx: Math.cos(a) * cfg.speed, vy: Math.sin(a) * cfg.speed, marked: i < lit, picked: false });
  }
  s.dots = dots;
  s.need = lit;
  s.picks = 0;
  s.phase = 'mark';
  s.phaseT = 0;
}

function moveDots(s, dt) {
  const { arena, cfg, dots } = s;
  const r = cfg.r;
  for (const d of dots) {
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    if (d.x < r) { d.x = r; d.vx = Math.abs(d.vx); }
    if (d.x > arena.w - r) { d.x = arena.w - r; d.vx = -Math.abs(d.vx); }
    if (d.y < r) { d.y = r; d.vy = Math.abs(d.vy); }
    if (d.y > arena.h - r) { d.y = arena.h - r; d.vy = -Math.abs(d.vy); }
  }
  // Equal-mass elastic bounce, so dots never overlap when they stop.
  for (let i = 0; i < dots.length; i++) {
    for (let j = i + 1; j < dots.length; j++) {
      const a = dots[i];
      const b = dots[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const gap = Math.hypot(dx, dy);
      const min = r * 2.3;
      if (gap > 0 && gap < min) {
        const nx = dx / gap;
        const ny = dy / gap;
        const rel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
        if (rel > 0) {
          a.vx -= rel * nx; a.vy -= rel * ny;
          b.vx += rel * nx; b.vy += rel * ny;
        }
        const push = (min - gap) / 2;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
      }
    }
  }
}

export function create(rng, arena, cfg = AWARE_CFG) {
  const s = {
    id: 'aware', cfg, rng, arena, t: 0, done: false,
    round: 0, phase: 'mark', phaseT: 0, dots: [], need: 0, picks: 0,
    correct: 0, wrong: 0,
  };
  beginRound(s);
  return s;
}

export function step(s, dt) {
  const ev = [];
  if (s.done) return ev;
  const { cfg } = s;
  s.t += dt;
  s.phaseT += dt;
  if (s.phase === 'mark' && s.phaseT >= cfg.mark) {
    s.phase = 'shuffle';
    s.phaseT = 0;
    ev.push({ type: 'shuffle' });
  } else if (s.phase === 'shuffle') {
    moveDots(s, dt);
    if (s.phaseT >= cfg.shuffle) {
      s.phase = 'pick';
      s.phaseT = 0;
      ev.push({ type: 'pick' });
    }
  } else if (s.phase === 'pick' && s.phaseT >= cfg.pick) {
    s.phase = 'reveal';
    s.phaseT = 0;
    ev.push({ type: 'miss' });
  } else if (s.phase === 'reveal' && s.phaseT >= cfg.reveal) {
    s.round += 1;
    if (s.round >= cfg.rounds.length) {
      s.done = true;
      ev.push({ type: 'done' });
    } else {
      beginRound(s);
      ev.push({ type: 'round' });
    }
  }
  return ev;
}

export function input(s, e) {
  const ev = [];
  if (s.done || e.type !== 'down' || s.phase !== 'pick') return ev;
  const reach = s.cfg.r * s.cfg.pickReach + (e.slop || 0);
  let best = null;
  let bestD = Infinity;
  for (const d of s.dots) {
    if (d.picked) continue;
    const dd = dist(e.x, e.y, d.x, d.y);
    if (dd <= reach && dd < bestD) { best = d; bestD = dd; }
  }
  if (!best) return ev;
  best.picked = true;
  s.picks += 1;
  if (best.marked) {
    s.correct += 1;
    ev.push({ type: 'hit', x: best.x, y: best.y, streak: s.correct });
  } else {
    s.wrong += 1;
    ev.push({ type: 'miss', x: best.x, y: best.y });
  }
  if (s.picks >= s.need) {
    s.phase = 'reveal';
    s.phaseT = 0;
  }
  return ev;
}

export function score(s) {
  const total = totalMarked(s.cfg);
  const net = Math.max(0, s.correct - s.cfg.wrongCost * s.wrong);
  return {
    score: Math.round(100 * clamp(net / total)),
    stats: { correct: s.correct, wrong: s.wrong, total },
  };
}

export function progress(s) {
  const { cfg } = s;
  const per = cfg.mark + cfg.shuffle + cfg.pick + cfg.reveal;
  const into = { mark: 0, shuffle: cfg.mark, pick: cfg.mark + cfg.shuffle, reveal: cfg.mark + cfg.shuffle + cfg.pick }[s.phase] + Math.min(s.phaseT, cfg.pick);
  return clamp((s.round + clamp(into / per)) / cfg.rounds.length);
}

export function summary(s) {
  const { stats } = score(s);
  const w = stats.wrong ? ` · ${stats.wrong} wrong` : '';
  return `Found ${stats.correct} of ${stats.total}${w}`;
}
