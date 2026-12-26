// Small pure helpers that build HTML strings for the score lists.

import { SKILLS, formatMeters } from './scoring.js';
import { DEFENCES_TO_RETIRE } from './line.js';
import { DRILL_ICONS } from './icons.js';

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export const esc = (text) => String(text == null ? '' : text).replace(/[&<>"']/g, (ch) => ESCAPES[ch]);

/** @typedef {{id: string, tag: string, archetype: string, score: number}} BoardEntry */

/**
 * Picks the rows to show: the top `limit`, plus the highlighted entry with
 * its real position when it sits below the cut.
 * @param {Array<BoardEntry>} sorted entries, best first
 * @param {{limit?: number, highlightId?: (string|null)}} [opt]
 */
export function boardRows(sorted, { limit = 5, highlightId = null } = {}) {
  const rows = sorted.slice(0, limit).map((entry, i) => ({ entry, pos: i + 1 }));
  if (highlightId) {
    const index = sorted.findIndex((e) => e.id === highlightId);
    if (index >= limit) rows.push({ entry: sorted[index], pos: index + 1 });
  }
  return rows;
}

/**
 * The same rows as an HTML string; the highlighted entry gets the class "me".
 * @param {Array<BoardEntry>} sorted entries, best first
 * @param {{limit?: number, highlightId?: (string|null)}} [opt]
 */
export function boardRowsHTML(sorted, opt = {}) {
  return boardRows(sorted, opt)
    .map(({ entry, pos }) => {
      const mine = opt.highlightId != null && entry.id === opt.highlightId;
      return (
        `<li${mine ? ' class="me"' : ''}>` +
        `<span class="pos">${pos}</span>` +
        `<span class="tag">${esc(entry.tag)}</span>` +
        `<span class="kind">${esc(entry.archetype)}</span>` +
        `<span class="score">${formatMeters(entry.score)}</span>` +
        '</li>'
      );
    })
    .join('');
}

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Staff-panel line after an import, saying what was added and what did not fit.
 * @param {{read: number, added: number, leftOutFile?: number, leftOutBoard?: number}} result from mergeImport
 * @param {number} max the board's size limit
 */
export function importText({ read, added, leftOutFile = 0, leftOutBoard = 0 }, max) {
  const known = read - added - leftOutFile;
  let text = `Read ${count(read, 'score')} from the file: ${added} added, ${known} already on the board.`;
  const left = leftOutFile + leftOutBoard;
  if (left) {
    text += ` ${count(left, 'score')} left out to stay within ${max} (${leftOutFile} from the file, ${leftOutBoard} from the board),` +
      " lowest from earlier days first; today's runs are kept.";
  }
  return text;
}

/**
 * "3rd of 41 today", or "3rd of 9 in today's daily" with another `where`.
 * @param {number} pos 1-based place, 0 when not on the board
 * @param {number} total
 * @param {string} [where]
 */
export function placeText(pos, total, where = 'today') {
  if (!pos) return '';
  const mod100 = pos % 100;
  const suffix = mod100 >= 11 && mod100 <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[pos % 10] || 'th';
  return `${pos}${suffix} of ${total} ${where}`;
}

/**
 * The duel skill by skill: both scores, and a class that says who took it.
 * @param {Array<number>} mine
 * @param {Array<number>} theirs
 * @param {Array<('player'|'rival'|'tie')>} taken from compareRun
 */
export function duelHTML(mine, theirs, taken) {
  return SKILLS.map((skill, i) =>
    `<li class="${taken[i]}">${DRILL_ICONS[skill.id]}<span>${skill.label.toUpperCase()}</span>` +
    `<b>${mine[i]}</b><i>${theirs[i]}</i></li>`).join('');
}

/** Numbered lines for the title screen. */
export const rulesHTML = (lines) => lines.map((line, i) => `<li><b>${i + 1}</b><span>${esc(line)}</span></li>`).join('');

/** One small mark per drill for the score card: who took it, or still open. */
export const tallyHTML = (taken) => SKILLS.map((_, i) => `<span class="${taken[i] || 'open'}"></span>`).join('');

const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 13l6 6L20 6"/></svg>';

/** The champion's wins as check marks, one box per win that is needed to retire. */
export const pipsHTML = (defences) =>
  Array.from({ length: DEFENCES_TO_RETIRE }, (_, i) => `<span class="pip${i < defences ? ' on' : ''}">${CHECK}</span>`).join('');
