// Winner stays on. A line is one seed that players take turns on: the champion's
// run waits there, the next player gets the same five drills and races it.
// Pure logic: the storage and the time are passed in.

import { ceilingOf } from './scoring.js';
import { MAX_TS, dayKey, sanitizeTag } from './leaderboard.js';
import { compareRun, houseRival, normalizeRival } from './rival.js';

export const LINE_KEY = 'skill-ceiling.line.v1';
export const DEFENSES_TO_RETIRE = 3;
export const MAX_RUNS_PER_SEED = 10;
const MAX_HISTORY = 20;

/** @typedef {import('./rival.js').Rival} Rival */

/**
 * @typedef {Object} Line
 * @property {string} day local calendar day, YYYY-MM-DD
 * @property {(number|null)} seed null until the first run of the line is over
 * @property {(Rival|null)} champion null while HOUSE BOT holds the line
 * @property {number} defenses challengers the champion has beaten in a row
 * @property {number} runs finished runs on this seed
 * @property {Array<{tag: string, score: number, defenses: number, reason: ('undefeated'|'full'), ts: number}>} history
 *   champions of closed lines, oldest first; it carries over to the next day
 */

const freshLine = (day, seed, history) => ({ day, seed, champion: null, defenses: 0, runs: 0, history });

const count = (v, max) => (Number.isInteger(v) && v >= 0 ? Math.min(v, max) : 0);

function cleanHistory(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((h) => h && typeof h === 'object' && Number.isFinite(h.score) && Number.isFinite(h.ts) && h.ts > 0 && h.ts <= MAX_TS && ['undefeated', 'full'].includes(h.reason))
    .map((h) => ({ tag: sanitizeTag(h.tag), score: Math.min(10000, Math.max(0, h.score)), defenses: count(h.defenses, MAX_RUNS_PER_SEED), reason: h.reason, ts: h.ts }))
    .slice(-MAX_HISTORY);
}

/**
 * Reads the line of today. A line of an earlier day is over; only its history
 * stays. Broken or old data never throws: the parts that cannot be used go.
 * @param {{getItem: Function}} storage
 * @param {number} now current time
 * @returns {Line}
 */
export function loadLine(storage, now) {
  const day = dayKey(now);
  let data = null;
  try {
    data = JSON.parse(storage.getItem(LINE_KEY));
  } catch { /* unreadable or blocked storage: a new line */ }
  if (!data || typeof data !== 'object') return freshLine(day, null, []);
  const history = cleanHistory(data.history);
  const { seed } = data;
  if (data.day !== day || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return freshLine(day, null, history);
  const champion = normalizeRival(data.champion);
  if (data.champion && (!champion || champion.seed !== seed)) return freshLine(day, null, history);
  return {
    day, seed, champion,
    defenses: champion ? count(data.defenses, DEFENSES_TO_RETIRE - 1) : 0,
    runs: count(data.runs, MAX_RUNS_PER_SEED - 1),
    history,
  };
}

/** Stores the line; false when the storage refused. */
export function saveLine(storage, line) {
  try {
    storage.setItem(LINE_KEY, JSON.stringify(line));
    return true;
  } catch {
    return false;
  }
}

/**
 * Who the next player races, and on which seed.
 * @param {Line} line
 * @param {{freshSeed: number, arena: {w: number, h: number}}} opt freshSeed is used when the line has no seed yet
 * @returns {{seed: number, rival: Rival}}
 */
export function opponentFor(line, { freshSeed, arena }) {
  const seed = line.seed ?? freshSeed >>> 0;
  return { seed, rival: line.champion || houseRival(seed, arena) };
}

/**
 * Books a finished run. The higher ceiling holds the line and a tie goes to
 * whoever held it. After DEFENSES_TO_RETIRE defenses the champion retires
 * undefeated, and after MAX_RUNS_PER_SEED runs the line is full; both open a
 * new line on `freshSeed`. A guest, who left without a tag, can win a race but
 * never becomes champion: whoever held the line keeps it, without a defense.
 *
 * The run must belong to this line. If the line has moved on in the meantime,
 * the run changes nothing: another seed (a second window), another day (a run
 * across midnight), or a line that staff started anew.
 * @param {Line} line the line as it is stored now
 * @param {Rival} playerRival the player's recorded run
 * @param {number} freshSeed seed for a new line, if one starts
 * @param {number} now current time
 * @param {{guest?: boolean, started?: ({day: string, seed: (number|null)}|null)}} [opt] started: the line as it was when the run began
 * @returns {{line: Line, outcome: ('first'|'takes'|'holds'|'house-holds'|'retires'|'line-full'), champion: (Rival|null), won: boolean, counted: boolean}}
 *   outcome: first (beat HOUSE BOT), takes, holds, house-holds, retires (the champion won for the last time),
 *   line-full (this was the last run on the seed);
 *   champion: who holds the line after this run, or held it when it closed; null is HOUSE BOT;
 *   won: the player beat whoever held the line
 */
export function settleLine(line, playerRival, freshSeed, now, { guest = false, started = null } = {}) {
  const held = line.champion;
  const moved = line.seed != null ? playerRival.seed !== line.seed : !!started && started.seed != null;
  if (moved || (started && started.day !== line.day)) {
    return { line, outcome: held ? 'holds' : 'house-holds', champion: held, won: false, counted: false };
  }
  const holder = held || houseRival(playerRival.seed, playerRival.arena);
  const { win: won } = compareRun(playerRival.skills, holder);
  const takes = won && !guest;
  const champion = takes ? playerRival : held;
  const defenses = takes || !held ? 0 : line.defenses + (won ? 0 : 1);
  const runs = line.runs + 1;

  const retires = defenses >= DEFENSES_TO_RETIRE;
  if (retires || runs >= MAX_RUNS_PER_SEED) {
    const closed = champion && { tag: champion.tag, score: ceilingOf(champion.skills), defenses, reason: retires ? 'undefeated' : 'full', ts: now };
    const history = closed ? [...line.history, closed].slice(-MAX_HISTORY) : line.history;
    return { line: freshLine(dayKey(now), freshSeed >>> 0, history), outcome: retires ? 'retires' : 'line-full', champion, won, counted: true };
  }
  const outcome = takes ? (held ? 'takes' : 'first') : held ? 'holds' : 'house-holds';
  return { line: { ...line, seed: playerRival.seed, champion, defenses, runs }, outcome, champion, won, counted: true };
}
