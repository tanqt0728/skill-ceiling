// Small pure helpers that build HTML strings for the score lists.

import { formatMetres } from './scoring.js';

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export const esc = (text) => String(text == null ? '' : text).replace(/[&<>"']/g, (ch) => ESCAPES[ch]);

/**
 * Picks the rows to show: the top `limit`, plus the highlighted entry with
 * its real position when it sits below the cut.
 */
export function boardRows(sorted, { limit = 5, highlightId = null } = {}) {
  const rows = sorted.slice(0, limit).map((entry, i) => ({ entry, pos: i + 1 }));
  if (highlightId) {
    const index = sorted.findIndex((e) => e.id === highlightId);
    if (index >= limit) rows.push({ entry: sorted[index], pos: index + 1 });
  }
  return rows;
}

export function boardRowsHTML(sorted, opt = {}) {
  return boardRows(sorted, opt)
    .map(({ entry, pos }) => {
      const cls = [entry.id === opt.highlightId ? 'me' : '', entry.id === opt.freshId ? 'fresh' : ''].filter(Boolean).join(' ');
      return (
        `<li${cls ? ` class="${cls}"` : ''}>` +
        `<span class="pos">${pos}</span>` +
        `<span class="tag">${esc(entry.tag)}</span>` +
        `<span class="kind">${esc(entry.archetype)}</span>` +
        `<span class="score">${formatMetres(entry.score)}</span>` +
        '</li>'
      );
    })
    .join('');
}

/** "3rd of 41 today" */
export function placeText(pos, total) {
  if (!pos) return '';
  const mod100 = pos % 100;
  const suffix = mod100 >= 11 && mod100 <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[pos % 10] || 'th';
  return `${pos}${suffix} of ${total} today`;
}
