// The message the game window sends to the board window while somebody plays,
// about ten times a second over BroadcastChannel('skill-ceiling'). Pure: this
// file only builds and checks plain objects, the pages send and receive them.
// The same channel also carries {type:'scores'} and {type:'settings'}.

import { DRILLS, currentDrill, drillProgress, liveCeiling, liveScores } from './run.js';
import { MAX_CEILING, SKILLS, archetypeFor, ceilingOf, cleanScores, rankFor } from './scoring.js';
import { sanitizeTag } from './leaderboard.js';
import { HOUSE_TAG, compareRun, rivalAltitude } from './rival.js';

export const LIVE_VERSION = 1;
export const LIVE_PHASES = Object.freeze(['intro', 'drill', 'outro', 'result', 'end']);
const LIVE_EVERY = 100; // milliseconds between messages while the race goes on
const LIVE_JUMP = 25; // meters; a bigger step of either climber is sent at once
const TONE = /^[a-z]{1,12}$/; // it may end up in a class name

const num = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);
const tenth = (v) => Math.round(v * 10) / 10;
const text = (v, max) => String(v == null ? '' : v).slice(0, max);
const rivalTag = (rival) => (rival.house ? HOUSE_TAG : sanitizeTag(rival.tag));

/**
 * The end of a run in one object, for the result phase and for any other place
 * that needs the duel in short.
 * @param {{scores: Array<number>, rival?: (import('./rival.js').Rival|null), tag?: (string|null), line?: ('race'|'last'|null)}} o
 *   tag: null until the player has entered one;
 *   line: what the run means for the line. 'race': the winner holds it, 'last': the same on the last run of a line,
 *   null: nothing (a daily race, a challenge link, or a line that has moved on)
 */
export function liveOutcome({ scores, rival = null, tag = null, line = null }) {
  const duel = rival ? compareRun(scores, rival) : { win: false, margin: 0, taken: [] };
  const ceiling = ceilingOf(scores);
  return {
    win: duel.win, margin: duel.margin, tag: tag ? sanitizeTag(tag) : null, rivalTag: rival ? rivalTag(rival) : null,
    taken: duel.taken, ceiling, rank: rankFor(ceiling).name, type: archetypeFor(scores).title, line: rival ? line : null,
  };
}

/**
 * Says when the next message is due. One hit in SNAP or RADAR can be worth more
 * than 100 m: the board would trail behind the game if that waited for its turn.
 * @returns {function(number, Object, (Object|null)): boolean} call it every frame with the time in milliseconds
 */
export function createTicker() {
  let at = -Infinity;
  let mine = 0;
  let theirs = 0;
  return (now, run, rival) => {
    const a = liveCeiling(run);
    const b = rival ? rivalAltitude(rival, run) : 0;
    if (now - at < LIVE_EVERY && Math.abs(a - mine) < LIVE_JUMP && Math.abs(b - theirs) < LIVE_JUMP) return false;
    at = now;
    mine = a;
    theirs = b;
    return true;
  };
}

/**
 * Builds one message. Both heights are the true ones of this moment, not the
 * gliding ones the game draws: the board smooths both climbers itself, and
 * smoothing only one of them twice would show another gap than the game.
 * @param {{phase: string, run?: (Object|null), rival?: (Object|null), streak?: number, call?: (Object|null), outcome?: (Object|null)}} state
 *   run: the active or just finished run, null when there is none (phase 'end');
 *   streak: by default the streak of the active drill;
 *   call: a shout such as {id, text, tone: 'good'}; give each shout its own id, so the board can show it once.
 *   tone is one lower-case word, 'info' when it is missing;
 *   outcome: from liveOutcome, in the result phase
 */
export function liveMessage({ phase, run = null, rival = null, streak, call = null, outcome = null }) {
  const def = run ? currentDrill(run) : DRILLS[0];
  const scores = run ? liveScores(run).map(tenth) : [];
  const finished = !!run && run.done;
  const height = run ? Math.round(num(liveCeiling(run), 0, MAX_CEILING)) : 0;
  return {
    type: 'live',
    v: LIVE_VERSION,
    phase: LIVE_PHASES.includes(phase) ? phase : 'end',
    drill: {
      index: DRILLS.indexOf(def), id: def.id, name: def.name, skill: def.skill,
      progress: finished ? 1 : run ? Math.round(drillProgress(run) * 1000) / 1000 : 0,
    },
    altitude: height,
    rank: rankFor(height).name,
    scores,
    streak: num(Math.round(streak ?? (run && run.phase === 'drill' && run.drill ? run.drill.streak : 0) ?? 0), 0, 999),
    call: call ? { id: Number.isFinite(call.id) ? call.id : text(call.id, 40), text: text(call.text, 40), tone: TONE.test(call.tone) ? call.tone : 'info' } : null,
    rival: rival
      ? { tag: rivalTag(rival), house: !!rival.house, altitude: Math.round(run ? rivalAltitude(rival, run) : ceilingOf(rival.skills)), skills: cleanScores(rival.skills) }
      : null,
    outcome,
  };
}

const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const isText = (x, max) => typeof x === 'string' && x.length <= max;
const isMeters = (x) => Number.isFinite(x) && x >= 0 && x <= MAX_CEILING;
const isScores = (x, min) => Array.isArray(x) && x.length >= min && x.length <= SKILLS.length && x.every((v) => Number.isFinite(v) && v >= 0 && v <= 100);

const isOutcome = (o) =>
  isObject(o) && typeof o.win === 'boolean' && Number.isFinite(o.margin) && (o.tag === null || isText(o.tag, 9)) && (o.rivalTag === null || isText(o.rivalTag, 9)) &&
  Array.isArray(o.taken) && [0, SKILLS.length].includes(o.taken.length) && o.taken.every((t) => ['player', 'rival', 'tie'].includes(t)) &&
  isMeters(o.ceiling) && isText(o.rank, 24) && isText(o.type, 24) && [null, 'race', 'last'].includes(o.line);

/** True only for a complete message of this version, so the board can use every field without a check. */
export function isLiveMessage(x) {
  return (
    isObject(x) && x.type === 'live' && x.v === LIVE_VERSION && LIVE_PHASES.includes(x.phase) &&
    isObject(x.drill) && Number.isInteger(x.drill.index) && x.drill.index >= 0 && x.drill.index < DRILLS.length &&
    [x.drill.id, x.drill.name, x.drill.skill].every((t) => isText(t, 24)) && Number.isFinite(x.drill.progress) && x.drill.progress >= 0 && x.drill.progress <= 1 &&
    isMeters(x.altitude) && isText(x.rank, 24) && isScores(x.scores, 0) && Number.isInteger(x.streak) && x.streak >= 0 &&
    (x.call === null || (isObject(x.call) && (Number.isFinite(x.call.id) || isText(x.call.id, 40)) && isText(x.call.text, 40) && TONE.test(x.call.tone))) &&
    (x.rival === null || (isObject(x.rival) && isText(x.rival.tag, 9) && typeof x.rival.house === 'boolean' && isMeters(x.rival.altitude) && isScores(x.rival.skills, SKILLS.length))) &&
    (x.outcome === null || isOutcome(x.outcome))
  );
}
