// The second screen. While somebody plays it shows the race live, then who
// holds the line, and in between the score list. It reads the same localStorage
// as the game window and hears it over a BroadcastChannel. No network is used:
// both windows only need to be open in the same browser on the same machine.

import { loadEntries, loadSettings, entriesForDay, dailyForDay, normalEntries, dayKey } from './leaderboard.js';
import { SKILLS, ceilingOf, formatMeters } from './scoring.js';
import { loadLine } from './line.js';
import { HOUSE_TAG } from './rival.js';
import { isLiveMessage } from './live.js';
import { esc, pipsHTML, rulesHTML } from './markup.js';
import { radarSVG } from './radar.js';
import { DRILL_ICONS, LOGO } from './icons.js';
import { createSky, drawSky } from './render/sky.js';
import { drawTitleRace } from './render/title.js';
import { emWidth } from './ui/dom.js';
import { titleRules, titleWords } from './words.js';
import { CHALLENGER, createLive, gapText, lineClosed, nextCeiling, receive, revealOf, rivalName, takenBy, tick, undefeated } from './board/state.js';
import { breakCeiling, createTower, drawTower, towerLayout } from './board/tower.js';

const ROWS = 10;
const CHART_ROWS = 5; // up to this many scores leave room for the chart of the best one
const ROTATE_SECONDS = 12;
const LISTS = ['today', 'daily', 'all']; // the order the table rotates through
const byId = (id) => document.getElementById(id);

const reduced = new URLSearchParams(location.search).get('motion') !== '1' && matchMedia('(prefers-reduced-motion: reduce)').matches;
document.body.classList.toggle('calm', reduced);

const store = (() => {
  try {
    window.localStorage.getItem('skill-ceiling.probe');
    return window.localStorage;
  } catch {
    return { getItem: () => null, setItem: () => {} };
  }
})();

const seconds = () => performance.now() / 1000;

/** Writes text only when it changed: the live view asks sixty times a second. */
const shown = new Map();
function put(id, text) {
  if (shown.get(id) === text) return;
  shown.set(id, text);
  byId(id).textContent = text;
}
/** The same, and tells the style sheet how long the text is, so it can fit it. */
function putFit(id, text) {
  if (shown.get(id) === text) return;
  put(id, text);
  byId(id).style.setProperty('--len', String(Math.max(3, text.length)));
}

// ---------- the table ----------

let known = null; // ids already shown, so new ones can be animated
let list = 'today';
let rotateNext = false; // set by the rotation timer: move on at the next render
let best = []; // today's runs, for the marks on the tower
let closedAt = null; // when the last line was closed, as far as this board knows
const poster = { on: false, name: HOUSE_TAG, house: true }; // the two gliders above the rules

/**
 * The list after `current` among the ones that have something to show.
 * TODAY is always available, so there is always an answer.
 * @param {string} current
 * @param {Set<string>} available
 */
function nextList(current, available) {
  for (let i = 1; i <= LISTS.length; i++) {
    const v = LISTS[(LISTS.indexOf(current) + i) % LISTS.length];
    if (available.has(v)) return v;
  }
  return 'today';
}

function rowsHTML(runs, freshIds) {
  return runs.slice(0, ROWS).map((e, i) =>
    `<li${freshIds.has(e.id) ? ' class="fresh"' : ''}><span class="pos">${i + 1}</span><span class="tag">${esc(e.tag)}</span><span class="kind">${esc(e.archetype)}</span><span class="score">${formatMeters(e.score)}</span></li>`).join('');
}

/** Who to beat now, in the words of the title screen, and the champions who left undefeated. */
function renderLine(line) {
  const { champion, defences } = line;
  const rival = champion || { tag: HOUSE_TAG, skills: [0, 0, 0, 0, 0], house: true };
  const words = titleWords({ kind: 'line', rival, defences });
  put('holder-title', words.label);
  put('holder-tag', words.name);
  byId('holder-beat').style.setProperty('--em-all', emWidth(`BEAT ${words.name}`).toFixed(2));
  byId('holder-beat').style.setProperty('--em', emWidth(words.name).toFixed(2));
  byId('holder-beat').classList.toggle('house', !champion);
  put('holder-score', champion ? words.meters : ''); // the bot's height is only known when a run starts
  put('holder-plain', words.plain);
  put('holder-note', words.note);
  byId('holder-pips').innerHTML = champion ? pipsHTML(defences) : '';
  poster.name = words.name;
  poster.house = !champion;
  const legends = undefeated(line);
  byId('board-legends').innerHTML = legends.length
    ? `<b>UNDEFEATED</b>${legends.map((h) => `<span class="legend"><strong>${esc(h.tag)}</strong>${formatMeters(h.score)}</span>`).join('')}`
    : 'Beat the player before you. Five drills, ninety seconds, one sky.';
}

function render() {
  const settings = loadSettings(store);
  const entries = loadEntries(store);
  const now = Date.now();
  const day = dayKey(now);
  const lists = { today: entriesForDay(entries, now), daily: dailyForDay(entries, day), all: normalEntries(entries) };
  best = settings.daily ? lists.daily : lists.today;
  const available = new Set(['today']);
  if (lists.daily.length) available.add('daily');
  if (lists.all.length > lists.today.length) available.add('all');
  if (rotateNext) list = nextList(list, available);
  else if (!available.has(list)) list = 'today';
  rotateNext = false;
  const runs = lists[list];

  const ids = new Set(entries.map((e) => e.id));
  const fresh = new Set(known ? [...ids].filter((id) => !known.has(id)) : []);
  known = ids;

  byId('board-list').innerHTML = rowsHTML(runs, fresh);
  const count = `${runs.length} run${runs.length === 1 ? '' : 's'}`;
  // Without a score there is no table: the rules stand there, and the two gliders fly above them.
  const empty = runs.length === 0;
  byId('board-mode').textContent = empty ? 'HOW IT WORKS' : { today: 'TODAY', daily: 'DAILY', all: 'ALL-TIME' }[list];
  byId('board-count').textContent = empty ? '' : list === 'daily' ? `${day} · ${count}` : count;
  byId('board-list').classList.toggle('hidden', empty);
  byId('board-rules').classList.toggle('hidden', !empty);
  if (empty) byId('board-rules').innerHTML = rulesHTML(titleRules('line', HOUSE_TAG));
  poster.on = empty;

  const booth = byId('booth-name');
  booth.textContent = settings.booth;
  booth.classList.toggle('hidden', !settings.booth);
  byId('live-booth').textContent = settings.booth || 'SKILL CEILING';

  const latest = [...lists.today, ...lists.daily].reduce((a, b) => (!a || b.ts > a.ts ? b : a), null);
  byId('latest').classList.toggle('hidden', !latest);
  byId('latest-tag').textContent = latest ? latest.tag : '';
  byId('latest-score').textContent = latest ? formatMeters(latest.score) : '';
  byId('latest-kind').textContent = latest ? latest.archetype : '';

  const chart = !empty && runs.length <= CHART_ROWS;
  byId('board-chart').classList.toggle('hidden', !chart);
  if (chart) {
    byId('radar-title').textContent = `NO. 1: ${runs[0].tag}'S SKILLS`;
    byId('board-radar').innerHTML = radarSVG(runs[0].skills);
  }
  byId('board-clock').textContent = day;

  const line = loadLine(store, now);
  renderLine(line);
  const lastClosed = line.history.length ? line.history[line.history.length - 1].ts : 0;
  if (closedAt !== null && lineClosed(live, lastClosed, closedAt, seconds())) renderReveal();
  closedAt = lastClosed;
  if (live.view === 'reveal') renderReveal(false);
}

// ---------- the live view ----------

const live = createLive();
const tower = createTower();
let shoutAt = 0;
let drawn = null; // the last message on the screen

function renderDuel() {
  const { msg } = live;
  const { rival, scores, drill } = msg;
  const over = msg.phase === 'outro' ? drill.index + 1 : drill.index;
  const wins = [0, 0];
  const cells = SKILLS.map((skill, i) => {
    const mine = Math.round(scores[i] ?? 0);
    const theirs = rival ? Math.round(rival.skills[i]) : 0;
    const who = i < over && rival ? takenBy(mine, theirs) : null;
    if (who === 1) wins[0] += 1;
    if (who === -1) wins[1] += 1;
    const look = (side) => (who === null || who === 0 ? '' : who === side ? ' won' : ' lost');
    return (
      `<li class="${i === drill.index && i >= over ? 'now' : ''}">${DRILL_ICONS[skill.id]}` +
      `<b class="me${look(1)}">${scores[i] === undefined ? '-' : mine}</b>` +
      `<b class="rival${look(-1)}">${rival ? theirs : ''}</b></li>`
    );
  }).join('');
  const title = rival ? `<span class="me">${CHALLENGER} <i>${wins[0]}</i></span><span><i>${wins[1]}</i> ${esc(rivalName(msg))}</span>` : '<span class="me">SKILLS</span>';
  for (const [id, html] of [['duel-list', cells], ['duel-title', title]]) {
    if (shown.get(id) === html) continue;
    shown.set(id, html);
    byId(id).innerHTML = html;
  }
  byId('live-duel').classList.toggle('alone', !rival);
}

/** What changes with each message, about ten times a second. */
function renderMessage() {
  const { msg } = live;
  const { drill } = msg;
  const early = msg.phase === 'intro';
  put('live-step', `${early ? 'NEXT:' : 'DRILL'} ${drill.index + 1} OF ${SKILLS.length} · ${drill.skill.toUpperCase()}`);
  put('live-name', drill.name);
  if (shown.get('icon') !== drill.id && Object.hasOwn(DRILL_ICONS, drill.id)) {
    shown.set('icon', drill.id);
    byId('live-icon').innerHTML = DRILL_ICONS[drill.id];
  }
  byId('live-bar-fill').style.transform = `scaleX(${early ? 0 : drill.progress})`;
  renderDuel();
}

/** What glides in between, every frame. */
function renderLive() {
  const { msg } = live;
  if (msg !== drawn) {
    drawn = msg;
    renderMessage();
  }
  const gap = gapText(live);
  putFit('gap-label', gap.label);
  putFit('gap-value', gap.value);
  byId('live-gap').classList.toggle('player', gap.side > 0);
  const next = nextCeiling(live.me);
  const streak = msg.streak >= 3 ? `STREAK x${msg.streak}` : '';
  put('live-next', streak || (next ? `${next.name} ceiling in ${formatMeters(Math.ceil(next.meters / 10) * 10)}` : 'All six ceilings are broken'));
  byId('live-next').classList.toggle('streak', !!streak);
}

function renderShout() {
  const box = byId('live-shout');
  const { shout } = live;
  if (!shout) {
    box.classList.add('hidden');
    shoutAt = 0;
    return;
  }
  if (shoutAt === shout.at) return;
  shoutAt = shout.at;
  putFit('shout-text', shout.text);
  put('shout-sub', shout.sub);
  box.dataset.tone = { great: 'good', perfect: 'good', miss: 'bad', streak: 'gold', hot: 'gold' }[shout.tone] || shout.tone;
  box.classList.add('hidden');
  void box.offsetWidth; // restart the entry animation
  box.classList.remove('hidden');
}

// ---------- the reveal ----------

/** @param {boolean} [restart] false: only correct the words, the line was booked in the meantime */
function renderReveal(restart = true) {
  const r = revealOf(live.result.outcome, loadLine(store, Date.now()), { now: Date.now() });
  const box = byId('reveal');
  byId('reveal-entering').classList.toggle('hidden', !r.entering);
  box.dataset.tone = r.tone;
  putFit('reveal-name', r.name);
  putFit('reveal-verb', r.verb);
  put('reveal-margin', r.margin);
  put('reveal-note', r.note);
  put('reveal-climb', [r.player, ...r.climb].join(' · '));
  byId('reveal-skills-box').classList.toggle('hidden', !r.rival);
  byId('reveal-count').innerHTML = `<em>${esc(r.player)} ${r.mine}</em> : ${r.theirs} ${esc(r.rival)}`;
  const { scores, rival } = live.result;
  const html = r.taken.map((who, i) =>
    `<li class="${who}"><span>${SKILLS[i].label.toUpperCase()}</span><b>${Math.round(scores[i] ?? 0)}<i>:</i>${rival ? rival.skills[i] : 0}</b></li>`).join('');
  if (shown.get('reveal-skills') !== html) {
    shown.set('reveal-skills', html);
    byId('reveal-skills').innerHTML = html;
  }
  byId('reveal-skills').querySelectorAll('li').forEach((li, i) => li.style.setProperty('--i', String(i)));
  byId('reveal-defences').classList.toggle('hidden', r.defences === null);
  byId('reveal-pips').innerHTML = pipsHTML(r.defences || 0);
  if (restart) {
    document.body.classList.remove('view-reveal');
    void box.offsetWidth;
    showView();
  }
}

let viewNow = 'table';
function showView() {
  viewNow = live.view;
  document.body.className = `board-page view-${viewNow}${reduced ? ' calm' : ''}`;
  byId('live').setAttribute('aria-hidden', String(viewNow !== 'live'));
  byId('table').setAttribute('aria-hidden', String(viewNow !== 'table'));
}

// ---------- news from the game window ----------

function onMessage(data) {
  if (!isLiveMessage(data)) {
    render(); // scores or settings changed
    return;
  }
  const before = live.resultAt;
  receive(live, data, seconds());
  if (live.view === 'reveal' && live.resultAt !== before) renderReveal();
}

window.addEventListener('storage', render);
if ('BroadcastChannel' in window) new BroadcastChannel('skill-ceiling').addEventListener('message', (e) => onMessage(e.data));
setInterval(render, 5000); // safety net, and rolls the board over at midnight
setInterval(() => {
  if (live.view !== 'table') return;
  rotateNext = true;
  render();
}, ROTATE_SECONDS * 1000);

// ---------- frames ----------

const canvas = byId('stage');
const ctx = canvas.getContext('2d');
const sky = createSky(21);
let width = 0;
let height = 0;
let tint = null;
let area = { x: 0, y: 0, w: 1, h: 1 }; // where the tower goes, from the style sheet
let last = 0;

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  width = window.innerWidth;
  height = window.innerHeight;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  tint = ctx.createLinearGradient(0, 0, width, 0);
  tint.addColorStop(0, 'rgba(18, 34, 110, 0.62)');
  tint.addColorStop(0.6, 'rgba(18, 34, 110, 0.4)');
  tint.addColorStop(1, 'rgba(18, 34, 110, 0.26)');
}

function measure() {
  const b = byId('live-tower').getBoundingClientRect();
  area = { x: b.x, y: b.y, w: b.width, h: b.height };
}

function frame(ts) {
  const t = ts / 1000;
  const dt = Math.min(0.1, Math.max(0, t - last));
  last = t;
  for (const e of tick(live, seconds())) {
    if (e.type === 'ceiling' && !reduced) breakCeiling(tower, towerLayout(area), e.rank);
  }
  if (live.view !== viewNow) {
    showView();
    if (viewNow === 'table') render();
  }
  if (viewNow === 'live') {
    renderLive();
    renderShout();
    measure();
  }
  if (viewNow === 'table') {
    drawSky(ctx, width, height, 4200 + 2600 * Math.sin(t / 30), t, sky, { reduced });
    ctx.fillStyle = tint; // a blue veil keeps the words readable on bright clouds
    ctx.fillRect(0, 0, width, height);
    if (poster.on && width > height * 1.15) {
      const b = byId('board-side').getBoundingClientRect();
      drawTitleRace(ctx, { x: b.x + b.width / 2, top: height * 0.1, bottom: b.y, size: height * 0.044 }, poster.name, poster.house, t, reduced);
    }
  } else drawTower(ctx, { w: width, h: height, rect: area, live, best, dt, reduced, bare: viewNow === 'reveal' }, tower);
  requestAnimationFrame(frame);
}

byId('logo-mark').innerHTML = LOGO;
window.addEventListener('resize', resize);
resize();
measure();
render();
showView();
requestAnimationFrame(frame);

// Read-only handle for automated checks.
window.skillCeilingBoard = {
  rows: () => [...document.querySelectorAll('#board-list li')].length,
  view: () => list,
  mode: () => live.view,
  live: () => ({ altitude: Math.round(live.me), rival: Math.round(live.rival), broken: live.broken.map((b) => b.rank.name), shout: live.shout && live.shout.text }),
};
