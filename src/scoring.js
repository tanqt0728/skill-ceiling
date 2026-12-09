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

export const ARCHETYPES = Object.freeze({
  react: { title: 'The Opener', line: 'First to react, first into the fight.' },
  flick: { title: 'The Sharpshooter', line: 'Point, click, gone.' },
  track: { title: 'The Anchor', line: 'Locks on and does not let go.' },
  aware: { title: 'The Shot-Caller', line: 'Sees the whole map at once.' },
  timing: { title: 'The Closer', line: 'Ice-cold when the round is on the line.' },
  flex: { title: 'The Flex', line: 'No weak spot to aim at.' },
  rookie: { title: 'The Rookie', line: 'Everyone starts on the ground. Go again.' },
});

/** Picks the player type from the strongest skill. */
export function archetypeFor(scores) {
  const s = cleanScores(scores);
  const max = Math.max(...s);
  const min = Math.min(...s);
  if (max < 25) return { id: 'rookie', ...ARCHETYPES.rookie };
  if (min >= 55 && max - min <= 12) return { id: 'flex', ...ARCHETYPES.flex };
  const id = SKILLS[s.indexOf(max)].id;
  return { id, ...ARCHETYPES[id] };
}

const TIPS = Object.freeze({
  react: 'Reaction is your gap. Relax your hand and watch the center, not the edges.',
  flick: 'Aim is your gap. Move in one clean motion, then click. Do not chase.',
  track: 'Tracking is your gap. Loosen your grip and follow with your arm, not your wrist.',
  aware: 'Awareness is your gap. Soften your focus and watch the whole screen at once.',
  timing: 'Timing is your gap. Count the rhythm instead of chasing the marker.',
});

/** One line of advice about the weakest skill. */
export function coachNote(scores) {
  const s = cleanScores(scores);
  const min = Math.min(...s);
  if (min >= 85) return 'Nothing to fix. Now do it again under pressure.';
  return TIPS[SKILLS[s.indexOf(min)].id];
}

/** 7340 -> "7,340 m". Written by hand so it does not depend on the locale. */
export function formatMeters(n) {
  const v = Math.max(0, Math.round(n));
  return `${String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',')} m`;
}
