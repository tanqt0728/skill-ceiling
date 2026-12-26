// The staff panel: booth name, switches, exports, imports and clearing.

import { MAX_ENTRIES, dayKey, dayTotals, mergeImport, parseImport, removeDay, sanitizeBooth, sanitizeCardBase, toCSV } from '../leaderboard.js';
import { importText } from '../markup.js';
import { byId } from './dom.js';

const HOLD = 2000; // the Staff button needs a two-second hold, so a curious fan does not open it by accident
const DANGER = { 'op-line': 'Start a new line', 'op-clear-day': "Clear today's scores", 'op-clear-all': 'Clear all scores' };

function download(name, text, mime) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * @param {Object} game what the panel may read and change
 * @param {function(): Object} game.settings
 * @param {function(Object): void} game.change stores changed settings
 * @param {function(): Array<Object>} game.entries
 * @param {function(Array<Object>): void} game.replaceEntries
 * @param {function(('new'|'today'|'all')): void} game.resetLine
 * @param {function(): void} game.fullScreen
 * @param {function(): void} game.closed
 */
export function createStaff(game) {
  const dialog = byId('operator');
  const status = (text) => { byId('op-status').textContent = text; };
  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  let confirmTimer = 0;
  function resetConfirm() {
    clearTimeout(confirmTimer);
    for (const [id, text] of Object.entries(DANGER)) {
      byId(id).textContent = text;
      byId(id).dataset.armed = '';
    }
  }
  function confirmThen(id, action) {
    const button = byId(id);
    button.addEventListener('click', () => {
      const armed = button.dataset.armed === '1';
      resetConfirm();
      if (armed) {
        action();
        return;
      }
      button.dataset.armed = '1';
      button.textContent = 'Press again to confirm';
      confirmTimer = setTimeout(resetConfirm, 4000);
    });
  }

  function open() {
    if (dialog.open) return;
    const s = game.settings();
    byId('op-booth').value = s.booth;
    byId('op-card').value = s.cardBase;
    byId('op-sound').checked = s.sound;
    byId('op-attract').checked = s.attractSound;
    byId('op-daily').checked = s.daily;
    byId('op-lock').checked = s.boothLock;
    const day = dayTotals(game.entries(), Date.now());
    status(`${count(game.entries().length, 'score')} stored. Today: ${count(day.runs, 'run')}, ${day.daily} daily, ${day.guests} left without a tag.`);
    resetConfirm();
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  const btn = byId('btn-operator');
  let timer = 0;
  const cancel = () => { clearTimeout(timer); btn.textContent = 'Staff'; };
  btn.addEventListener('pointerdown', () => {
    btn.textContent = 'Keep holding...';
    timer = setTimeout(() => { cancel(); open(); }, HOLD);
  });
  for (const t of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(t, cancel);

  const save = () => game.change({
    booth: sanitizeBooth(byId('op-booth').value),
    sound: byId('op-sound').checked,
    attractSound: byId('op-attract').checked,
    daily: byId('op-daily').checked,
    boothLock: byId('op-lock').checked,
  });
  byId('op-booth').addEventListener('input', save);
  for (const id of ['op-sound', 'op-attract', 'op-daily', 'op-lock']) byId(id).addEventListener('change', save);
  byId('op-card').addEventListener('change', (e) => {
    const typed = e.target.value.trim();
    const cardBase = sanitizeCardBase(typed);
    game.change({ cardBase });
    e.target.value = cardBase;
    status(cardBase ? `QR codes now open ${cardBase}` : typed ? 'That address cannot be used. It must start with https:// and be short.' : 'QR codes use the standard card page.');
  });

  byId('op-board').addEventListener('click', () => window.open('board.html', 'skill-ceiling-board'));
  byId('op-full').addEventListener('click', game.fullScreen);
  byId('op-csv').addEventListener('click', () => {
    download(`skill-ceiling-scores-${dayKey(Date.now())}.csv`, toCSV(game.entries()), 'text/csv');
    status('CSV file saved to the downloads folder.');
  });
  byId('op-json').addEventListener('click', () => {
    const body = JSON.stringify({ app: 'skill-ceiling', version: 1, exported: new Date().toISOString(), entries: game.entries() }, null, 2);
    download(`skill-ceiling-backup-${dayKey(Date.now())}.json`, body, 'application/json');
    status('Backup file saved to the downloads folder.');
  });
  byId('op-import').addEventListener('click', () => byId('op-file').click());
  byId('op-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const result = mergeImport(game.entries(), parseImport(await file.text()), MAX_ENTRIES, Date.now());
      game.replaceEntries(result.entries);
      status(importText(result, MAX_ENTRIES));
    } catch (err) {
      status(`Could not read that file: ${err.message}`);
    }
  });

  confirmThen('op-line', () => {
    game.resetLine('new');
    status('A new line is open. HOUSE BOT waits for the first player.');
  });
  confirmThen('op-clear-day', () => {
    game.resetLine('today');
    game.replaceEntries(removeDay(game.entries(), Date.now()));
    status("Today's scores and today's line cleared.");
  });
  confirmThen('op-clear-all', () => {
    game.resetLine('all');
    game.replaceEntries([]);
    status('All scores cleared.');
  });
  dialog.addEventListener('close', game.closed);

  return { open, get isOpen() { return dialog.open; } };
}
