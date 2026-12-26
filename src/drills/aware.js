// RADAR: awareness drill. Some dots light up, then every dot looks the same
// and drifts. When they stop, pick the ones that were lit. Three rounds, each
// with more or faster dots to follow. A quick right answer is worth a little
// more than a slow one.

import { clamp, dist, TAU } from '../util.js';
import { randRange } from '../rng.js';

export const AWARE_CFG = Object.freeze({
  rounds: [[7, 2], [8, 3], [9, 3]], // [dots, lit dots]
  mark: 1.0, // seconds the lit dots are shown
  shuffle: 2.0, // seconds of drifting
  pick: 3.0, // seconds allowed to answer
  reveal: 0.8, // shows what was right, and whether the round was full, partial or missed
  r: 0.05,
  speed: 0.42, // arena units per second in the first round
  ramp: 1.12, // each later round is this much faster
  pickReach: 1.4, // a press this many radii from a dot still selects it
  wrongCost: 0.5, // a wrong pick cancels half a right one
  quickShare: 0.15, // share of a right pick that depends on speed
  quickFull: 0.4, // seconds since the last pick for the whole speed share
  quickNone: 1.4, // and for none of it
});

export function totalMarked(cfg = AWARE_CFG) {
  return cfg.rounds.reduce((sum, [, k]) => sum + k, 0);
}

function beginRound(s) {
  const { cfg, rng, arena } = s;
  const [count, lit] = cfg.rounds[s.round];
  const speed = cfg.speed * cfg.ramp ** s.round;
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
    dots.push({ x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, marked: i < lit, picked: false });
  }
  s.dots = dots;
  s.need = lit;
  s.picks = 0;
  s.roundCorrect = 0;
  s.roundWrong = 0;
  s.lastPickT = 0;
  s.phase = 'mark';
  s.phaseT = 0;
}

/**
 * Closes the answer phase. The result goes into `s.roundResults`, so during the
 * reveal `s.roundResults[s.round]` says how this round went:
 * full (every lit dot, no wrong pick), partial (some) or missed (none).
 */
function endRound(s) {
  const correct = s.roundCorrect;
  const outcome = correct === s.need ? 'full' : correct > 0 ? 'partial' : 'missed';
  s.roundResults.push({ outcome, need: s.need, correct, wrong: s.roundWrong });
  s.phase = 'reveal';
  s.phaseT = 0;
  return { type: 'reveal', round: s.round, outcome, need: s.need, correct };
}

/** What a right pick is worth, from 1 - quickShare (slow) to 1 (quick). */
export function pickValue(seconds, cfg = AWARE_CFG) {
  const quick = clamp((cfg.quickNone - seconds) / (cfg.quickNone - cfg.quickFull));
  return 1 - cfg.quickShare + cfg.quickShare * quick;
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
    correct: 0, wrong: 0, value: 0,
    roundCorrect: 0, roundWrong: 0, lastPickT: 0,
    roundResults: [], // one { outcome, need, correct, wrong } per finished round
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
    ev.push({ type: 'miss' }, endRound(s));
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
    s.roundCorrect += 1;
    s.value += pickValue(s.phaseT - s.lastPickT, s.cfg);
    ev.push({ type: 'hit', x: best.x, y: best.y, streak: s.correct });
  } else {
    s.wrong += 1;
    s.roundWrong += 1;
    ev.push({ type: 'miss', x: best.x, y: best.y });
  }
  s.lastPickT = s.phaseT;
  if (s.picks >= s.need) ev.push(endRound(s));
  return ev;
}

/** The score so far, 0 to 100, not rounded. */
export const running = (s) => 100 * clamp((s.value - s.cfg.wrongCost * s.wrong) / totalMarked(s.cfg));

export function score(s) {
  return {
    score: Math.round(running(s)),
    stats: { correct: s.correct, wrong: s.wrong, total: totalMarked(s.cfg) },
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
