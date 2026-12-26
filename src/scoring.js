// Turns five drill scores (0 to 100 each) into a ceiling in meters, a rank,
// a player type and a coach's note. Pure functions only.

export const SKILLS = Object.freeze([
  { id: 'react', label: 'Reaction', short: 'RCT' },
  { id: 'flick', label: 'Aim', short: 'AIM' },
  { id: 'track', label: 'Tracking', short: 'TRK' },
  { id: 'aware', label: 'Awareness', short: 'AWR' },
  { id: 'timing', label: 'Timing', short: 'TMG' },
]);

export const METERS_PER_POINT = 20;
export const MAX_CEILING = SKILLS.length * 100 * METERS_PER_POINT; // 10,000 m

const cleanScore = (v) => (Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v))) : 0);

/** Always returns exactly one clean integer per skill. */
export function cleanScores(scores) {
  return SKILLS.map((_, i) => cleanScore(scores ? scores[i] : 0));
}

export function ceilingOf(scores) {
  return cleanScores(scores).reduce((a, b) => a + b, 0) * METERS_PER_POINT;
}

/**
 * Meters for scores that are still being earned. Unlike ceilingOf it does not
 * round, so the climb is smooth. Rank lines sit on whole points, so a line
 * crossed here is still crossed after the drill's score is rounded.
 */
export function altitudeOf(scores) {
  return scores.reduce((sum, v) => sum + (Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0), 0) * METERS_PER_POINT;
}

export const RANKS = Object.freeze([
  { min: 0, name: 'Ground Fog' },
  { min: 2000, name: 'Low Stratus' },
  { min: 3500, name: 'Cumulus' },
  { min: 5000, name: 'Altocumulus' },
  { min: 6500, name: 'Cirrus' },
  { min: 8000, name: 'Jet Stream' },
  { min: 9000, name: 'Stratosphere' },
]);

export function rankFor(ceiling) {
  let index = 0;
  for (let i = 0; i < RANKS.length; i++) if (ceiling >= RANKS[i].min) index = i;
  const next = RANKS[index + 1] || null;
  return { index, name: RANKS[index].name, min: RANKS[index].min, nextName: next ? next.name : null, toNext: next ? next.min - ceiling : 0 };
}

/**
 * The rank lines crossed on the way up, lowest first: every rank whose minimum
 * is in (from, to]. Going down crosses nothing.
 * @param {number} from meters
 * @param {number} to meters
 * @returns {Array<{index: number, name: string, min: number}>}
 */
export function ranksCrossed(from, to) {
  return RANKS.map((r, index) => ({ index, name: r.name, min: r.min })).filter((r) => r.min > from && r.min <= to);
}

/**
 * The score a middling player gets in each drill, in the order of SKILLS.
 * Set from simulated players, not from people: the average of 600 seeded runs
 * of the scripted player (src/bot.js) at skill 0.55, half on a wide and half on
 * a tall play area. A test repeats a smaller version of that measurement.
 */
export const PAR = Object.freeze([50.9, 57.3, 65.2, 64.2, 56.1]);

export const ARCHETYPES = Object.freeze({
  react: { title: 'The Opener', line: 'First to react, first into the fight.' },
  flick: { title: 'The Sharpshooter', line: 'Point, click, gone.' },
  track: { title: 'The Anchor', line: 'Locks on and does not let go.' },
  aware: { title: 'The Shot-Caller', line: 'Sees the whole map at once.' },
  timing: { title: 'The Closer', line: 'Ice-cold when the round is on the line.' },
  // Two skills that stand out together.
  'react+flick': { title: 'The Quickdraw', line: 'Saw it, hit it, already bored.' },
  'react+track': { title: 'The Magnet', line: 'Snaps on, stays on.' },
  'react+aware': { title: 'The Lookout', line: 'Sees it coming and is already moving.' },
  'react+timing': { title: 'The Spark Plug', line: 'Fires on the beat, every beat.' },
  'flick+track': { title: 'The Laser Pointer', line: 'Every cat in the building is watching.' },
  'flick+aware': { title: 'The Bird Watcher', line: 'Finds it in the clouds. Does not miss.' },
  'flick+timing': { title: 'The Drummer', line: 'Hits hard, and hits on the beat.' },
  'track+aware': { title: 'The Control Tower', line: 'Follows everything that flies.' },
  'track+timing': { title: 'The Autopilot', line: 'Smooth hands, zero panic.' },
  'aware+timing': { title: 'The Forecaster', line: 'Called it before it happened.' },
  flex: { title: 'The Flex', line: 'No weak spot to aim at.' },
  rookie: { title: 'The Rookie', line: 'Everyone starts on the ground. Go again.' },
});

/** The second skill joins the type when it is at most this many points behind the best one. */
const PAIR_GAP = 8;

/**
 * Picks the player type. A raw score says little, because some drills give more
 * points than others, so each skill is measured by its distance above PAR. The
 * best one names the type. When the second is close behind the first, and closer
 * to it than to the third, the two name it together.
 * Scores may be fractional: nothing is rounded before the comparison.
 */
export function archetypeFor(scores) {
  const s = SKILLS.map((_, i) => (scores && Number.isFinite(scores[i]) ? Math.min(100, Math.max(0, scores[i])) : 0));
  const max = Math.max(...s);
  const min = Math.min(...s);
  const type = (id) => ({ id, ...ARCHETYPES[id] });
  if (max < 25) return type('rookie');
  if (min >= 55 && max - min <= 12) return type('flex');
  const [first, second, third] = s.map((v, i) => ({ i, above: v - PAR[i] })).sort((a, b) => b.above - a.above || a.i - b.i);
  const gap = first.above - second.above;
  if (gap <= PAIR_GAP && gap < second.above - third.above) {
    const [a, b] = [first.i, second.i].sort((x, y) => x - y);
    return type(`${SKILLS[a].id}+${SKILLS[b].id}`);
  }
  return type(SKILLS[first.i].id);
}

const TIPS = Object.freeze({
  react: 'Reaction is your gap. Relax your hand and watch the center.',
  flick: 'Aim is your gap. Move once, stop, then press.',
  track: 'Tracking is your gap. Follow with your arm, not your wrist.',
  aware: 'Awareness is your gap. Watch the whole screen at once.',
  timing: 'Timing is your gap. Count the rhythm, do not chase it.',
});

/**
 * One line of advice about the weakest skill: the one furthest below PAR, so
 * the note never names the skill that also gave the player type.
 */
export function coachNote(scores) {
  const s = cleanScores(scores);
  if (Math.min(...s) >= 85) return 'Nothing to fix. Now do it again under pressure.';
  const above = s.map((v, i) => v - PAR[i]);
  return TIPS[SKILLS[above.indexOf(Math.min(...above))].id];
}

const MAX_TRACE = 480; // samples per drill, far more than any drill can last

/**
 * Checks the climb recorded during a run: for each drill a list of running
 * scores that ends on its final score. Values are cut to one decimal, which
 * also keeps the stored text short.
 * @param {*} trace
 * @param {Array<number>} skills the five final scores
 * @returns {(Array<Array<number>>|null)} a clean copy, or null when it cannot be used
 */
export function cleanTrace(trace, skills) {
  if (!Array.isArray(trace) || trace.length !== SKILLS.length) return null;
  const finals = cleanScores(skills);
  const out = [];
  for (const [i, list] of trace.entries()) {
    if (!Array.isArray(list) || !list.length || list.length > MAX_TRACE || !list.every((v) => Number.isFinite(v))) return null;
    out.push([...list.slice(0, -1).map((v) => Math.round(Math.min(100, Math.max(0, v)) * 10) / 10), finals[i]]);
  }
  return out;
}

/** 7340 -> "7,340 m". Written by hand so it does not depend on the locale. */
export function formatMeters(n) {
  const v = Math.max(0, Math.round(n));
  return `${String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',')} m`;
}
