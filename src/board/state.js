// What the second screen shows while somebody plays. Pure logic: messages and
// the time in seconds come in, the page (board.js) draws what comes out.
//
//   table   nobody plays: the score list
//   live    messages arrive: the race up the tower
//   reveal  the run is over: who holds the line, until the player has signed or left

import { RANKS, ceilingOf, formatMeters, ranksCrossed } from '../scoring.js';
import { DEFENSES_TO_RETIRE } from '../line.js';
import { HOUSE_TAG, createLead, updateLead } from '../rival.js';

export const SILENCE = 3; // seconds without a message until the table comes back
export const REVEAL = 5; // seconds the result stays at least
export const SIGNED = 4; // seconds it stays once the player has saved a tag
export const SHOUT = 1.7; // seconds a callout stays
const SHOUT_MIN = 0.8; // a newer callout waits at least this long
const NEAR_MISS = 400; // meters, the "so close" limit of the game
const NEWS = 20; // seconds a closed line counts as the news of this result
const RECALL = 60; // seconds after a result in which a retirement still brings it back

export const CHALLENGER = 'CHALLENGER'; // the player has no tag until the run is saved

export function createLive() {
  return {
    view: 'table',
    msg: null, // the last message
    heard: -Infinity, // when it came
    at: 0, // time of the last tick
    me: 0, // altitudes as drawn, meters; they glide after the messages
    rival: 0,
    peak: 0,
    front: createLead(), // who is ahead, and when that was last called out
    broken: [], // [{rank, at}] ceilings broken in this run
    shout: null, // {text, sub, tone, at}
    waiting: null,
    said: new Map(), // topic -> time, so nothing is announced twice
    callId: null,
    scored: 0, // drills whose winner was announced
    result: null, // the message behind the reveal
    resultKey: '',
    resultAt: 0,
    signedAt: null, // when the tag came
    left: false, // the player is gone from the result screen
  };
}

function startRun(live, msg, now) {
  const fresh = createLive();
  Object.assign(live, fresh, {
    view: 'live', msg, heard: now, at: now,
    me: msg.altitude, rival: msg.rival ? msg.rival.altitude : 0, peak: msg.altitude,
    callId: msg.call ? msg.call.id : null,
    scored: msg.phase === 'outro' ? msg.drill.index + 1 : msg.drill.index,
    // A board that is opened in the middle of a run starts with the ceilings already broken.
    broken: ranksCrossed(0, msg.altitude).map((rank) => ({ rank, at: -Infinity })),
  });
}

const topicOf = (text) => {
  if (/CEILING/.test(text) || RANKS.some((r) => text.includes(r.name.toUpperCase()))) return 'ceiling';
  return /OVERT|LEAD|PASS/.test(text) ? 'lead' : text;
};

function say(live, text, sub, tone, now) {
  const topic = topicOf(text);
  if (now - (live.said.get(topic) ?? -Infinity) < SHOUT) return;
  live.said.set(topic, now);
  const shout = { text, sub, tone, at: now };
  if (live.shout && now - live.shout.at < SHOUT_MIN) live.waiting = shout;
  else live.shout = shout;
}

/** Names in capitals, as they stand on the tower. */
export const rivalName = (msg) => (msg.rival ? msg.rival.tag : '');

/** Who took a finished drill: 1 player, -1 rival, 0 tie. */
export const takenBy = (mine, theirs) => Math.sign(Math.round(mine) - Math.round(theirs));

/**
 * Takes one message from the game (already checked with isLiveMessage).
 * @param {Object} live from createLive()
 * @param {Object} msg
 * @param {number} now seconds
 */
export function receive(live, msg, now) {
  if (msg.phase === 'end') {
    if (live.view === 'live') live.view = 'table';
    live.left = true;
    live.msg = null;
    return;
  }
  if (msg.phase === 'result') {
    live.heard = now;
    const o = msg.outcome;
    if (!o) return;
    // The game repeats the result while it is on its screen. The tag comes a little later, when the player saves.
    // A win is then shown once more, with the name.
    const key = `${o.ceiling}|${o.win && o.tag ? o.tag : ''}`;
    if (key !== live.resultKey) {
      live.result = msg;
      live.resultKey = key;
      live.resultAt = now;
      live.left = false;
      live.signedAt = null;
      live.view = 'reveal';
    }
    if (o.tag && live.signedAt === null) live.signedAt = now;
    live.msg = msg;
    return;
  }

  const last = live.msg;
  const again = !last || live.view !== 'live' || last.phase === 'result' || msg.drill.index < last.drill.index;
  if (again) {
    startRun(live, msg, now);
    return;
  }
  live.msg = msg;
  live.heard = now;
  if (msg.phase === 'outro' && msg.rival && live.scored <= msg.drill.index) {
    live.scored = msg.drill.index + 1;
    const mine = Math.round(msg.scores[msg.drill.index] ?? 0);
    const theirs = Math.round(msg.rival.skills[msg.drill.index]);
    const who = takenBy(mine, theirs);
    const skill = msg.drill.skill.toUpperCase();
    const sub = who > 0 ? `${CHALLENGER} TAKES ${skill}` : who < 0 ? `${rivalName(msg)} KEEPS ${skill}` : `${skill} IS A TIE`;
    say(live, `${mine} : ${theirs}`, sub, who > 0 ? 'gold' : 'info', now);
  }
  if (msg.call && msg.call.id !== live.callId) {
    live.callId = msg.call.id;
    say(live, msg.call.text.toUpperCase(), '', msg.call.tone, now);
  }
}

/**
 * The game may book a run only when the player saves it. If that sends the
 * champion into retirement after the reveal is over, it is shown once more.
 * closedAt is the time of the newest closed line in this line's history,
 * knownAt the same as it was before.
 * @returns {boolean} true when the board changes to that view
 */
export function lineClosed(live, closedAt, knownAt, now) {
  if (closedAt <= knownAt || live.view !== 'table' || !live.result || now - live.resultAt > RECALL) return false;
  live.view = 'reveal';
  live.resultAt = now;
  return true;
}

const glide = (from, to, k) => (Math.abs(to - from) < 6 ? to : from + (to - from) * k);

/**
 * Moves the picture on to `now`.
 * @returns {Array<{type: string, rank?: Object}>} ceiling (with `rank`), overtake, overtaken
 */
export function tick(live, now) {
  const dt = Math.min(0.1, Math.max(0, now - live.at));
  live.at = now;
  const events = [];
  if (live.view === 'live' && now - live.heard > SILENCE) live.view = 'table';
  if (live.view === 'reveal') {
    // Until the player signs or leaves, both screens tell the same story.
    const signed = live.signedAt !== null;
    const over = signed ? now - live.signedAt > SIGNED : live.left || now - live.heard > SILENCE;
    if (over && now - live.resultAt > (signed ? SIGNED : REVEAL)) live.view = 'table';
  }
  if (live.view !== 'live') return events;

  const { msg } = live;
  const k = 1 - Math.exp(-7 * dt);
  live.me = glide(live.me, msg.altitude, k);
  for (const rank of ranksCrossed(live.peak, live.me)) {
    if (live.broken.some((b) => b.rank.min === rank.min)) continue;
    live.broken.push({ rank, at: now });
    events.push({ type: 'ceiling', rank });
    say(live, rank.name.toUpperCase(), `CEILING BROKEN AT ${formatMeters(rank.min)}`, 'gold', now);
  }
  live.peak = Math.max(live.peak, live.me);

  if (msg.rival) {
    live.rival = glide(live.rival, msg.rival.altitude, k);
    const passed = updateLead(live.front, live.me - live.rival, now);
    if (passed) {
      events.push({ type: passed > 0 ? 'overtake' : 'overtaken' });
      if (passed > 0) say(live, 'OVERTAKE', `${CHALLENGER} PASSES ${rivalName(msg)}`, 'good', now);
      else say(live, 'OVERTAKEN', `${rivalName(msg)} IS BACK IN FRONT`, 'bad', now);
    }
  }

  if (live.waiting && now - live.shout.at >= SHOUT_MIN) {
    live.shout = { ...live.waiting, at: now };
    live.waiting = null;
  }
  if (live.shout && now - live.shout.at > SHOUT) live.shout = null;
  return events;
}

/**
 * The big words of the live view.
 * @returns {{label: string, value: string, side: number}} side: 1 player leads, -1 rival leads, 0 level or alone
 */
export function gapText(live) {
  if (!live.msg || !live.msg.rival) return { label: 'ALTITUDE', value: formatMeters(Math.round(live.me / 10) * 10), side: 0 };
  // On the ground there is no gap yet: say what there is to beat.
  if (live.peak === 0 && live.rival === 0) return { label: `BEAT ${rivalName(live.msg)}`, value: formatMeters(ceilingOf(live.msg.rival.skills)), side: 0 };
  const gap = Math.round((live.me - live.rival) / 10) * 10;
  if (gap === 0) return { label: 'NECK AND NECK', value: '0 m', side: 0 };
  return { label: `${gap > 0 ? CHALLENGER : rivalName(live.msg)} LEADS`, value: formatMeters(Math.abs(gap)), side: Math.sign(gap) };
}

/** The next ceiling above the player, or null at the very top. */
export function nextCeiling(altitude) {
  const next = RANKS.find((r) => r.min > altitude);
  return next ? { name: next.name, meters: next.min - altitude } : null;
}

/**
 * Everything the reveal says, from the outcome of the run and the line as it
 * is stored now. The game may book the run a moment after it sends the
 * outcome, so the page calls this again whenever the storage changes.
 * @param {Object} outcome from the live message
 * @param {import('../line.js').Line} line
 * @param {{now?: number}} [opt] now in milliseconds
 * @returns {Object} the words; entering: the winner's tag is still to come
 */
export function revealOf(outcome, line, { now = 0 } = {}) {
  const me = outcome.tag || CHALLENGER;
  const rival = outcome.rivalTag;
  const count = (who) => outcome.taken.filter((t) => t === who).length;
  const facts = {
    player: me, rival, taken: outcome.taken, mine: count('player'), theirs: count('rival'),
    climb: [formatMeters(outcome.ceiling), outcome.rank, outcome.type],
    defenses: null, note: '', tone: outcome.win || !rival ? 'player' : 'rival', entering: outcome.win && !outcome.tag,
  };
  if (!rival) return { ...facts, name: me, verb: 'REACHES', margin: formatMeters(outcome.ceiling) };

  const by = formatMeters(Math.abs(outcome.margin));
  const house = rival === HOUSE_TAG;
  const margin = outcome.win ? `BY ${by}` : outcome.margin === 0 ? (outcome.line && !house ? 'A TIE KEEPS THE LINE' : 'ON A TIE') : -outcome.margin < NEAR_MISS ? `SO CLOSE: ${by}` : `BY ${by}`;
  const name = outcome.win ? me : rival;
  if (!outcome.line) return { ...facts, name, verb: 'WINS THE RACE', margin }; // a daily race, a challenge link or a line that has moved on
  const closed = line.history[line.history.length - 1];
  const news = closed && closed.tag === (outcome.win ? outcome.tag : rival) && Math.abs(now - closed.ts) < NEWS * 1000 ? closed : null;
  const full = outcome.line === 'last' || (!!news && news.reason === 'full');

  if (news && news.reason === 'undefeated') {
    return { ...facts, name, verb: 'RETIRES UNDEFEATED', margin: `${DEFENSES_TO_RETIRE} WINS IN A ROW`, tone: 'legend', defenses: DEFENSES_TO_RETIRE, note: 'A new line is open. Be the first to hold it.' };
  }
  if (full) return { ...facts, name, verb: outcome.win ? 'TAKES THE LAST RUN' : house ? 'WINS THE LAST RUN' : 'HOLDS TO THE END', margin, note: 'This line ends here. A new one opens.' };
  if (outcome.win) return { ...facts, name, verb: 'TAKES THE LINE', margin, defenses: 0, note: `Win ${DEFENSES_TO_RETIRE} in a row to retire undefeated` };
  if (house) return { ...facts, name, verb: 'WINS THE RACE', margin, note: 'The line is still open. Beat the bot to take it.' };
  return { ...facts, name, verb: 'HOLDS THE LINE', margin, defenses: line.defenses, note: defenseNote(rival, line.defenses) };
}

/** "1 more win and LEO retires undefeated" */
export function defenseNote(tag, defenses) {
  const left = DEFENSES_TO_RETIRE - defenses;
  return `${left} more win${left === 1 ? '' : 's'} and ${tag} retires undefeated`;
}

/** Champions who left undefeated, newest first. */
export const undefeated = (line, limit = 5) => line.history.filter((h) => h.reason === 'undefeated').slice(-limit).reverse();

/**
 * Today's best runs as marks on the tower. Marks that would overlap move apart;
 * `y` is where the name goes, `at` where the score really is.
 * @param {Array<{tag: string, score: number}>} list best first
 * @param {{limit: number, gap: number, yOf: function(number): number, top: number, bottom: number}} opt pixels
 */
export function placeMarks(list, { limit, gap, yOf, top, bottom }) {
  const marks = list.slice(0, limit).map((e, i) => ({ pos: i + 1, tag: e.tag, score: e.score, at: yOf(e.score), y: 0 }));
  let edge = top - gap;
  for (const m of marks) {
    m.y = Math.max(m.at, edge + gap);
    edge = m.y;
  }
  // The lowest names may have been pushed out at the bottom: push back up.
  edge = bottom + gap;
  for (let i = marks.length - 1; i >= 0; i--) {
    marks[i].y = Math.min(marks[i].y, edge - gap);
    edge = marks[i].y;
  }
  return marks;
}
