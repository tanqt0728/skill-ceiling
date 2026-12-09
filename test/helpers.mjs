// Shared helpers for the logic tests.

import { mulberry32 } from '../src/rng.js';
import { createRun, stepRun, inputRun } from '../src/run.js';
import { createBot } from '../src/bot.js';

export const DT = 1 / 120;
export const ARENA = { w: 1.6, h: 1 };
export const PORTRAIT = { w: 1, h: 1.6 };

/**
 * Steps a drill until it ends. `play(state, dt)` may return input events.
 * @param {{input: Function, step: Function}} mod the drill module
 * @param {Object} state the drill state from `mod.create`
 * @param {function(Object, number): (Array<Object>|null|undefined)} [play]
 * @param {number} [maxSeconds]
 */
export function runDrill(mod, state, play = () => [], maxSeconds = 60) {
  const events = [];
  let steps = 0;
  while (!state.done && steps * DT < maxSeconds) {
    for (const e of play(state, DT) || []) events.push(...mod.input(state, e));
    events.push(...mod.step(state, DT));
    steps += 1;
  }
  return { events, seconds: steps * DT };
}

/** Plays one whole run with a bot of the given skill (or nobody when null). */
export function playRun(seed, skill, arena = ARENA) {
  const run = createRun(seed, arena);
  const bot = skill == null ? null : createBot(mulberry32(seed ^ 0x9e3779b9), skill);
  const events = [];
  let steps = 0;
  while (!run.done && steps * DT < 300) {
    if (bot && run.phase === 'drill') for (const e of bot.act(run.drill, DT)) events.push(...inputRun(run, e));
    events.push(...stepRun(run, DT));
    steps += 1;
  }
  return { run, events, seconds: steps * DT };
}

/**
 * Plays one run and records what the random draws decided in each drill:
 * SNAP wait and fake times per trial, the first FLICK targets, the TRACK path,
 * the RADAR dots of each round and the first SYNC marker and window.
 * @param {number} seed run seed
 * @param {(number|null)} skill bot skill, or null for nobody playing
 * @param {{w: number, h: number}} [arena]
 * @param {number} [flickTargets] how many FLICK targets to record
 */
export function drillLayouts(seed, skill, arena = ARENA, flickTargets = 8) {
  const run = createRun(seed, arena);
  const bot = skill == null ? null : createBot(mulberry32((seed ^ 0x9e3779b9) + Math.round(skill * 1000)), skill);
  const out = { react: [], flick: [], track: null, aware: [], timing: null };
  let lastTarget = null;
  const look = () => {
    const d = run.drill;
    if (!d || run.phase !== 'drill') return;
    if (d.id === 'react' && d.phase === 'wait' && out.react.length === d.trial) out.react.push([d.waitFor, d.decoyAt]);
    if (d.id === 'flick' && d.target !== lastTarget) {
      lastTarget = d.target;
      if (out.flick.length < flickTargets) out.flick.push([d.target.x, d.target.y]);
    }
    if (d.id === 'track' && !out.track) out.track = { ...d.path };
    if (d.id === 'aware' && d.phase === 'mark' && out.aware.length === d.round) out.aware.push(d.dots.map((p) => [p.x, p.y, p.vx, p.vy, p.marked]));
    if (d.id === 'timing' && !out.timing) out.timing = [d.theta, d.phi];
  };
  let steps = 0;
  while (!run.done && steps * DT < 300) {
    if (bot && run.phase === 'drill') {
      for (const e of bot.act(run.drill, DT)) inputRun(run, e);
      look();
    }
    stepRun(run, DT);
    look();
    steps += 1;
  }
  return out;
}
