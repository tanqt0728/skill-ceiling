// Live board for a second monitor. It reads the same localStorage as the
// game window and updates the moment a score is saved. No network is used:
// both windows only need to be open in the same browser on the same machine.

import { loadEntries, loadSettings, entriesForDay, sortEntries, dayKey } from './leaderboard.js';
import { formatMeters } from './scoring.js';
import { esc } from './markup.js';
import { radarSVG } from './radar.js';
import { LOGO } from './icons.js';
import { createSky, drawSky } from './render/sky.js';

const ROWS = 10;
const ROTATE_SECONDS = 12;
const byId = (id) => document.getElementById(id);

const store = (() => {
  try {
    window.localStorage.getItem('skill-ceiling.probe');
    return window.localStorage;
  } catch {
    return { getItem: () => null, setItem: () => {} };
  }
})();

let entries = [];
let known = null; // ids already shown, so new ones can be animated
let showAll = false;

function rowsHTML(list, freshIds) {
  const rows = [];
  for (let i = 0; i < ROWS; i++) {
    const e = list[i];
    rows.push(
      e
        ? `<li${freshIds.has(e.id) ? ' class="fresh"' : ''}><span class="pos">${i + 1}</span><span class="tag">${esc(e.tag)}</span><span class="kind">${esc(e.archetype)}</span><span class="score">${formatMeters(e.score)}</span></li>`
        : `<li class="empty"><span class="pos">${i + 1}</span><span class="tag">---</span><span class="kind"></span><span class="score"></span></li>`,
    );
  }
  return rows.join('');
}

function render() {
  const settings = loadSettings(store);
  entries = loadEntries(store);
  const now = Date.now();
  const today = entriesForDay(entries, now);
  const hasOlder = entries.length > today.length;
  if (!hasOlder) showAll = false;
  const list = showAll ? sortEntries(entries) : today;

  const ids = new Set(entries.map((e) => e.id));
  const fresh = new Set(known ? [...ids].filter((id) => !known.has(id)) : []);
  known = ids;

  byId('board-list').innerHTML = rowsHTML(list, fresh);
  byId('board-mode').textContent = showAll ? 'ALL-TIME' : 'TODAY';
  byId('board-count').textContent = `${list.length} run${list.length === 1 ? '' : 's'}`;

  const booth = byId('booth-name');
  booth.textContent = settings.booth;
  booth.classList.toggle('hidden', !settings.booth);

  const latest = today.reduce((a, b) => (!a || b.ts > a.ts ? b : a), null);
  byId('latest-tag').textContent = latest ? latest.tag : '---';
  byId('latest-score').textContent = formatMeters(latest ? latest.score : 0);
  byId('latest-kind').textContent = latest ? latest.archetype : 'Waiting for the first run';

  const top = list[0];
  byId('radar-title').textContent = top ? `${top.tag}'S SKILLS (NO. 1)` : "TOP PLAYER'S SKILLS";
  byId('board-radar').innerHTML = radarSVG(top ? top.skills : [0, 0, 0, 0, 0]);
  byId('board-clock').textContent = dayKey(now);
}

// ---- live updates ----
window.addEventListener('storage', render);
if ('BroadcastChannel' in window) new BroadcastChannel('skill-ceiling').addEventListener('message', render);
setInterval(render, 5000); // safety net, and rolls the board over at midnight
setInterval(() => {
  showAll = !showAll;
  render();
}, ROTATE_SECONDS * 1000);

// ---- background ----
const canvas = byId('stage');
const ctx = canvas.getContext('2d');
const sky = createSky(21);
let width = 0;
let height = 0;

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  width = window.innerWidth;
  height = window.innerHeight;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function frame(ts) {
  const t = ts / 1000;
  drawSky(ctx, width, height, 4200 + 2600 * Math.sin(t / 30), t, sky);
  requestAnimationFrame(frame);
}

byId('logo-mark').innerHTML = LOGO;
window.addEventListener('resize', resize);
resize();
render();
requestAnimationFrame(frame);

window.skillCeilingBoard = { rows: () => [...document.querySelectorAll('#board-list li:not(.empty)')].length };
