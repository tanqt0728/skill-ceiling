// Small pure helpers that build HTML strings for the score lists.

import { formatMeters } from './scoring.js';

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
