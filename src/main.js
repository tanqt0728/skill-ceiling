// Skill Ceiling: browser glue. Owns the frame loop, input, screens and sound.
// All rules of the game live in the pure modules this file imports.

import { clamp, makeArena } from './util.js';
import { mulberry32 } from './rng.js';
import { chooseSeed } from './daily.js';
import { DRILLS, RUN_CFG, createRun, stepRun, inputRun, drillProgress, currentDrill } from './run.js';
import { createBot } from './bot.js';
import { SKILLS, METERS_PER_POINT, ceilingOf, rankFor, archetypeFor, coachNote, formatMeters } from './scoring.js';
import {
  addEntry, entriesForDay, dailyForDay, removeDay, mergeEntries, rankOf, toCSV, parseImport, makeId,
  loadEntries, saveEntries, loadSettings, saveSettings, sanitizeBooth, sanitizeTag, dayKey,
} from './leaderboard.js';
import { boardRowsHTML, placeText } from './markup.js';
import { radarSVG } from './radar.js';
import { LOGO, DRILL_ICONS } from './icons.js';
import { createAudio } from './audio.js';
import { createSky, drawSky } from './render/sky.js';
import { createFx, burst, floatText, flash, updateFx, clearFx, drawFx } from './render/fx.js';
import { drawDrill, drawCursor } from './render/drills.js';
import { COLOR } from './render/theme.js';

const STEP = 1 / 120; // fixed logic step, seconds
const TOUCH_SLOP = 0.012; // extra hit radius for fingers, arena units
const IDLE = { title: 15, titleAfterDemo: 10, run: 25, result: 40 };
const GUARD = { title: 0.4, result: 1.2, saved: 0.5 }; // seconds a new screen ignores presses
const TAG_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

const byId = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const opts = {
  bot: params.get('bot') === '1', // a scripted player plays the drills (used by the smoke test)
  skill: clamp(Number(params.get('skill') ?? 0.6) || 0),
  seed: params.get('seed'),
  attract: params.get('attract') !== '0',
  // Test aid: with ?bot=1 the clock can run faster, to soak-test many runs quickly.
  speed: params.get('bot') === '1' ? clamp(Number(params.get('speed')) || 1, 1, 20) : 1,
};

// ---------- storage (may be blocked; the game still runs) ----------

const store = (() => {
  try {
    const s = window.localStorage;
    s.getItem('skill-ceiling.probe');
    return s;
  } catch {
    const map = new Map();
    return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)) };
  }
})();

let entries = loadEntries(store);
let settings = loadSettings(store);
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('skill-ceiling') : null;

// ---------- canvas and world ----------

const canvas = byId('stage');
const ctx = canvas.getContext('2d');
const audio = createAudio();
const sky = createSky(9);
const fx = createFx();

const game = {
  mode: 'title',
  modeAt: 0, // game.time when the mode began
  time: 0,
  run: null,
  demo: false,
  bot: null,
  arena: { w: 1.6, h: 1 },
  view: { ox: 0, oy: 0, s: 1 },
  width: 0,
  height: 0,
  altitude: 0,
  altTarget: 0,
  pointer: { x: 0.8, y: 0.5, source: 'mouse' },
  keys: new Set(),
  keyHold: 0,
  lastInput: 0,
  afterDemo: false,
  result: null, // { scores, ceiling, shown, entryId, saved, type, daily }
  daily: null, // date (YYYY-MM-DD) of the daily challenge being played, or null
  titleDay: '', // the date the title screen was last drawn for
  dayCheckAt: 0,
  frameAt: 0,
  acc: 0,
};

audio.setEnabled(settings.sound);

function stageRect() {
  const hudPx = byId('hud').offsetHeight || Math.round(Math.min(game.width, game.height) * 0.08);
  const pad = Math.round(Math.min(game.width, game.height) * 0.03);
  return { x: pad, y: hudPx + pad * 0.5, w: game.width - pad * 2, h: game.height - hudPx - pad * 1.5 };
}

function updateView() {
  const r = stageRect();
  const s = Math.min(r.w / game.arena.w, r.h / game.arena.h);
  game.view = { s, ox: r.x + (r.w - game.arena.w * s) / 2, oy: r.y + (r.h - game.arena.h * s) / 2 };
}

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  game.width = window.innerWidth;
  game.height = window.innerHeight;
  canvas.width = Math.round(game.width * dpr);
  canvas.height = Math.round(game.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!game.run) {
    const r = stageRect();
    game.arena = makeArena(r.w, r.h);
  }
  updateView();
}

const toArena = (clientX, clientY) => ({ x: (clientX - game.view.ox) / game.view.s, y: (clientY - game.view.oy) / game.view.s });

// ---------- sound helpers ----------

const quiet = () => game.mode === 'attract' && !settings.attractSound;
const sfx = (name, o) => { if (!quiet()) audio.play(name, o); };

// ---------- screens ----------

function setMode(mode) {
  game.mode = mode;
  game.modeAt = game.time;
  document.body.className = `mode-${mode}${game.pointer.source === 'key' ? ' input-key' : ''}`;
  byId('screen-title').classList.toggle('hidden', mode !== 'title');
  byId('screen-result').classList.toggle('hidden', mode !== 'result');
  byId('hud').classList.toggle('hidden', mode !== 'run' && mode !== 'attract');
  byId('demo-banner').classList.toggle('hidden', mode !== 'attract');
  if (mode !== 'run' && mode !== 'attract') {
    byId('card-intro').classList.add('hidden');
    byId('card-outro').classList.add('hidden');
  }
  if (document.activeElement && document.activeElement !== document.body && !byId('operator').open) document.activeElement.blur();
}

const sinceMode = () => game.time - game.modeAt;
const today = () => entriesForDay(entries, Date.now());
const todayDaily = () => dailyForDay(entries, dayKey(Date.now()));

function renderTitleBoard() {
  const day = dayKey(Date.now());
  const daily = settings.daily;
  game.titleDay = day;
  const list = daily ? todayDaily() : today();
  byId('title-board-title').textContent = daily ? "TODAY'S DAILY TOP 5" : "TODAY'S TOP 5";
  byId('title-board').innerHTML = boardRowsHTML(list, { limit: 5 });
  const empty = byId('title-board-empty');
  empty.innerHTML = daily ? 'No daily scores yet today.<br>Set the first one.' : 'No scores yet today.<br>Set the first one.';
  empty.classList.toggle('hidden', list.length > 0);
  const toggle = byId('btn-daily');
  toggle.setAttribute('aria-checked', String(daily));
  toggle.classList.toggle('on', daily);
  byId('daily-date').textContent = daily ? `${day} · same drills for everyone` : 'Same drills for everyone today';
  const booth = byId('booth-name');
  booth.textContent = settings.booth;
  booth.classList.toggle('hidden', !settings.booth);
  byId('btn-sound').textContent = `Sound: ${settings.sound ? 'on' : 'off'}`;
}

function showTitle(afterDemo = false) {
  audio.musicStop();
  game.run = null;
  game.bot = null;
  game.demo = false;
  game.result = null;
  game.daily = null;
  game.afterDemo = afterDemo;
  game.altTarget = 0;
  game.keys.clear();
  clearFx(fx);
  entries = loadEntries(store);
  renderTitleBoard();
  setMode('title');
  resize();
  game.lastInput = game.time;
}

function showIntro() {
  const def = currentDrill(game.run);
  byId('intro-step').textContent = `DRILL ${game.run.index + 1} OF ${DRILLS.length}`;
  byId('intro-name').textContent = def.name;
  byId('intro-skill').textContent = `Tests your ${def.skill.toLowerCase()}`;
  byId('intro-hint').textContent = def.hint;
  byId('intro-control').textContent = def.control;
  byId('intro-icon').innerHTML = DRILL_ICONS[def.id];
  byId('card-outro').classList.add('hidden');
  const card = byId('card-intro');
  card.classList.add('hidden');
  void card.offsetWidth; // restart the entry animation
  card.classList.remove('hidden');
  byId('hud-step').textContent = `${game.run.index + 1} / ${DRILLS.length}`;
  byId('hud-name').textContent = def.name;
  sfx('whoosh');
}

function showOutro(score) {
  const def = currentDrill(game.run);
  byId('outro-skill').textContent = def.skill.toUpperCase();
  byId('outro-score').textContent = String(score);
  byId('outro-climb').textContent = `+${formatMeters(score * METERS_PER_POINT)}`;
  byId('outro-summary').textContent = game.run.summaries[game.run.summaries.length - 1] || '';
  const meter = byId('outro-meter');
  meter.style.width = '0%';
  const card = byId('card-outro');
  card.classList.remove('hidden');
  void card.offsetWidth;
  meter.style.width = `${score}%`;
}

function startRun(demo = false) {
  audio.unlock();
  setMode(demo ? 'attract' : 'run'); // shows the HUD first, so the play area is measured with it in place
  game.run = null;
  resize();
  const { seed, daily } = chooseSeed({
    demo, urlSeed: opts.seed, bot: opts.bot, daily: settings.daily,
    day: dayKey(Date.now()), // fixed for the whole run, even across midnight
    random: (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0,
  });
  game.daily = daily;
  game.run = createRun(seed, game.arena);
  game.demo = demo;
  game.bot = demo ? createBot(mulberry32(seed ^ 0x51ed), 0.55) : opts.bot ? createBot(mulberry32(seed ^ 0x51ed), opts.skill) : null;
  game.altitude = demo ? game.altitude : 0;
  game.altTarget = 0;
  game.result = null;
  game.pointer.x = game.arena.w / 2;
  game.pointer.y = game.arena.h / 2;
  game.keys.clear();
  clearFx(fx);
  game.lastInput = game.time;
  if (!demo) sfx('start');
  showIntro();
}

function abortRun() {
  showTitle(false);
}

function showResult() {
  audio.musicStop();
  const scores = [...game.run.scores];
  const ceiling = ceilingOf(scores);
  const rank = rankFor(ceiling);
  const type = archetypeFor(scores);
  game.result = { scores, ceiling, shown: 0, entryId: null, saved: false, type, daily: game.daily };
  const badge = byId('result-daily');
  badge.textContent = game.daily ? `DAILY CHALLENGE · ${game.daily}` : '';
  badge.classList.toggle('hidden', !game.daily);
  game.altTarget = ceiling;
  byId('result-ceiling').textContent = formatMeters(0);
  byId('result-rank').textContent = rank.name;
  byId('result-next').textContent = rank.nextName ? `${formatMeters(rank.toNext)} below ${rank.nextName}` : 'Top of the chart';
  byId('result-type').textContent = type.title;
  byId('result-type-line').textContent = type.line;
  byId('result-note').textContent = `Coach's note: ${coachNote(scores)}`;
  byId('radar').innerHTML = radarSVG(scores);
  byId('skill-list').innerHTML = SKILLS.map((s, i) => `<li><b>${scores[i]}</b>${s.label.toUpperCase()}</li>`).join('');
  byId('save-box').classList.remove('hidden');
  byId('saved-box').classList.add('hidden');
  tag.set(opts.bot ? 'BOT' : 'AAA');
  setMode('result');
  game.lastInput = game.time;
  sfx('fanfare', { tier: rank.index });
}

function saveScore() {
  const res = game.result;
  if (!res || res.saved) return;
  const now = Date.now();
  const entry = {
    id: makeId(now, Math.random()), tag: sanitizeTag(tag.value), skills: res.scores, archetype: res.type.title, ts: now,
    ...(res.daily ? { daily: res.daily } : {}),
  };
  entries = addEntry(loadEntries(store), entry); // re-read first, another tab may have saved
  saveEntries(store, entries);
  if (channel) channel.postMessage({ type: 'scores', id: entry.id });
  res.saved = true;
  res.entryId = entry.id;
  const list = res.daily ? dailyForDay(entries, res.daily) : today();
  const where = !res.daily ? 'today' : res.daily === dayKey(now) ? "in today's daily" : `in the ${res.daily} daily`;
  byId('saved-title').textContent = res.daily ? `DAILY · ${res.daily}` : "TODAY'S BOARD";
  byId('saved-place').textContent = placeText(rankOf(list, entry.id), list.length, where);
  byId('result-board').innerHTML = boardRowsHTML(list, { limit: 5, highlightId: entry.id });
  byId('save-box').classList.add('hidden');
  byId('saved-box').classList.remove('hidden');
  game.modeAt = game.time; // restart the press guard
  game.lastInput = game.time;
  sfx('score', { score: 100 });
}

// ---------- tag entry (three letters, arcade style) ----------

const tag = (() => {
  const root = byId('tag-entry');
  let letters = ['A', 'A', 'A'];
  let active = 0;
  const render = () => {
    root.innerHTML = letters
      .map((ch, i) =>
        `<div class="tag-slot${i === active ? ' active' : ''}" data-i="${i}">` +
        '<button type="button" data-d="1" tabindex="-1" aria-label="Next letter">&#9650;</button>' +
        `<div class="letter" data-pick="1">${ch}</div>` +
        '<button type="button" data-d="-1" tabindex="-1" aria-label="Previous letter">&#9660;</button>' +
        '</div>')
      .join('');
  };
  const cycle = (i, d) => {
    const at = TAG_CHARS.indexOf(letters[i]);
    letters[i] = TAG_CHARS[(at + d + TAG_CHARS.length) % TAG_CHARS.length];
  };
  root.addEventListener('click', (e) => {
    const slot = e.target.closest('.tag-slot');
    if (!slot) return;
    active = Number(slot.dataset.i);
    if (e.target.dataset.d) cycle(active, Number(e.target.dataset.d));
    sfx('ui');
    render();
  });
  render();
  return {
    get value() { return letters.join(''); },
    set(text) {
      const clean = String(text).toUpperCase().replace(/[^A-Z0-9]/g, '').padEnd(3, 'A').slice(0, 3);
      letters = clean.split('');
      active = 0;
      render();
    },
    /** Returns true when the key was used. */
    key(e) {
      const k = e.key;
      if (k.length === 1 && TAG_CHARS.includes(k.toUpperCase())) {
        letters[active] = k.toUpperCase();
        active = Math.min(2, active + 1);
      } else if (k === 'Backspace' || k === 'ArrowLeft') {
        active = Math.max(0, active - 1);
      } else if (k === 'ArrowRight' || k === 'Tab') {
        active = Math.min(2, active + 1);
      } else if (k === 'ArrowUp') {
        cycle(active, 1);
      } else if (k === 'ArrowDown') {
        cycle(active, -1);
      } else {
        return false;
      }
      sfx('ui');
      render();
      return true;
    },
  };
})();

// ---------- run events -> sound, effects, cards ----------

function onEvents(events) {
  const drill = game.run && game.run.drill;
  const cx = game.arena.w / 2;
  const cy = game.arena.h / 2;
  for (const e of events) {
    switch (e.type) {
      case 'intro':
        showIntro();
        break;
      case 'drillStart':
        byId('card-intro').classList.add('hidden');
        clearFx(fx);
        if (game.bot) game.bot.reset();
        if (!quiet()) audio.musicStart(game.run.index);
        game.lastInput = game.time;
        break;
      case 'drillEnd':
        audio.musicStop();
        game.altTarget = ceilingOf(game.run.scores);
        showOutro(e.score);
        sfx('score', { score: e.score });
        break;
      case 'runEnd':
        if (game.demo) showTitle(true);
        else showResult();
        return;
      case 'go':
        sfx('go');
        flash(fx, COLOR.mint, 0.25);
        break;
      case 'decoy':
        sfx('decoy');
        break;
      case 'hit': {
        sfx('hit', { streak: e.streak || 1, perfect: !!e.perfect });
        const x = e.x ?? cx;
        const y = e.y ?? cy;
        if (drill && drill.id === 'timing') {
          flash(fx, e.perfect ? COLOR.mint : COLOR.amber, 0.25);
          if (e.perfect) floatText(fx, cx, cy - 0.4, 'DEAD CENTER', COLOR.mint, 0.045);
        } else {
          burst(fx, x, y, drill && drill.id === 'aware' ? COLOR.mint : COLOR.amber, 14, 0.6);
        }
        break;
      }
      case 'miss':
        sfx('miss');
        if (e.x != null) burst(fx, e.x, e.y, COLOR.coral, 6, 0.25);
        if (drill && drill.id === 'timing') flash(fx, COLOR.coral, 0.2);
        break;
      case 'expire':
        sfx('expire');
        break;
      case 'lock':
        sfx('lock');
        break;
      case 'shuffle':
      case 'pick':
        sfx('tick');
        break;
      default:
        break;
    }
  }
}

function sendInput(e) {
  if (!game.run || game.mode !== 'run' || game.bot) return;
  onEvents(inputRun(game.run, e));
}

// ---------- pointer and keyboard ----------

function noteInput() {
  game.lastInput = game.time;
  audio.unlock();
}

function setSource(source) {
  if (game.pointer.source === source) return;
  game.pointer.source = source;
  document.body.classList.toggle('input-key', source === 'key');
}

const leadFor = (e) => clamp((e.timeStamp - game.frameAt) / 1000 + game.acc, 0, 0.05);

window.addEventListener('pointerdown', (e) => {
  noteInput();
  if (game.mode === 'attract') {
    e.preventDefault();
    showTitle(false);
    return;
  }
  if (game.mode !== 'run' || e.target !== canvas) return;
  e.preventDefault();
  const touch = e.pointerType === 'touch';
  setSource(touch ? 'touch' : 'mouse');
  const p = toArena(e.clientX, e.clientY);
  game.pointer.x = p.x;
  game.pointer.y = p.y;
  sendInput({ type: 'down', x: p.x, y: p.y, slop: touch ? TOUCH_SLOP : 0, lead: leadFor(e) });
}, { passive: false });

window.addEventListener('pointermove', (e) => {
  if (game.mode !== 'run') return;
  const touch = e.pointerType === 'touch';
  setSource(touch ? 'touch' : 'mouse');
  const p = toArena(e.clientX, e.clientY);
  game.pointer.x = p.x;
  game.pointer.y = p.y;
  game.lastInput = game.time;
  sendInput({ type: 'move', x: p.x, y: p.y, slop: touch ? TOUCH_SLOP : 0 });
});

for (const type of ['pointerup', 'pointercancel']) {
  window.addEventListener(type, (e) => {
    if (game.mode === 'run' && e.pointerType === 'touch') sendInput({ type: 'up' });
  });
}

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

const MOVE_KEYS = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  a: [-1, 0], d: [1, 0], w: [0, -1], s: [0, 1],
};
const isAction = (k) => k === ' ' || k === 'Enter' || k === 'Spacebar';

function toggleSound() {
  settings = { ...settings, sound: !settings.sound };
  saveSettings(store, settings);
  audio.setEnabled(settings.sound);
  renderTitleBoard();
  if (settings.sound) audio.play('ui');
}

/** Flips the daily-challenge switch, stores it and tells the other windows. */
function toggleDaily() {
  settings = { ...settings, daily: !settings.daily };
  saveSettings(store, settings);
  if (channel) channel.postMessage({ type: 'settings' });
  renderTitleBoard();
  sfx('ui');
}

function toggleFullScreen() {
  const doc = document;
  if (doc.fullscreenElement) doc.exitFullscreen?.();
  else doc.documentElement.requestFullscreen?.().catch(() => {});
}

window.addEventListener('keydown', (e) => {
  if (byId('operator').open) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  noteInput();
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;

  if (game.mode === 'attract') {
    e.preventDefault();
    showTitle(false);
    return;
  }

  if (game.mode === 'result') {
    const res = game.result;
    if (!res.saved) {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (sinceMode() > GUARD.result) saveScore();
      } else if (tag.key(e)) {
        e.preventDefault();
      }
    } else if (isAction(e.key)) {
      e.preventDefault();
      if (sinceMode() > GUARD.saved && !e.repeat) startRun(false);
    } else if (e.key === 'Escape') {
      showTitle(false);
    }
    return;
  }

  if (key === 'm') return toggleSound();
  if (key === 'f') return toggleFullScreen();

  if (game.mode === 'title') {
    // A button that has keyboard focus (reached with Tab) gets the press itself.
    if (isAction(e.key) && e.target instanceof Element && e.target.closest('#screen-title button')) return;
    if (key === 'd') {
      if (!e.repeat) toggleDaily();
      return;
    }
    if (isAction(e.key)) {
      e.preventDefault();
      if (sinceMode() > GUARD.title && !e.repeat) startRun(false);
    } else if (e.shiftKey && key === 'o') {
      openOperator();
    }
    return;
  }

  if (game.mode === 'run') {
    if (MOVE_KEYS[key]) {
      e.preventDefault();
      game.keys.add(key);
      setSource('key');
    } else if (isAction(e.key)) {
      e.preventDefault();
      if (!e.repeat) sendInput({ type: 'down', x: game.pointer.x, y: game.pointer.y, slop: 0, lead: leadFor(e) });
    } else if (e.key === 'Escape') {
      abortRun();
    }
  }
});

window.addEventListener('keyup', (e) => {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  game.keys.delete(key);
});

window.addEventListener('blur', () => game.keys.clear());

function moveKeyCursor(dt) {
  if (game.mode !== 'run' || game.bot || game.keys.size === 0) {
    game.keyHold = 0;
    return;
  }
  let dx = 0;
  let dy = 0;
  for (const k of game.keys) {
    const m = MOVE_KEYS[k];
    if (m) { dx += m[0]; dy += m[1]; }
  }
  if (!dx && !dy) return;
  game.keyHold += dt;
  const len = Math.hypot(dx, dy);
  const speed = 0.55 + 1.35 * clamp(game.keyHold / 0.3); // starts gentle, then fast
  game.pointer.x = clamp(game.pointer.x + (dx / len) * speed * dt, 0, game.arena.w);
  game.pointer.y = clamp(game.pointer.y + (dy / len) * speed * dt, 0, game.arena.h);
  game.lastInput = game.time;
  sendInput({ type: 'move', x: game.pointer.x, y: game.pointer.y, slop: 0 });
}

// ---------- buttons ----------

byId('btn-start').addEventListener('click', () => {
  noteInput();
  if (game.mode === 'title' && sinceMode() > GUARD.title) startRun(false);
});
byId('btn-save').addEventListener('click', () => {
  noteInput();
  if (game.mode === 'result' && sinceMode() > GUARD.result) saveScore();
});
byId('btn-again').addEventListener('click', () => {
  noteInput();
  if (game.mode === 'result' && game.result.saved && sinceMode() > GUARD.saved) startRun(false);
});
byId('btn-daily').addEventListener('click', () => {
  noteInput();
  if (game.mode === 'title') toggleDaily();
});
byId('btn-sound').addEventListener('click', () => { noteInput(); toggleSound(); });
// After a mouse or touch click (detail > 0) a title button lets go of the focus,
// so the next Space or Enter starts the run as before. A click made with the
// keyboard (detail 0) keeps the focus for the next press.
byId('screen-title').addEventListener('click', (e) => {
  const button = e.target instanceof Element ? e.target.closest('button') : null;
  if (button && e.detail > 0) button.blur();
});
byId('btn-full').addEventListener('click', () => { noteInput(); toggleFullScreen(); });

// ---------- staff panel ----------

const op = {
  dialog: byId('operator'),
  status(text) { byId('op-status').textContent = text; },
};

function openOperator() {
  if (op.dialog.open) return;
  byId('op-booth').value = settings.booth;
  byId('op-sound').checked = settings.sound;
  byId('op-attract').checked = settings.attractSound;
  op.status(`${entries.length} score${entries.length === 1 ? '' : 's'} stored, ${today().length} today, ${todayDaily().length} daily today.`);
  resetConfirm();
  if (op.dialog.showModal) op.dialog.showModal();
  else op.dialog.setAttribute('open', '');
}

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

function commitEntries(next, message) {
  entries = next;
  saveEntries(store, entries);
  if (channel) channel.postMessage({ type: 'scores' });
  renderTitleBoard();
  op.status(message);
}

let confirmTimer = 0;
function resetConfirm() {
  clearTimeout(confirmTimer);
  byId('op-clear-day').textContent = "Clear today's scores";
  byId('op-clear-all').textContent = 'Clear all scores';
  byId('op-clear-day').dataset.armed = '';
  byId('op-clear-all').dataset.armed = '';
}
function confirmThen(button, action) {
  if (button.dataset.armed === '1') {
    resetConfirm();
    action();
    return;
  }
  resetConfirm();
  button.dataset.armed = '1';
  button.textContent = 'Press again to confirm';
  confirmTimer = setTimeout(resetConfirm, 4000);
}

{
  // The Staff button needs a two-second hold, so a curious fan does not open it by accident.
  const btn = byId('btn-operator');
  let timer = 0;
  const cancel = () => { clearTimeout(timer); btn.textContent = 'Staff'; };
  btn.addEventListener('pointerdown', () => {
    btn.textContent = 'Keep holding...';
    timer = setTimeout(() => { cancel(); openOperator(); }, 2000);
  });
  for (const t of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(t, cancel);

  const saveOps = () => {
    settings = { ...settings, booth: sanitizeBooth(byId('op-booth').value), sound: byId('op-sound').checked, attractSound: byId('op-attract').checked };
    saveSettings(store, settings);
    audio.setEnabled(settings.sound);
    if (channel) channel.postMessage({ type: 'settings' });
    renderTitleBoard();
  };
  byId('op-booth').addEventListener('input', saveOps);
  byId('op-sound').addEventListener('change', saveOps);
  byId('op-attract').addEventListener('change', saveOps);
  byId('op-board').addEventListener('click', () => window.open('board.html', 'skill-ceiling-board'));
  byId('op-csv').addEventListener('click', () => {
    download(`skill-ceiling-scores-${dayKey(Date.now())}.csv`, toCSV(entries), 'text/csv');
    op.status('CSV file saved to the downloads folder.');
  });
  byId('op-json').addEventListener('click', () => {
    const body = JSON.stringify({ app: 'skill-ceiling', version: 1, exported: new Date().toISOString(), entries }, null, 2);
    download(`skill-ceiling-backup-${dayKey(Date.now())}.json`, body, 'application/json');
    op.status('Backup file saved to the downloads folder.');
  });
  byId('op-import').addEventListener('click', () => byId('op-file').click());
  byId('op-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const incoming = parseImport(await file.text());
      const before = entries.length;
      commitEntries(mergeEntries(entries, incoming), '');
      op.status(`Imported ${incoming.length} scores, ${entries.length - before} of them new.`);
    } catch (err) {
      op.status(`Could not read that file: ${err.message}`);
    }
  });
  byId('op-clear-day').addEventListener('click', (e) => confirmThen(e.currentTarget, () => commitEntries(removeDay(entries, Date.now()), "Today's scores cleared.")));
  byId('op-clear-all').addEventListener('click', (e) => confirmThen(e.currentTarget, () => commitEntries([], 'All scores cleared.')));
  op.dialog.addEventListener('close', () => { game.lastInput = game.time; game.modeAt = game.time; });
}

// Another tab (for example the board window, or a second station) changed the scores.
const refreshFromStorage = () => {
  entries = loadEntries(store);
  settings = loadSettings(store);
  if (game.mode === 'title') renderTitleBoard();
};
window.addEventListener('storage', refreshFromStorage);
if (channel) channel.addEventListener('message', refreshFromStorage);

// ---------- frame loop ----------

function update(dt) {
  game.time += dt;
  if (game.run && (game.mode === 'run' || game.mode === 'attract')) {
    moveKeyCursor(dt);
    if (game.bot && game.run.phase === 'drill') {
      for (const e of game.bot.act(game.run.drill, dt)) onEvents(inputRun(game.run, e));
      if (game.run) { game.pointer.x = game.bot.pointer.x; game.pointer.y = game.bot.pointer.y; }
    }
    if (game.run) onEvents(stepRun(game.run, dt));
  }
  updateFx(fx, dt);
  game.altitude += (game.altTarget - game.altitude) * (1 - Math.exp(-2.6 * dt));

  // Past midnight the title shows the new day's lists and date.
  if (game.mode === 'title' && game.time - game.dayCheckAt >= 1) {
    game.dayCheckAt = game.time;
    if (dayKey(Date.now()) !== game.titleDay) renderTitleBoard();
  }

  // Idle handling keeps the station ready for the next player.
  const idle = game.time - game.lastInput;
  if (game.mode === 'title' && opts.attract && !byId('operator').open && idle > (game.afterDemo ? IDLE.titleAfterDemo : IDLE.title)) {
    startRun(true);
  } else if (game.mode === 'run' && !game.bot && idle > IDLE.run) {
    abortRun();
  } else if (game.mode === 'result' && idle > IDLE.result) {
    if (!game.result.saved) saveScore();
    showTitle(false);
  }
}

function render() {
  const { width: w, height: h } = game;
  drawSky(ctx, w, h, game.altitude, game.time, sky, { ladder: game.mode !== 'title', rankNames: game.mode !== 'result' });
  const run = game.run;
  if (run && (game.mode === 'run' || game.mode === 'attract')) {
    if (run.phase === 'drill') {
      drawDrill(ctx, run.drill, game.view, game.time, fx);
      drawFx(ctx, fx, game.view);
      if (game.bot || game.pointer.source === 'key') drawCursor(ctx, game.view, game.pointer.x, game.pointer.y, game.bot ? COLOR.amber : COLOR.paper);
    }
    byId('hud-bar-fill').style.width = `${Math.round(drillProgress(run) * 1000) / 10}%`;
    byId('hud-alt').textContent = formatMeters(Math.round(game.altitude / 10) * 10);
    if (run.phase === 'intro') byId('intro-timer').style.transform = `scaleX(${clamp(1 - run.phaseT / RUN_CFG.intro)})`;
  }
  if (game.mode === 'result' && game.result) {
    const res = game.result;
    const k = clamp(sinceModeFor(res) / 1.3);
    const eased = 1 - (1 - k) ** 3;
    const shown = Math.round((res.ceiling * eased) / 10) * 10;
    if (shown !== res.shown) {
      res.shown = shown;
      byId('result-ceiling').textContent = formatMeters(k >= 1 ? res.ceiling : shown);
    }
  }
}

// The count-up runs from the moment the result appeared, not from the last save.
function sinceModeFor(res) {
  if (res.startedAt == null) res.startedAt = game.time;
  return game.time - res.startedAt;
}

function frame(ts) {
  const delta = Math.min(0.1, Math.max(0, (ts - game.frameAt) / 1000));
  game.frameAt = ts;
  game.acc += delta * opts.speed;
  while (game.acc >= STEP) {
    update(STEP);
    game.acc -= STEP;
  }
  audio.update();
  render();
  requestAnimationFrame(frame);
}

// ---------- start-up ----------

byId('logo-mark').innerHTML = LOGO;
byId('chips').innerHTML = DRILLS.map((d) => `<li>${DRILL_ICONS[d.id]}${d.name}<small>${d.skill}</small></li>`).join('');

window.addEventListener('resize', resize);
window.addEventListener('orientationchange', resize);

// Keep a booth screen awake where the browser supports it.
let wakeLock = null;
async function keepAwake() {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch { /* not allowed right now; try again on the next gesture */ }
}
window.addEventListener('pointerdown', keepAwake);
window.addEventListener('keydown', keepAwake);
document.addEventListener('visibilitychange', () => { if (!document.hidden) void keepAwake(); });

// Offline support: on https (or with ?sw=1 for local testing) cache the files once.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || params.get('sw') === '1')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// Read-only handle for automated checks.
window.skillCeiling = {
  snapshot() {
    const run = game.run;
    return {
      mode: game.mode,
      demo: game.demo,
      daily: game.daily,
      dailySwitch: settings.daily,
      phase: run ? run.phase : null,
      drill: run ? run.index : null,
      scores: run ? [...run.scores] : game.result ? [...game.result.scores] : [],
      ceiling: game.result ? game.result.ceiling : null,
      saved: game.result ? game.result.saved : false,
      altitude: Math.round(game.altitude),
      entries: entries.length,
      arena: { ...game.arena },
      view: { ...game.view },
      drillId: run && run.drill ? run.drill.id : null,
      drillPhase: run && run.drill ? run.drill.phase || null : null,
      target: run && run.drill && run.drill.target ? { x: run.drill.target.x, y: run.drill.target.y } : null,
      orb: run && run.drill && run.drill.orb ? { ...run.drill.orb } : null,
      dots: run && run.drill && run.drill.dots ? run.drill.dots.map((d) => ({ x: d.x, y: d.y, marked: d.marked, picked: d.picked })) : null,
      ring: run && run.drill && run.drill.id === 'timing' ? { theta: run.drill.theta, phi: run.drill.phi, hw: run.drill.hw, dir: run.drill.dir, omega: run.drill.omega } : null,
      pointer: { ...game.pointer },
      time: game.time,
      audioPeak: audio.peak(),
    };
  },
};

resize();
showTitle(false);
requestAnimationFrame((ts) => {
  game.frameAt = ts;
  requestAnimationFrame(frame);
});
