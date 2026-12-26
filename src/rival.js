// The rival: somebody else's run, raced live. A rival is five final scores plus
// a trace, the running score of every drill four times a second. Because one
// seed gives everybody the same drills, the trace can be played back next to
// the player's own climb. Pure logic, no DOM and no clock.

import { mulberry32 } from './rng.js';
import { createBot } from './bot.js';
import { DRILLS, createRun, stepRun, inputRun, liveScores } from './run.js';
import { SKILLS, altitudeOf, ceilingOf, cleanScores, cleanTrace } from './scoring.js';
import { MAX_TS, sanitizeTag } from './leaderboard.js';

/**
 * @typedef {Object} Rival
 * @property {string} tag three letters, or HOUSE_TAG for the scripted player
 * @property {boolean} house true for the scripted player, never for a person
 * @property {number} seed run seed
 * @property {{w: number, h: number}} arena play area of that run
 * @property {Array<number>} skills the five final scores
 * @property {Array<Array<number>>} trace per drill the running score every TRACE_DT seconds of drill time; the last item is the final score
 * @property {number} ts when the run ended (0 when unknown)
 */

export const TRACE_DT = 0.25;
export const HOUSE_TAG = 'HOUSE BOT';
export const HOUSE_SKILL = 0.45;

const STEP = 1 / 120; // the game's own logic step
const TRACK = DRILLS.findIndex((d) => d.id === 'track');

// ---------- recording ----------

export const createRecorder = () => ({ trace: DRILLS.map(() => []) });

/**
 * Notes the running score. Call it after every stepRun (more or less often
 * works too). It only reads the run.
 */
export function recordStep(rec, run) {
  if (run.phase !== 'drill' || !run.drill) return;
  const list = rec.trace[run.index];
  const due = Math.floor(run.drill.t / TRACE_DT);
  if (list.length > due) return;
  const scores = liveScores(run);
  while (list.length <= due) list.push(scores[run.index]);
}

/** Closes each trace with the final score. TRACK only ever rises, so its samples never pass the final. */
function closeTrace(trace, skills) {
  return trace.map((list, i) => {
    const samples = list.map((v) => Math.round(v * 10) / 10);
    return [...(i === TRACK ? samples.map((v) => Math.min(v, skills[i])) : samples), skills[i]];
  });
}

/**
 * Turns a finished run and its recording into a rival for the next player.
 * @param {{trace: Array<Array<number>>}} rec
 * @param {Object} run a finished run
 * @param {{tag: string, ts: number}} who
 * @returns {Rival}
 */
export function finishRecording(rec, run, { tag, ts }) {
  const skills = cleanScores(run.scores);
  return { tag: sanitizeTag(tag), house: false, seed: run.seed, arena: { ...run.arena }, skills, trace: closeTrace(rec.trace, skills), ts };
}

// ---------- playback ----------

/** Running score at a moment of drill time, in between samples a straight line, held at the end. */
function sampleAt(list, seconds) {
  const at = Math.max(0, seconds / TRACE_DT);
  const i = Math.floor(at);
  if (i >= list.length - 1) return list[list.length - 1];
  return list[i] + (list[i + 1] - list[i]) * (at - i);
}

/**
 * How high the rival was at the same moment of the same run: the drills that are
 * over, plus the trace of the active one at the same drill time. It uses only
 * where the run is, never how well the player does.
 * @param {Rival} rival
 * @param {Object} run the player's run
 * @returns {number} meters
 */
export function rivalAltitude(rival, run) {
  const active = run.phase === 'drill' && !!run.drill;
  const over = run.phase === 'outro' ? run.index + 1 : run.index;
  const scores = rival.skills.slice(0, over);
  if (active) scores.push(sampleAt(rival.trace[run.index], run.drill.t));
  return altitudeOf(scores);
}

// ---------- rivals that are not a recorded person ----------

/**
 * HOUSE BOT: the scripted player, really playing the same drills. The same
 * arguments always give the same rival. Takes a few milliseconds.
 * @param {number} seed
 * @param {{w: number, h: number}} arena
 * @param {number} [skill]
 * @returns {Rival}
 */
export function houseRival(seed, arena, skill = HOUSE_SKILL) {
  const run = createRun(seed, arena, { intro: 0, outro: 0 });
  const bot = createBot(mulberry32(seed ^ 0x40b5eb07), skill);
  const rec = createRecorder();
  while (!run.done) {
    if (run.phase === 'drill') for (const e of bot.act(run.drill, STEP)) inputRun(run, e);
    for (const e of stepRun(run, STEP)) if (e.type === 'drillStart') bot.reset();
    recordStep(rec, run);
  }
  return { ...finishRecording(rec, run, { tag: '', ts: 0 }), tag: HOUSE_TAG, house: true };
}

/** Where HOUSE BOT should land on the first drills of a line: a real race, and one a newcomer can win. */
export const FAIR_HOUSE = Object.freeze({ min: 4800, max: 5600 });

/**
 * A seed for a new line. HOUSE BOT's climb differs a lot from seed to seed, so
 * a few are tried, about two milliseconds each, until one is a fair start.
 * @param {function(): number} next gives a random seed
 * @param {{w: number, h: number}} arena
 * @param {number} [tries]
 */
export function fairSeed(next, arena, tries = 8) {
  let best = null;
  for (let i = 0; i < tries; i++) {
    const seed = next() >>> 0;
    const m = ceilingOf(houseRival(seed, arena).skills);
    const off = Math.max(0, FAIR_HOUSE.min - m, m - FAIR_HOUSE.max);
    if (!best || off < best.off) best = { seed, off };
    if (off === 0) break;
  }
  return best.seed;
}

// About how long each drill lasts, in seconds. SNAP and RADAR depend on the player.
const TYPICAL_SECONDS = Object.freeze([11.5, 13, 12, 16, 12]);

/**
 * A rival known only by five scores (a challenge link). How that run really
 * went is unknown, so each drill climbs in a straight line.
 * @returns {Rival}
 */
export function rivalFromScores({ tag, skills, seed, arena }) {
  const finals = cleanScores(skills);
  const trace = finals.map((final, i) => {
    const n = Math.round(TYPICAL_SECONDS[i] / TRACE_DT);
    return Array.from({ length: n + 1 }, (_, k) => (k === n ? final : Math.round((final * k * 10) / n) / 10));
  });
  return { tag: sanitizeTag(tag), house: false, seed: seed >>> 0, arena: { ...arena }, skills: finals, trace, ts: 0 };
}

/**
 * The best daily run of a date on the board. A run without a trace (saved by the
 * first version, or from an old backup) climbs in straight lines.
 * @param {Array<Object>} entries board entries
 * @param {string} day YYYY-MM-DD
 * @param {{seed: number, arena: {w: number, h: number}}} run the run about to start
 * @returns {(Rival|null)} null when there is none: race HOUSE BOT then
 */
export function dailyRival(entries, day, { seed, arena }) {
  const best = entries
    .filter((e) => e.daily === day && !e.guest)
    .reduce((a, b) => (!a || b.score > a.score || (b.score === a.score && b.ts < a.ts) ? b : a), null);
  if (!best) return null;
  const { tag, skills, trace, ts } = best;
  const straight = rivalFromScores({ tag, skills, seed, arena });
  return trace ? { ...straight, skills: [...skills], trace, ts } : { ...straight, ts };
}

/** A safe copy of a stored rival, or null when it cannot be trusted. HOUSE BOT is never stored. */
export function normalizeRival(r) {
  if (!r || typeof r !== 'object' || r.house || !Array.isArray(r.skills) || r.skills.length !== SKILLS.length) return null;
  const { seed, arena, ts } = r;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff || !Number.isFinite(ts) || ts < 0 || ts > MAX_TS) return null;
  if (!arena || ![arena.w, arena.h].every((v) => Number.isFinite(v) && v >= 1 && v <= 4)) return null;
  const skills = cleanScores(r.skills);
  const trace = cleanTrace(r.trace, skills);
  return trace && { tag: sanitizeTag(r.tag), house: false, seed, arena: { w: arena.w, h: arena.h }, skills, trace, ts };
}

// ---------- the &vs= part of a challenge link ----------

/** 'KAI', [80, 71, 66, 90, 58] -> 'KAI-80.71.66.90.58' */
export const formatVs = (tag, skills) => `${sanitizeTag(tag)}-${cleanScores(skills).join('.')}`;

/** Reads formatVs text. Anything that is not exactly a tag and five scores from 0 to 100 gives null. */
export function parseVs(text) {
  const m = /^([A-Za-z0-9]{1,3})-(\d{1,3}(?:\.\d{1,3}){4})$/.exec(typeof text === 'string' ? text.trim() : '');
  if (!m) return null;
  const skills = m[2].split('.').map(Number);
  return skills.every((v) => v <= 100) ? { tag: sanitizeTag(m[1]), skills } : null;
}

// ---------- the duel ----------

/** When a change of the lead is called out. In a level race single hits can turn it many times a second. */
export const LEAD = Object.freeze({
  margin: 15, // meters; a smaller gap does not change who leads
  sure: 60, // a gap above this is called at once
  hold: 0.6, // seconds a smaller one must last
  every: 3, // seconds between two calls
});

export const createLead = () => ({ lead: 0, since: 0, called: 0, calledAt: -Infinity });

/**
 * Follows who is in front. `l.lead` changes at once (1 player, -1 rival, 0 not
 * decided yet); the return value says when it is worth a shout.
 * @param {ReturnType<typeof createLead>} l
 * @param {number} gap meters, player minus rival
 * @param {number} t seconds
 * @returns {number} 1 the player has overtaken, -1 the rival has, 0 nothing to say
 */
export function updateLead(l, gap, t) {
  const lead = gap > LEAD.margin ? 1 : gap < -LEAD.margin ? -1 : l.lead;
  if (lead !== l.lead) {
    l.lead = lead;
    l.since = t;
  }
  if (l.lead === l.called) return 0;
  if (!l.called) { // the first lead is not an overtake
    l.called = l.lead;
    return 0;
  }
  if ((Math.abs(gap) <= LEAD.sure && t - l.since < LEAD.hold) || t - l.calledAt < LEAD.every) return 0;
  l.called = l.lead;
  l.calledAt = t;
  return l.lead;
}

/**
 * Compares a run with its rival. The higher ceiling wins and a tie goes to the
 * rival, who was there first.
 * @param {Array<number>} scores the player's five scores
 * @param {Rival} rival
 * @returns {{win: boolean, margin: number, taken: Array<('player'|'rival'|'tie')>, playerSkills: number, rivalSkills: number}}
 *   margin: player minus rival in meters, so it is negative when the player is behind
 */
export function compareRun(scores, rival) {
  const mine = cleanScores(scores);
  const margin = ceilingOf(mine) - ceilingOf(rival.skills);
  const taken = mine.map((v, i) => (v > rival.skills[i] ? 'player' : v < rival.skills[i] ? 'rival' : 'tie'));
  const count = (who) => taken.filter((t) => t === who).length;
  return { win: margin > 0, margin, taken, playerSkills: count('player'), rivalSkills: count('rival') };
}
