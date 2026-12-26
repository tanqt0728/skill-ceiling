// What the game says about a race: who to beat, who is ahead, who won. Pure
// text, so every sentence can be tested without a browser.

import { SKILLS, ceilingOf, formatMeters } from './scoring.js';
import { DEFENSES_TO_RETIRE } from './line.js';

/** A loss by less than this many meters is announced as a near miss. */
export const SO_CLOSE = 400;

/** Address of the take-home card when the page itself is not on a public https address. */
export const PUBLIC_CARD_PAGE = 'https://tanqt0728.github.io/skill-ceiling/card.html';

/**
 * What kind of race a run is:
 *   line   winner stays on, the normal game
 *   daily  the daily challenge
 *   link   a challenge link with ?seed= and &vs=
 *   seed   only ?seed=, for repeating the same drills
 *   free   a scripted test run
 *   demo   the idle demo
 * @typedef {('line'|'daily'|'link'|'seed'|'free'|'demo')} RaceKind
 * @typedef {{outcome: string, counted: boolean, won: boolean, champion: (import('./rival.js').Rival|null), line: import('./line.js').Line}} Settled from settleLine
 */

const wins = (n) => `${n} win${n === 1 ? '' : 's'}`;

/** "+340 m ahead of KAI", "220 m behind HOUSE BOT", "Level with KAI" */
export function gapLine(gap, tag) {
  const m = Math.round(gap / 10) * 10;
  if (m === 0) return `Level with ${tag}`;
  return m > 0 ? `+${formatMeters(m)} ahead of ${tag}` : `${formatMeters(-m)} behind ${tag}`;
}

/** What is left for a champion: "One more win and KAI retires undefeated." */
export function defenseText(tag, defenses) {
  const left = DEFENSES_TO_RETIRE - defenses;
  if (left === DEFENSES_TO_RETIRE) return `New champion. ${wins(left)} in a row and ${tag} retires undefeated.`;
  return `${wins(defenses)}. ${left === 1 ? 'One more' : `${left} more`} and ${tag} retires undefeated.`;
}

/**
 * The words of the title screen.
 * @param {{kind: RaceKind, rival: import('./rival.js').Rival, defenses?: number, day?: (string|null)}} race
 * @returns {{label: string, name: string, meters: string, plain: string, note: string, defenses: (number|null)}} plain: what this is about,
 *   for somebody who has never seen the game; defenses: null when there is nothing to count
 */
export function titleWords({ kind, rival, defenses = 0, day = null }) {
  const base = { name: rival.tag, meters: formatMeters(ceilingOf(rival.skills)), plain: '', defenses: null };
  if (kind === 'daily') {
    return { ...base, label: `DAILY CHALLENGE · ${day}`, note: rival.house ? 'No daily climb yet today. Set the first one.' : 'The best climb of the day so far. Same drills for you.' };
  }
  if (kind === 'link') return { ...base, label: `${rival.tag} CHALLENGES YOU`, note: 'Same drills, same sky. Settle it.' };
  if (kind !== 'line') return { ...base, label: 'SAME DRILLS EVERY RUN', note: 'This link always plays the same five drills.' };
  if (rival.house) return { ...base, label: 'THE LINE IS OPEN', plain: 'No winner to beat yet.', note: 'Beat the bot and the next player has to beat you.' };
  return { ...base, label: `${rival.tag} HOLDS THE LINE`, plain: 'Beat the last winner and take their place.', note: defenseText(rival.tag, defenses), defenses };
}

/**
 * How this kind of race works, in three short lines, for a title without scores.
 * @param {RaceKind} kind
 * @param {string} tag who to beat
 * @returns {Array<string>}
 */
export function titleRules(kind, tag) {
  const duel = 'Same five drills for both. The higher ceiling wins.';
  if (kind === 'daily') return ['Everyone gets the same five drills today.', 'Race the best daily climb so far.', 'Come back tomorrow for new drills.'];
  if (kind === 'link') return [`${tag} sent you this climb.`, duel, 'Save your score, then send your own card back.'];
  if (kind !== 'line') return ['This link repeats the same five drills.', 'Race HOUSE BOT and learn them.', 'These runs do not change the line.'];
  return ['Race the climb of whoever holds the line.', duel, `The winner stays on. ${wins(DEFENSES_TO_RETIRE)} in a row and you retire undefeated.`];
}

/**
 * The end of one drill: who takes that skill.
 * @returns {{text: string, side: ('player'|'rival'|'tie')}}
 */
export function drillVerdict(index, mine, theirs, tag) {
  const skill = SKILLS[index].label.toUpperCase();
  if (mine === theirs) return { text: `${skill} IS A TIE`, side: 'tie' };
  return mine > theirs ? { text: `YOU TAKE ${skill}`, side: 'player' } : { text: `${tag} KEEPS ${skill}`, side: 'rival' };
}

const HOLDS = { line: 'HOLDS THE LINE', daily: 'LEADS THE DAILY' };

const MOVED = 'The line has moved on since this run started.';

/** The line belongs to somebody this run did not race: a second window was faster. */
const taker = (settled, tag) => (settled && settled.counted && settled.champion && settled.champion.tag !== tag ? settled.champion.tag : '');

/**
 * What a run means for the line: 'race' the winner holds it, 'last' the same on
 * the last run of a line, null nothing at all.
 * @param {{kind: RaceKind, rival: import('./rival.js').Rival}} race
 * @param {{win: boolean}} duel from compareRun
 * @param {(Settled|null)} settled from settleLine, also as a preview before the run is booked
 * @returns {('race'|'last'|null)}
 */
export function lineStake({ kind, rival }, duel, settled) {
  if (kind !== 'line' || (settled && (!settled.counted || settled.won !== duel.win))) return null;
  if (!duel.win && taker(settled, rival.tag)) return null;
  return settled && settled.outcome === 'line-full' ? 'last' : 'race';
}

/**
 * The first words of the result: who won, and by how much.
 * @param {{win: boolean, margin: number}} duel from compareRun
 * @param {{kind: RaceKind, rival: import('./rival.js').Rival}} race
 * @param {(Settled|null)} [settled]
 *   from settleLine: for a loss once it is booked, for a win as a preview, because a win is booked with the tag
 * @returns {{title: string, sub: string, note: string, tone: ('win'|'lose'|'close'|'legend')}}
 */
export function verdict(duel, { kind, rival }, settled = null) {
  const { tag } = rival;
  const by = formatMeters(Math.abs(duel.margin));
  const booked = settled && settled.counted ? settled : null;
  const moved = kind === 'line' && !!settled && !settled.counted;
  if (duel.win) {
    const beat = `You beat ${tag} by ${by}`;
    if (kind === 'daily') return { title: 'YOU LEAD THE DAILY', sub: beat, note: '', tone: 'win' };
    const stake = lineStake({ kind, rival }, duel, settled);
    if (stake === 'last') return { title: 'YOU WIN THE LAST RUN', sub: beat, note: 'This line ends here. A new one opens.', tone: 'win' };
    if (stake) return { title: 'YOU TAKE THE LINE', sub: beat, note: '', tone: 'win' };
    const note = moved ? MOVED : booked && booked.champion && kind === 'line' ? `${booked.champion.tag} holds the line now, a little higher.` : '';
    return { title: `YOU BEAT ${tag}`, sub: `by ${by}`, note, tone: 'win' };
  }
  const short = duel.margin === 0 ? 'A tie goes to the champion.' : `You were ${by} short.`;
  const other = kind === 'line' ? taker(settled, tag) : '';
  if (booked && booked.outcome === 'retires' && !other) {
    return { title: `${tag} RETIRES UNDEFEATED`, sub: `${DEFENSES_TO_RETIRE} wins in a row. ${short}`, note: 'A new line is open. Be the first to hold it.', tone: 'legend' };
  }
  const holds = kind === 'line' && rival.house ? `${tag} WINS` : `${tag} ${moved || other ? 'WINS THE RACE' : HOLDS[kind] || 'WINS THE RACE'}`;
  let note = '';
  if (moved) note = MOVED;
  else if (other) note = `${other} holds the line now.`;
  else if (booked && booked.outcome === 'line-full') note = 'That was the last run on these drills. A new line is open.';
  else if (booked && booked.line.champion) note = defenseText(tag, booked.line.defenses);
  else if (booked && rival.house) note = 'The line is still open.';
  if (duel.margin === 0) return { title: 'DEAD EVEN', sub: `A tie goes to ${tag}`, note, tone: 'close' };
  if (-duel.margin < SO_CLOSE) return { title: `SO CLOSE: ${by}`, sub: holds, note, tone: 'close' };
  return { title: holds, sub: `You were ${by} short`, note, tone: 'lose' };
}

/**
 * Who holds the line once the score is saved.
 * @param {{kind: RaceKind, rival: import('./rival.js').Rival, name: string, win: boolean, settled: (Settled|null)}} o settled: from settleLine,
 *   null when the run was not booked at all (a champion's race against their own climb)
 * @returns {string} '' for every race that is not about the line
 */
export function savedWords({ kind, rival, name, win, settled }) {
  if (kind !== 'line') return '';
  if (settled && !settled.counted) return MOVED;
  const holder = settled && settled.champion ? settled.champion.tag : rival.tag;
  if (win && settled && settled.won) {
    return settled.outcome === 'line-full' ? `${name} wins the last run. A new line is open.` : `${name} holds the line now. Win ${DEFENSES_TO_RETIRE} in a row to retire undefeated.`;
  }
  if (win && settled && settled.line.champion) return `${holder} took the line in the meantime and still holds it.`;
  if (!settled || settled.line.champion) return `${holder} still holds the line.`;
  return settled.outcome === 'house-holds' ? 'The line is still open.' : 'A new line is open.';
}

/**
 * The page the QR code opens. A phone cannot reach a game that runs on
 * localhost or from a file, so such a station points at the public page.
 * @param {string} href address of the game page
 * @param {string} [cardBase] the address set in the staff panel; it wins over everything
 * @returns {string} an https address without a #part
 */
export function cardPageFor(href, cardBase = '') {
  if (cardBase) return cardBase.endsWith('/') ? `${cardBase}card.html` : cardBase;
  try {
    const url = new URL(href);
    const local = /^(localhost|127(\.\d+){3}|\[::1\])$/.test(url.hostname) || url.hostname.endsWith('.localhost');
    if (url.protocol === 'https:' && !local) return new URL('card.html', url.origin + url.pathname).href;
  } catch { /* not an address: use the public page */ }
  return PUBLIC_CARD_PAGE;
}
