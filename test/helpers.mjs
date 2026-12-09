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
