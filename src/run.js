// A run is the full session one player gets: five drills in a fixed order,
// each with a short intro card and a short scorecard. Pure logic.

import { mulberry32 } from './rng.js';
import { altitudeOf } from './scoring.js';
import * as react from './drills/react.js';
import * as flick from './drills/flick.js';
import * as track from './drills/track.js';
import * as aware from './drills/aware.js';
import * as timing from './drills/timing.js';

export const DRILLS = Object.freeze([
  { id: 'react', name: 'SNAP', skill: 'Reaction', hint: 'Hit it the instant you see GO. Diamonds are fakes.', control: 'Click, tap or press Space', mod: react },
  { id: 'flick', name: 'FLICK', skill: 'Aim', hint: 'Hit every drone before it slips away.', control: 'Click or tap the drone', mod: flick },
  { id: 'track', name: 'TRACK', skill: 'Tracking', hint: 'Keep your pointer on the comet.', control: 'Move the mouse or drag your finger', mod: track },
  { id: 'aware', name: 'RADAR', skill: 'Awareness', hint: 'Remember the lit planes. When they stop, pick them fast.', control: 'Click or tap the planes', mod: aware },
  { id: 'timing', name: 'SYNC', skill: 'Timing', hint: 'Press when the needle is inside the bright gate.', control: 'Click, tap or press Space', mod: timing },
]);

export const RUN_CFG = Object.freeze({ intro: 2.8, outro: 1.7 });

/**
 * Seed of drill `index` in a run. It depends only on the run seed, never on
 * how the earlier drills went, so one seed gives every player the same drills.
 * @param {number} seed run seed
 * @param {number} index drill position, 0 to 4
 */
export function drillSeed(seed, index) {
  return (seed ^ Math.imul(index + 1, 0x9e3779b9)) >>> 0;
}

export function createRun(seed, arena, cfg = RUN_CFG) {
  return {
    seed: seed >>> 0, arena, cfg,
    index: 0, phase: 'intro', phaseT: 0, t: 0,
    drill: null, scores: [], summaries: [], done: false,
  };
}

export const currentDrill = (run) => DRILLS[Math.min(run.index, DRILLS.length - 1)];

export function stepRun(run, dt) {
  const ev = [];
  if (run.done) return ev;
  run.t += dt;
  run.phaseT += dt;
  const def = currentDrill(run);
  if (run.phase === 'intro') {
    if (run.phaseT >= run.cfg.intro) {
      run.drill = def.mod.create(mulberry32(drillSeed(run.seed, run.index)), run.arena);
      run.phase = 'drill';
      run.phaseT = 0;
      ev.push({ type: 'drillStart', id: def.id });
    }
  } else if (run.phase === 'drill') {
    for (const e of def.mod.step(run.drill, dt)) if (e.type !== 'done') ev.push(e);
    if (run.drill.done) {
      const result = def.mod.score(run.drill);
      run.scores.push(result.score);
      run.summaries.push(def.mod.summary(run.drill));
      run.phase = 'outro';
      run.phaseT = 0;
      ev.push({ type: 'drillEnd', id: def.id, score: result.score });
    }
  } else if (run.phase === 'outro' && run.phaseT >= run.cfg.outro) {
    run.index += 1;
    run.drill = null;
    run.phaseT = 0;
    if (run.index >= DRILLS.length) {
      run.phase = 'done';
      run.done = true;
      ev.push({ type: 'runEnd' });
    } else {
      run.phase = 'intro';
      ev.push({ type: 'intro', id: currentDrill(run).id });
    }
  }
  return ev;
}

/** Pointer or button input. Only the active drill listens. */
export function inputRun(run, e) {
  if (run.done || run.phase !== 'drill' || !run.drill) return [];
  return currentDrill(run).mod.input(run.drill, e);
}

/**
 * The scores so far: the finished drills plus, while a drill is being played,
 * its running score (0 to 100, may be fractional).
 * @returns {Array<number>} 0 to 5 numbers
 */
export function liveScores(run) {
  if (run.phase !== 'drill' || !run.drill) return [...run.scores];
  return [...run.scores, currentDrill(run).mod.running(run.drill)];
}

/** The altitude right now, in meters. Equals ceilingOf(run.scores) whenever no drill is active. */
export const liveCeiling = (run) => altitudeOf(liveScores(run));

/** 0 to 1 progress of the active drill, for the timer bar. */
export function drillProgress(run) {
  if (run.phase !== 'drill' || !run.drill) return run.phase === 'outro' ? 1 : 0;
  return currentDrill(run).mod.progress(run.drill);
}
