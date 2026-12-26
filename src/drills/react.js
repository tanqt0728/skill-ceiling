// SNAP: reaction drill. Wait for the signal, ignore the fake, press once.
// Pure logic: no DOM, no timers. Time advances only through step().

import { clamp, lerp, leadOf } from '../util.js';

export const REACT_CFG = Object.freeze({
  trials: 5,
  waitMin: 0.9, // seconds before the signal, lower bound
  waitMax: 2.1,
  decoyChance: 0.45, // chance that a trial shows a fake signal first
  decoyDur: 0.3,
  limit: 0.8, // seconds allowed to respond
  minRt: 0.1, // faster than this is a guess, not a reaction
  feedback: 0.55, // pause that shows the result of a trial
  bestMs: 160, // full marks at or below this
  worstMs: 480, // no marks at or above this
});

export function reactPoints(rtSec, cfg = REACT_CFG) {
  if (rtSec == null) return 0;
  const ms = rtSec * 1000;
  return Math.round(100 * clamp((cfg.worstMs - ms) / (cfg.worstMs - cfg.bestMs)));
}

function beginTrial(s) {
  const { cfg, rng } = s;
  s.phase = 'wait';
  s.phaseT = 0;
  s.waitFor = lerp(cfg.waitMin, cfg.waitMax, rng());
  const wantsDecoy = rng() < cfg.decoyChance;
  const at = s.waitFor * lerp(0.25, 0.6, rng());
  // A fake must be over well before the real signal, or it is unfair.
  s.decoyAt = wantsDecoy && at + cfg.decoyDur + 0.3 < s.waitFor ? at : -1;
  s.decoyOn = false;
}

function endTrial(s, outcome, rt) {
  const points = outcome === 'hit' ? reactPoints(rt, s.cfg) : 0;
  s.results.push({ outcome, rt: outcome === 'hit' ? rt : null, points });
  s.phase = 'feedback';
  s.phaseT = 0;
  s.decoyOn = false;
}

export function create(rng, arena, cfg = REACT_CFG) {
  const s = {
    id: 'react', cfg, rng, arena, t: 0, done: false,
    trial: 0, results: [], phase: 'wait', phaseT: 0,
    waitFor: 0, decoyAt: -1, decoyOn: false, goAt: 0,
  };
  beginTrial(s);
  return s;
}

export function step(s, dt) {
  const ev = [];
  if (s.done) return ev;
  s.t += dt;
  s.phaseT += dt;
  const { cfg } = s;
  if (s.phase === 'wait') {
    const decoyNow = s.decoyAt >= 0 && s.phaseT >= s.decoyAt && s.phaseT < s.decoyAt + cfg.decoyDur;
    if (decoyNow && !s.decoyOn) ev.push({ type: 'decoy' });
    s.decoyOn = decoyNow;
    if (s.phaseT >= s.waitFor) {
      s.phase = 'go';
      s.phaseT = 0;
      s.goAt = s.t;
      s.decoyOn = false;
      ev.push({ type: 'go' });
    }
  } else if (s.phase === 'go') {
    if (s.phaseT > cfg.limit) {
      endTrial(s, 'slow', null);
      ev.push({ type: 'miss' });
    }
  } else if (s.phase === 'feedback' && s.phaseT >= cfg.feedback) {
    s.trial += 1;
    if (s.trial >= cfg.trials) {
      s.done = true;
      ev.push({ type: 'done' });
    } else {
      beginTrial(s);
    }
  }
  return ev;
}

export function input(s, e) {
  const ev = [];
  if (s.done || e.type !== 'down') return ev;
  if (s.phase === 'wait') {
    endTrial(s, s.decoyOn ? 'fake' : 'early', null);
    ev.push({ type: 'miss' });
  } else if (s.phase === 'go') {
    const rt = s.t + leadOf(e) - s.goAt;
    if (rt < s.cfg.minRt) {
      endTrial(s, 'early', null);
      ev.push({ type: 'miss' });
    } else {
      endTrial(s, 'hit', rt);
      ev.push({ type: 'hit', streak: s.results.filter((r) => r.outcome === 'hit').length });
    }
  }
  return ev;
}

/** The score so far, 0 to 100, not rounded. */
export const running = (s) => s.results.reduce((sum, r) => sum + r.points, 0) / s.cfg.trials;

export function score(s) {
  const hits = s.results.filter((r) => r.outcome === 'hit');
  const avgMs = hits.length ? Math.round((hits.reduce((a, r) => a + r.rt, 0) / hits.length) * 1000) : null;
  const bestMs = hits.length ? Math.round(Math.min(...hits.map((r) => r.rt)) * 1000) : null;
  return {
    score: Math.round(running(s)),
    stats: { avgMs, bestMs, hits: hits.length, falseStarts: s.results.filter((r) => r.outcome === 'early' || r.outcome === 'fake').length },
  };
}

export function progress(s) {
  return clamp((s.trial + (s.phase === 'feedback' ? 1 : 0)) / s.cfg.trials);
}

export function summary(s) {
  const { stats } = score(s);
  if (stats.avgMs == null) return 'No clean reactions';
  const fs = stats.falseStarts ? ` · ${stats.falseStarts} false start${stats.falseStarts > 1 ? 's' : ''}` : '';
  return `Average ${stats.avgMs} ms · best ${stats.bestMs} ms${fs}`;
}
