// Skill Ceiling: browser glue. Owns the frame loop, input, screens and sound.
// All rules of the game live in the pure modules this file imports.

import { clamp, makeArena } from './util.js';
import { mulberry32 } from './rng.js';
import { chooseSeed } from './daily.js';
import { DRILLS, RUN_CFG, createRun, stepRun, inputRun, drillProgress, currentDrill, liveCeiling } from './run.js';
import { createBot } from './bot.js';
import { METERS_PER_POINT, archetypeFor, ceilingOf, coachNote, formatMeters, rankFor, ranksCrossed } from './scoring.js';
import { compareRun, createRecorder, dailyRival, fairSeed, finishRecording, houseRival, parseVs, recordStep, rivalAltitude, rivalFromScores } from './rival.js';
import { loadLine, opponentFor, saveLine, settleLine } from './line.js';
import { createTicker, liveMessage, liveOutcome } from './live.js';
import {
  MAX_ENTRIES, DEFAULT_TAG, addEntry, claimCode, entriesForDay, dailyForDay, rankOf, makeId,
  loadEntries, saveEntries, loadSettings, saveSettings, sanitizeTag, dayKey,
} from './leaderboard.js';
import { boardRowsHTML, duelHTML, esc, pipsHTML, placeText, rulesHTML, tallyHTML } from './markup.js';
import { cardPageFor, drillVerdict, gapLine, lineStake, savedWords, titleRules, titleWords, verdict } from './words.js';
import { encodeCard } from './cardlink.js';
import { qrSVG } from './qr.js';
import { radarSVG } from './radar.js';
import { LOGO, DRILL_ICONS } from './icons.js';
import { createAudio } from './audio.js';
import { createSky, drawSky, warmSky } from './render/sky.js';
import { createFx, clearFx, drawFx, flash, flyText, hitFx, missFx, shards, updateFx } from './render/fx.js';
import { drawDrill, drawCursor } from './render/drills.js';
import { breakCeiling, ceilingNews, climbLayout, createClimb, drawCeilingBreak, drawCeilingPlate, drawClimb, drawDuelClimb, drawPassPlate, resetClimb, updateClimb } from './render/climb.js';
import { drawTitleRace } from './render/title.js';
import { COLOR } from './render/theme.js';
import { byId, emWidth, put, putFit, replay, show } from './ui/dom.js';
import { createTagEntry } from './ui/tag.js';
import { createStaff } from './ui/staff.js';

const STEP = 1 / 120; // fixed logic step, seconds
const TOUCH_SLOP = 0.012; // extra hit radius for fingers, arena units
const IDLE = { title: 15, titleAfterDemo: 10, result: 40, warn: 10 };
const STILL = { after: 6, react: 8, count: 10 }; // seconds without input inside a drill (SNAP has long waits), then the count until the title
const GUARD = { title: 0.4, attract: 0.3, reveal: 0.5, save: 0.5, saved: 0.6 }; // seconds a new screen ignores presses
const REVEAL = [0, 0.8, 2, 2.4, 2.9]; // when each part of the result appears, seconds
const FINAL_CLIMB = 1.1; // seconds both gliders take to their final heights on the result screen
const COUNT_FROM = 2.1; // the 3-2-1 of the intro card fills its last seconds
const FINAL = 3; // the last seconds of a timed drill
const QUIT_HOLD = 0.9; // seconds the quit button must be held
const RESULT_EVERY = 1000; // the same while the result is on the screen, so the board knows somebody is still there

const params = new URLSearchParams(location.search);
const opts = {
  seed: params.get('seed'),
  vs: params.get('seed') ? parseVs(params.get('vs')) : null, // a challenge needs the same drills, so it needs a seed
  attract: params.get('attract') !== '0',
  booth: params.get('booth') === '1',
  motion: params.get('motion') === '1',
  // Test aids. With ?bot=1 a scripted player plays the drills, the clock can run faster, and only with ?line=1 do its runs count for the line.
  bot: params.get('bot') === '1',
  line: params.get('line') === '1',
  skill: clamp(Number(params.get('skill') ?? 0.6) || 0),
  speed: params.get('bot') === '1' ? clamp(Number(params.get('speed')) || 1, 1, 20) : 1,
};

// ---------- storage (may be blocked or full; the game still runs) ----------

const store = (() => {
  let disk = null;
  try {
    disk = window.localStorage;
    disk.getItem('skill-ceiling.probe');
  } catch {
    disk = null;
  }
  const kept = new Map(); // what the browser refused to store: it counts until this window closes
  return {
    getItem: (k) => (kept.has(k) ? kept.get(k) : disk ? disk.getItem(k) : null),
    setItem(k, v) {
      try {
        disk.setItem(k, v);
        kept.delete(k);
      } catch {
        kept.set(k, String(v));
      }
    },
  };
})();

let entries = loadEntries(store);
let settings = loadSettings(store);
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('skill-ceiling') : null;
const tell = (type) => { if (channel) channel.postMessage({ type }); };

const randomSeed = () => (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
/** The drills of a new line: HOUSE BOT, who waits there first, must be a fair opponent on them. */
const newSeed = () => fairSeed(randomSeed, game.arena);
const locked = () => opts.booth || settings.boothLock;

// ---------- canvas and world ----------

const canvas = byId('stage');
const ctx = canvas.getContext('2d');
const audio = createAudio();
const sky = createSky(9);
const fx = createFx();
const climb = createClimb();

const calmQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const isCalm = () => !opts.motion && calmQuery.matches;

const game = {
  mode: 'title', // title, run, attract (the idle demo) or result
  modeAt: 0, // game.time when the mode began
  time: 0,
  run: null,
  race: null, // { kind, seed, daily, arena, rival, defenses, line } of the run being played; line: how the line stood at the start
  rec: null, // the climb as it is recorded for the next player
  demo: false,
  bot: null,
  arena: { w: 1.6, h: 1 },
  view: { ox: 0, oy: 0, s: 1 },
  hudHeight: 0,
  layout: null, // where the race and the drill go
  width: 0,
  height: 0,
  altitude: 0, // what the sky shows
  drop: 0, // how far the sky is still above the climber after a new start
  peak: 0, // highest point of this run: each ceiling breaks once
  broken: [], // names of the ceilings broken in this run
  call: null, // the last shout for the board
  counted: 0, // the last number of the 3-2-1
  finalOn: false, // the last-seconds sound of this drill has started
  still: false, // the STILL THERE? card is up and the run waits
  stillLeft: 0,
  quitHold: -1, // seconds the quit button has been held, or -1
  pointer: { x: 0.8, y: 0.5, source: 'mouse' },
  lastPx: { x: -99, y: -99 },
  touches: 0,
  keys: new Set(),
  keyHold: 0,
  lastInput: 0,
  afterDemo: false,
  freshSeed: 0, // the drills of the next new line, so the title can already say what to beat
  hint: DEFAULT_TAG, // who plays a rematch
  rematch: false, // this run was started with REMATCH
  result: null,
  outcome: null, // the end of the run in short, for the board
  party: 0, // bursts of confetti still to come
  partyAt: 0,
  poster: null, // where the title draws its two gliders
  titleDay: '', // the date the title screen was last drawn for
  dayCheckAt: 0,
  frameAt: 0,
  acc: 0,
};

audio.setEnabled(settings.sound);

const running = () => !!game.run && (game.mode === 'run' || game.mode === 'attract');

function updateView() {
  const { stage } = game.layout;
  const s = Math.min(stage.w / game.arena.w, stage.h / game.arena.h);
  game.view = { s, ox: stage.x + (stage.w - game.arena.w * s) / 2, oy: stage.y + (stage.h - game.arena.h * s) / 2 };
  const alt = byId('hud-alt').getBoundingClientRect();
  fx.flyTo = { x: alt.x + alt.width / 2, y: alt.y + alt.height / 2 };
}

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  game.width = window.innerWidth;
  game.height = window.innerHeight;
  canvas.width = Math.round(game.width * dpr);
  canvas.height = Math.round(game.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  game.hudHeight = byId('hud').offsetHeight;
  game.layout = climbLayout(game.width, game.height, game.hudHeight);
  const { stage } = game.layout;
  if (!game.run) game.arena = makeArena(stage.w, stage.h);
  // The cards sit in the middle of the play area, not of the window.
  document.documentElement.style.setProperty('--stage-x', `${Math.round(stage.x + stage.w / 2)}px`);
  document.documentElement.style.setProperty('--stage-y', `${Math.round(stage.y + stage.h / 2)}px`);
  updateView();
}

const toArena = (clientX, clientY) => ({ x: (clientX - game.view.ox) / game.view.s, y: (clientY - game.view.oy) / game.view.s });

// ---------- sound helpers ----------

const quiet = () => game.mode === 'attract' && !settings.attractSound;
const sfx = (name, o) => { if (!quiet()) audio.play(name, o); };

function streakOf(drill) {
  if (!drill) return 0;
  if (drill.id === 'react') {
    let n = 0;
    while (n < drill.results.length && drill.results[drill.results.length - 1 - n].outcome === 'hit') n += 1;
    return n;
  }
  return drill.id === 'aware' ? drill.correct : drill.streak || 0;
}

/** Seconds left in a drill with a fixed length, or Infinity. */
const timeLeft = (drill) => (drill && drill.cfg.duration ? drill.cfg.duration - drill.t : Infinity);

/** How many layers of the music play: streaks, a close race and the last seconds add some. */
function intensity() {
  const drill = game.run && game.run.drill;
  if (!drill || game.still) return 0.1;
  const full = { react: 5, aware: 8 }[drill.id] || 10;
  const skill = drill.id === 'track' ? (drill.on ? 0.55 : 0.05) : 0.5 * clamp(streakOf(drill) / full);
  const close = 0.15 * (1 - clamp(Math.abs(climb.gap) / 600));
  return clamp(0.2 + skill + close + (climb.lead > 0 ? 0.1 : 0) + (timeLeft(drill) <= FINAL ? 0.15 : 0));
}

// ---------- the next race: who to beat, and on which drills ----------

/** Everything about the run that would start now. Reads the line fresh: another window may have moved it. */
function nextRace(demo = false) {
  const { arena } = game;
  const now = Date.now();
  if (demo) {
    const seed = randomSeed();
    return { kind: 'demo', seed, daily: null, rival: houseRival(seed, arena), defenses: 0 };
  }
  const { seed, daily } = chooseSeed({
    demo, urlSeed: opts.seed, bot: opts.bot && !opts.line, daily: settings.daily,
    day: dayKey(now), // fixed for the whole run, even across midnight
    random: game.freshSeed,
  });
  if (opts.seed) return { kind: opts.vs ? 'link' : 'seed', seed, daily, rival: opts.vs ? rivalFromScores({ ...opts.vs, seed, arena }) : houseRival(seed, arena), defenses: 0 };
  if (daily) return { kind: 'daily', seed, daily, rival: dailyRival(entries, daily, { seed, arena }) || houseRival(seed, arena), defenses: 0 };
  if (opts.bot && !opts.line) return { kind: 'free', seed, daily, rival: houseRival(seed, arena), defenses: 0 };
  const line = loadLine(store, now);
  return { kind: 'line', daily, ...opponentFor(line, { freshSeed: seed, arena }), defenses: line.defenses, line: { day: line.day, seed: line.seed } };
}

/** The champion's own play area when it fits this window well, so the drills are the same to the last dot. */
function arenaFor(rival) {
  const { stage } = game.layout;
  const own = game.arena;
  const scale = (a) => Math.min(stage.w / a.w, stage.h / a.h);
  return scale(rival.arena) > scale(own) * 0.8 ? { ...rival.arena } : own;
}

// ---------- news for the board window ----------

let onAir = false;
let sentAt = 0;
const raceNews = createTicker();
let shouts = 0;

/** Sends what the board needs. The board shows the race while messages keep coming. */
function broadcast(phase, outcome = null) {
  if (!channel || (phase === 'end' && !onAir)) return;
  onAir = phase !== 'end';
  if (!onAir) channel.postMessage(liveMessage({ phase }));
  else channel.postMessage(liveMessage({ phase, run: game.run, rival: game.race.rival, streak: streakOf(game.run.drill), call: game.call, outcome }));
}

function shout(text, tone) {
  shouts += 1;
  game.call = { id: shouts, text, tone };
}

// ---------- screens ----------

function bodyClass() {
  const c = [`mode-${game.mode}`];
  if (game.pointer.source === 'key') c.push('input-key');
  if (locked()) c.push('booth-lock');
  if (isCalm()) c.push('calm');
  document.body.className = c.join(' ');
}

function setMode(mode) {
  game.mode = mode;
  game.modeAt = game.time;
  bodyClass();
  show('screen-title', mode === 'title');
  show('screen-result', mode === 'result');
  byId('hud').classList.toggle('away', mode !== 'run' && mode !== 'attract');
  show('demo-banner', mode === 'attract');
  show('still', false);
  game.still = false;
  releaseQuit();
  if (mode !== 'run' && mode !== 'attract') {
    show('card-intro', false);
    show('card-outro', false);
  }
  if (document.activeElement && document.activeElement !== document.body && !staff.isOpen) document.activeElement.blur();
}

const sinceMode = () => game.time - game.modeAt;
const today = () => entriesForDay(entries, Date.now());
const todayDaily = () => dailyForDay(entries, dayKey(Date.now()));

function renderTitle() {
  const day = dayKey(Date.now());
  const { daily } = settings;
  game.titleDay = day;

  // Who holds the line, as large as the space allows.
  const race = nextRace();
  const words = titleWords({ ...race, day });
  put('hold-label', words.label);
  putFit('hold-name', words.name);
  const beat = byId('hold-beat');
  beat.style.setProperty('--em-all', emWidth(`BEAT ${words.name}`).toFixed(2));
  beat.classList.toggle('house', race.rival.house);
  put('hold-meters', words.meters);
  put('hold-plain', words.plain);
  put('hold-note', words.note);
  show('hold-pips', words.defenses !== null);
  byId('hold-pips').innerHTML = pipsHTML(words.defenses || 0);
  put('demo-banner', `DEMO · press anything to race ${words.name}`);

  const list = daily ? todayDaily() : today();
  byId('title-board-title').textContent = daily ? "TODAY'S DAILY TOP 5" : "TODAY'S TOP 5";
  byId('title-board').innerHTML = boardRowsHTML(list, { limit: 5 });
  put('title-board-empty', daily ? 'No daily scores yet today. Set the first one.' : 'No scores yet today. Set the first one.');
  show('title-board-empty', list.length === 0);
  byId('title-rules').innerHTML = rulesHTML(titleRules(race.kind, race.rival.tag));
  show('title-rules', list.length === 0);
  const legends = loadLine(store, Date.now()).history.filter((h) => h.reason === 'undefeated').slice(-3).reverse();
  byId('title-legends').innerHTML = `<b>RETIRED UNDEFEATED</b>${legends.map((h) => `<span><strong>${esc(h.tag)}</strong> ${formatMeters(h.score)}</span>`).join('')}`;
  show('title-legends', legends.length > 0);

  const toggle = byId('btn-daily');
  toggle.setAttribute('aria-checked', String(daily));
  toggle.classList.toggle('on', daily);
  byId('daily-date').textContent = daily ? `${day} · same drills for everyone` : 'Same drills for everyone today';
  const booth = byId('booth-name');
  booth.textContent = settings.booth;
  booth.classList.toggle('hidden', !settings.booth);
  byId('btn-sound').textContent = `Sound: ${settings.sound ? 'on' : 'off'}`;

  // The two gliders above the panel, on wide windows.
  const side = byId('title-side').getBoundingClientRect();
  game.poster = game.width > game.height * 1.15
    ? { at: { x: side.x + side.width / 2, top: game.height * 0.09, bottom: side.y, size: game.height * 0.034 }, name: words.name, house: race.rival.house }
    : null;
}

function showTitle(afterDemo = false) {
  broadcast('end');
  audio.musicStop();
  audio.titleMusic(true);
  game.run = null;
  game.bot = null;
  game.demo = false;
  game.result = null;
  game.outcome = null;
  game.race = null;
  game.party = 0;
  game.afterDemo = afterDemo;
  game.keys.clear();
  clearFx(fx);
  entries = loadEntries(store);
  setMode('title');
  resize();
  renderTitle();
  game.lastInput = game.time;
}

function showIntro() {
  const { index } = game.run;
  const def = currentDrill(game.run);
  const { rival } = game.race;
  put('intro-step', `DRILL ${index + 1} OF ${DRILLS.length}`);
  put('intro-name', def.name);
  put('intro-skill', `Tests your ${def.skill.toLowerCase()}`);
  put('intro-hint', def.hint);
  put('intro-control', def.control);
  byId('intro-rival').innerHTML = `<b>${esc(rival.tag)}</b> scored <b>${rival.skills[index]}</b> here`;
  put('intro-count', '');
  byId('intro-icon').innerHTML = DRILL_ICONS[def.id];
  show('card-outro', false);
  show('card-intro', false);
  void byId('card-intro').offsetWidth; // restart the entry animation
  show('card-intro', true);
  put('hud-step', `${index + 1} / ${DRILLS.length}`);
  put('hud-name', def.name);
  game.counted = 0;
  sfx('whoosh');
}

/** The scorecard after a drill: both scores and who takes the skill. */
function showOutro(score) {
  const { run, race } = game;
  const theirs = race.rival.skills[run.index];
  const v = drillVerdict(run.index, score, theirs, race.rival.tag);
  const card = byId('card-outro');
  card.dataset.side = v.side;
  putFit('outro-verdict', v.text);
  put('outro-score', String(score));
  put('outro-rival', String(theirs));
  put('outro-tag', race.rival.tag);
  put('outro-climb', `+${formatMeters(score * METERS_PER_POINT)}`);
  put('outro-gap', gapLine(METERS_PER_POINT * run.scores.reduce((sum, mine, i) => sum + mine - race.rival.skills[i], 0), race.rival.tag));
  put('outro-summary', run.summaries[run.summaries.length - 1] || '');
  byId('outro-tally').innerHTML = tallyHTML(compareRun(run.scores, race.rival).taken.slice(0, run.scores.length));
  show('card-outro', false);
  void card.offsetWidth;
  show('card-outro', true);
}

function startRun({ demo = false, rematch = false } = {}) {
  audio.unlock();
  audio.titleMusic(false);
  setMode(demo ? 'attract' : 'run');
  game.run = null;
  resize();
  const race = nextRace(demo);
  game.race = race;
  game.arena = arenaFor(race.rival);
  updateView();
  game.run = createRun(race.seed, game.arena);
  game.rec = createRecorder();
  game.demo = demo;
  game.rematch = rematch;
  if (!demo) game.freshSeed = newSeed();
  const botSkill = demo ? 0.6 : opts.skill;
  game.bot = demo || opts.bot ? createBot(mulberry32(race.seed ^ 0x51ed), botSkill) : null;
  game.drop = game.altitude; // the sky sinks back to the ground behind the first card
  resetClimb(climb);
  game.peak = 0;
  game.broken = [];
  game.call = null;
  game.finalOn = false;
  game.result = null;
  game.party = 0;
  game.pointer.x = game.arena.w / 2;
  game.pointer.y = game.arena.h / 2;
  game.keys.clear();
  clearFx(fx);
  game.lastInput = game.time;
  if (!demo) sfx('start');
  showIntro();
}

// ---------- the result: the duel first, then the climb, then the tag ----------

/**
 * Books the finished run in the line and stores it.
 * @param {string} tag
 * @param {number} now milliseconds
 * @param {{guest?: boolean, preview?: boolean}} [opt] guest: the run may win a race but never take the line;
 *   preview: only say what would happen
 */
function bookRun(tag, now, { guest = false, preview = false } = {}) {
  const mine = finishRecording(game.rec, game.run, { tag, ts: now });
  const settled = settleLine(loadLine(store, now), mine, preview ? 0 : newSeed(), now, { guest, started: game.race.line });
  if (settled.counted && !preview) saveLine(store, settled.line);
  return settled;
}

/** A champion who races their own climb cannot win against themselves, so that loss is not booked. */
const ownClimb = () => game.rematch && !game.race.rival.house && game.race.rival.tag === sanitizeTag(game.hint);

/**
 * Leaving in the last drill of a race for the line is a loss like any other:
 * the champion has earned that defense. Leaving earlier costs nothing.
 */
function leaveRun() {
  const { run, race } = game;
  if (game.mode === 'run' && race.kind === 'line' && !race.rival.house && run.index === DRILLS.length - 1 && run.phase !== 'intro' && !ownClimb()) {
    const now = Date.now();
    const none = { ...rivalFromScores({ tag: DEFAULT_TAG, skills: [0, 0, 0, 0, 0], seed: run.seed, arena: run.arena }), ts: now };
    const settled = settleLine(loadLine(store, now), none, newSeed(), now, { guest: true, started: race.line });
    if (settled.counted) {
      saveLine(store, settled.line);
      tell('scores');
    }
  }
  showTitle(false);
}

/** Tells the board how the run ended. It is repeated while the result is on the screen. */
function announce(tag = null) {
  const { scores, duel, settled } = game.result;
  game.outcome = liveOutcome({ scores, rival: game.race.rival, tag, line: lineStake(game.race, duel, settled) });
  broadcast('result', game.outcome);
}

function showResult() {
  audio.musicStop();
  const { race } = game;
  const now = Date.now();
  const scores = [...game.run.scores];
  const ceiling = ceilingOf(scores);
  const rank = rankFor(ceiling);
  const type = archetypeFor(scores);
  const duel = compareRun(scores, race.rival);
  // A loss is booked at once: it is a win for the champion, whoever the challenger was. A win waits for the tag,
  // but the words already say what it is worth: another window may have moved the line in the meantime.
  const settled = race.kind !== 'line' || (!duel.win && ownClimb()) ? null : bookRun(DEFAULT_TAG, now, { guest: !duel.win, preview: duel.win });
  const words = verdict(duel, race, settled);
  game.result = { at: game.time, stage: 0, skipped: false, readyAt: 0, scores, ceiling, type, duel, settled, words, shown: -1, entryId: null, saved: false, daily: race.daily };

  put('result-daily', race.daily ? `DAILY CHALLENGE · ${race.daily}` : '');
  show('result-daily', !!race.daily);
  byId('verdict').dataset.tone = words.tone;
  putFit('verdict-title', words.title);
  put('verdict-sub', words.sub);
  put('verdict-note', words.note);
  byId('skills-title').innerHTML = `SKILLS WON <b>YOU ${duel.playerSkills}</b> : <span>${duel.rivalSkills} ${esc(race.rival.tag)}</span>`;
  byId('skill-list').innerHTML = duelHTML(scores, race.rival.skills, duel.taken);
  byId('radar').innerHTML = radarSVG(scores, { rival: race.rival.skills });
  put('legend-rival', race.rival.tag);
  put('result-ceiling', formatMeters(0));
  put('duel-rival', formatMeters(0));
  put('duel-tag', race.rival.tag);
  put('result-rank', rank.name);
  put('result-next', rank.nextName ? `${formatMeters(rank.toNext)} below ${rank.nextName}` : 'Top of the chart');
  put('result-type', type.title);
  put('result-type-line', type.line);
  put('result-note', coachNote(scores));
  put('save-title', duel.win && lineStake(race, duel, settled) === 'race' ? 'ENTER YOUR TAG TO HOLD THE LINE' : 'ENTER YOUR TAG');
  put('save-hint', '');
  show('save-box', true);
  show('saved-box', false);
  byId('screen-result').classList.remove('saved');
  // Only a rematch keeps the name: the next player must not save under somebody else's.
  tag.set(game.rematch ? game.hint : opts.bot ? 'BOT' : DEFAULT_TAG);
  for (const el of document.querySelectorAll('#screen-result .rv')) el.classList.remove('on');
  byId('verdict').classList.add('big');
  byId('screen-result').scrollTop = 0;
  setMode('result');
  game.lastInput = game.time;
  if (words.tone === 'win' || words.tone === 'legend') game.party = isCalm() ? 0 : 7;
  game.partyAt = game.time;
  sfx({ win: 'win', legend: 'retire' }[words.tone] || 'lose');
  announce();
}

/** Shows the parts of the result one after the other. A press shows them all. */
function updateReveal() {
  const res = game.result;
  if (res.stage < REVEAL.length) {
    const t = game.time - res.at;
    const stage = res.skipped ? REVEAL.length : REVEAL.filter((s) => t >= s).length;
    if (stage !== res.stage) {
      res.stage = stage;
      for (const el of document.querySelectorAll('#screen-result .rv')) el.classList.toggle('on', Number(el.dataset.rv) <= stage);
      byId('verdict').classList.toggle('big', stage < 2);
      if (stage >= 2 && res.climbAt == null) res.climbAt = res.skipped || isCalm() ? -9 : game.time + 0.26; // when the panel has come in
      if (stage === REVEAL.length) res.readyAt = game.time;
    }
  }
  if (res.climbAt != null) renderDuel(res);
  if (!res.saved) {
    const left = Math.ceil(IDLE.result - (game.time - game.lastInput));
    put('save-hint', left <= IDLE.warn ? `Back to the title in ${Math.max(0, left)}` : game.pointer.source === 'touch' ? 'Tap the arrows, then SAVE' : 'Type letters or use the arrows, then Enter');
  }
}

/** Both climbers rise from the ground to their final heights, and the numbers with them. */
function renderDuel(res) {
  const k = res.skipped ? 1 : clamp((game.time - res.climbAt) / FINAL_CLIMB);
  const el = byId('duel-climb');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = el.clientWidth;
  const h = el.clientHeight;
  const key = `${k}|${w}|${h}|${dpr}`;
  if (key === res.drawn || !w || !h) return; // the picture stands still once both have arrived
  res.drawn = key;
  const { rival } = game.race;
  const theirs = ceilingOf(rival.skills);
  const at = Math.max(res.ceiling, theirs, 500) * (1 - (1 - k) ** 2.2);
  const shownAt = (final) => formatMeters(k >= 1 || at >= final ? final : Math.round(at / 10) * 10);
  put('result-ceiling', shownAt(res.ceiling));
  put('duel-rival', shownAt(theirs));
  if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
    el.width = Math.round(w * dpr);
    el.height = Math.round(h * dpr);
  }
  const g = el.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawDuelClimb(g, w, h, { mine: res.ceiling, theirs, at, house: rival.house, time: game.time, reduced: isCalm() });
}

/** The first press on the result only shows the rest of it. Returns true when it did. */
function skipReveal() {
  const res = game.result;
  if (!res || res.stage >= REVEAL.length) return false;
  if (game.time - res.at > GUARD.reveal) res.skipped = true;
  return true;
}

const canSave = () => {
  const res = game.result;
  return !!res && !res.saved && res.stage >= REVEAL.length && game.time - res.readyAt > GUARD.save;
};
const canGoOn = () => !!game.result && game.result.saved && sinceMode() > GUARD.saved;

/** Scripted test runs are not people: only with ?line=1, for filming and tests, do they enter the board. */
const testRun = () => opts.bot && !opts.line;

function storeEntry(more) {
  const res = game.result;
  const now = Date.now();
  const entry = { id: makeId(now, Math.random()), tag: DEFAULT_TAG, skills: res.scores, archetype: res.type.title, ts: now, ...(res.daily ? { daily: res.daily } : {}), ...more };
  if (!testRun()) {
    entries = addEntry(loadEntries(store), entry, MAX_ENTRIES, now); // re-read first, another tab may have saved
    saveEntries(store, entries, now);
  }
  res.saved = true;
  res.entryId = entry.id;
  return entry;
}

function saveScore() {
  const res = game.result;
  const { race } = game;
  const now = Date.now();
  const name = testRun() ? 'BOT' : sanitizeTag(tag.value);
  const { trace } = finishRecording(game.rec, game.run, { tag: name, ts: now });
  const entry = storeEntry({ tag: name, ...(res.daily ? { trace } : {}) });
  if (race.kind === 'line' && res.duel.win) res.settled = bookRun(name, now);
  tell('scores');
  announce(name);

  const { settled, duel } = res;
  const { tag: rivalTag } = race.rival;
  put('saved-line', testRun() ? 'A scripted test run. It is on no board.' : savedWords({ ...race, name, win: duel.win, settled }));
  const list = res.daily ? dailyForDay(entries, res.daily) : today();
  const where = !res.daily ? 'today' : res.daily === dayKey(now) ? "in today's daily" : `in the ${res.daily} daily`;
  put('saved-title', res.daily ? `DAILY · ${res.daily}` : "TODAY'S BOARD");
  put('saved-place', placeText(rankOf(list, entry.id), list.length, where));
  byId('result-board').innerHTML = boardRowsHTML(list, { limit: 3, highlightId: entry.id });
  put('claim-code', claimCode(entry.id));
  showCard({ tag: name, skills: res.scores, seed: race.seed, rivalTag, margin: duel.margin, day: res.daily || dayKey(now), booth: settings.booth });

  // The loser of a race on the line gets the rematch; otherwise the same player goes again.
  game.hint = race.kind === 'line' && duel.win && !race.rival.house ? rivalTag : name;
  const next = nextRace();
  put('next-sub', `Beat ${next.rival.tag}, ${formatMeters(ceilingOf(next.rival.skills))}`);
  put('rematch-sub', `${game.hint} goes again`);
  show('save-box', false);
  show('saved-box', true);
  byId('screen-result').classList.add('saved');
  byId('screen-result').scrollTop = 0;
  game.modeAt = game.time; // restart the press guard
  game.lastInput = game.time;
  sfx('score', { score: 100 });
  audio.titleMusic(true);
}

/** The take-home card. Everything on it is in its own link; nothing is sent anywhere. */
function showCard(card) {
  const code = encodeCard(card);
  byId('card-open').href = `card.html#${code}`;
  const address = `${cardPageFor(location.href, settings.cardBase)}#${code}`;
  const box = byId('card-qr');
  box.dataset.link = address;
  try {
    box.innerHTML = qrSVG(address, { dark: COLOR.ink, light: '#ffffff' });
  } catch {
    box.innerHTML = ''; // the address is too long for the code; the link next to it still works
  }
}

/** The player leaves without a tag: the run is counted, but it is on no board and never holds the line. */
function walkOff() {
  const res = game.result;
  if (res && !res.saved) {
    storeEntry({ guest: true });
    if (game.race.kind === 'line' && res.duel.win) bookRun(DEFAULT_TAG, Date.now(), { guest: true });
    tell('scores');
  }
  showTitle(false);
}

const tag = createTagEntry(byId('tag-entry'), () => sfx('ui'));

// ---------- run events -> sound, effects, cards ----------

/**
 * @param {Array<Object>} events from stepRun or inputRun
 * @param {number} [gain] meters this input earned or cost
 */
function onEvents(events, gain = 0) {
  const drill = game.run && game.run.drill;
  const { arena } = game;
  for (const e of events) {
    switch (e.type) {
      case 'intro':
        showIntro();
        break;
      case 'drillStart':
        show('card-intro', false);
        clearFx(fx);
        updateView();
        if (game.bot) game.bot.reset();
        game.finalOn = false;
        if (!quiet()) audio.musicStart(game.run.index);
        game.lastInput = game.time;
        break;
      case 'drillEnd':
        audio.musicStop();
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
      case 'hit':
        onHit(e, drill, gain);
        break;
      case 'miss':
        sfx('miss');
        missFx(fx, drill.id, e.x == null ? null : e);
        if (gain < -1) {
          // In SYNC the number starts outside the dial: beside it, or below it where the screen is narrow.
          const dial = drill.id === 'timing';
          const side = Math.cos(drill.theta || 0) < 0 ? -0.56 : 0.56;
          const dx = dial && arena.w > arena.h ? side : 0;
          const dy = dial && arena.w <= arena.h ? 0.5 : 0;
          flyText(fx, e.x ?? arena.w / 2 + dx, e.y ?? arena.h / 2 + dy, `-${Math.round(-gain)} m`, COLOR.coral);
        }
        if (drill.id === 'react') {
          const { outcome } = drill.results[drill.results.length - 1];
          if (outcome !== 'slow') shout(outcome === 'fake' ? 'FELL FOR THE FAKE' : 'FALSE START', 'bad');
        }
        break;
      case 'expire':
        sfx('expire');
        break;
      case 'lock':
      case 'unlock':
        sfx(e.type);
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

function onHit(e, drill, gain) {
  const { arena } = game;
  const at = { x: e.x ?? arena.w / 2, y: e.y ?? arena.h / 2 };
  if (drill.id === 'timing') { // the needle, not the middle of the dial
    at.x += Math.cos(drill.theta) * 0.3;
    at.y += Math.sin(drill.theta) * 0.3;
  }
  sfx('hit', { streak: e.streak || 1, perfect: !!e.perfect, pan: (at.x / arena.w) * 2 - 1, drill: game.run.index });
  hitFx(fx, drill.id, { ...at, streak: e.streak, perfect: e.perfect, meters: gain, arena });
  if (e.streak >= 5 && e.streak % 5 === 0 && (drill.id === 'flick' || drill.id === 'timing')) shout(`${e.streak} IN A ROW`, 'gold');
  else if (e.perfect) shout('DEAD CENTER', 'good');
}

/** Sends one input into the drill and shows what it earned. */
function act(e) {
  const before = liveCeiling(game.run);
  const events = inputRun(game.run, e);
  if (events.length) onEvents(events, liveCeiling(game.run) - before);
}

function sendInput(e) {
  if (!game.run || game.mode !== 'run' || game.bot || game.still) return;
  act(e);
}

// ---------- STILL THERE? and quitting ----------

function askStill() {
  game.still = true;
  game.stillLeft = STILL.count;
  game.keys.clear();
  audio.musicStop();
  show('still', true);
}

function wakeUp() {
  game.still = false;
  game.lastInput = game.time;
  game.finalOn = false;
  show('still', false);
  if (game.run.phase === 'drill') audio.musicStart(game.run.index);
}

function releaseQuit() {
  game.quitHold = -1;
  byId('btn-quit').classList.remove('holding');
}

{
  const btn = byId('btn-quit');
  btn.addEventListener('pointerdown', (e) => {
    if (game.mode !== 'run') return;
    e.preventDefault();
    game.quitHold = 0;
    btn.classList.add('holding');
  });
  for (const t of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(t, releaseQuit);
}

// ---------- pointer and keyboard ----------

function noteInput() {
  game.lastInput = game.time;
  audio.unlock();
}

function setSource(source) {
  if (game.pointer.source === source) return;
  game.pointer.source = source;
  bodyClass();
}

const leadFor = (e) => clamp((e.timeStamp - game.frameAt) / 1000 + game.acc, 0, 0.05);

window.addEventListener('pointerdown', (e) => {
  noteInput();
  if (e.pointerType === 'touch') game.touches += 1;
  if (game.mode === 'attract') {
    e.preventDefault();
    if (sinceMode() > GUARD.attract) startRun();
    return;
  }
  if (game.mode === 'result') {
    if (skipReveal()) e.preventDefault();
    return;
  }
  if (game.still) {
    e.preventDefault();
    wakeUp();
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
  // A mouse that only trembles, or a page that moves under it, is not a person.
  const moved = Math.hypot(e.clientX - game.lastPx.x, e.clientY - game.lastPx.y) >= 2;
  if (moved) {
    game.lastPx = { x: e.clientX, y: e.clientY };
    if (game.mode === 'run' || game.mode === 'result') game.lastInput = game.time;
  }
  if (game.mode !== 'run') return;
  if (game.still) {
    if (moved) wakeUp();
    return;
  }
  const touch = e.pointerType === 'touch';
  setSource(touch ? 'touch' : 'mouse');
  const p = toArena(e.clientX, e.clientY);
  game.pointer.x = p.x;
  game.pointer.y = p.y;
  sendInput({ type: 'move', x: p.x, y: p.y, slop: touch ? TOUCH_SLOP : 0 });
});

for (const type of ['pointerup', 'pointercancel']) {
  window.addEventListener(type, (e) => {
    audio.unlock(); // on a touch screen the browser allows sound only when the finger is lifted
    if (e.pointerType !== 'touch') return;
    game.touches = Math.max(0, game.touches - 1);
    if (game.mode === 'run') sendInput({ type: 'up' });
  });
}

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

const MOVE_KEYS = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  a: [-1, 0], d: [1, 0], w: [0, -1], s: [0, 1],
};
const isAction = (k) => k === ' ' || k === 'Enter' || k === 'Spacebar';

/** Stores changed settings, tells the other windows and redraws what depends on them. */
function changeSettings(part) {
  settings = { ...settings, ...part };
  saveSettings(store, settings);
  audio.setEnabled(settings.sound);
  tell('settings');
  bodyClass();
  if (game.mode === 'title') renderTitle();
}

function toggleSound() {
  changeSettings({ sound: !settings.sound });
  if (settings.sound) audio.play('ui');
}

function toggleDaily() {
  changeSettings({ daily: !settings.daily });
  sfx('ui');
}

function toggleFullScreen() {
  const doc = document;
  if (doc.fullscreenElement) doc.exitFullscreen?.();
  else doc.documentElement.requestFullscreen?.().catch(() => {});
}

window.addEventListener('keydown', (e) => {
  if (staff.isOpen) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  noteInput();
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  // A button that has keyboard focus (reached with Tab) gets the press itself.
  const onButton = isAction(e.key) && e.target instanceof Element && !!e.target.closest('.screen button, .screen a');

  if (game.mode === 'attract') {
    if (/^(F\d+|Shift|Control|Alt|AltGraph|Meta|CapsLock|NumLock)$/.test(key)) return; // staff may switch to full screen
    e.preventDefault();
    if (key === 'Escape') showTitle(false);
    else if (!e.repeat && sinceMode() > GUARD.attract) startRun();
    return;
  }

  if (game.mode === 'result') {
    if (skipReveal()) {
      e.preventDefault();
    } else if (!game.result.saved) {
      if (onButton) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        if (canSave() && !e.repeat) saveScore();
      } else if (key === 'Escape') {
        if (canSave()) walkOff();
      } else if (tag.key(e)) {
        e.preventDefault();
      }
    } else if (key === 'Escape') {
      showTitle(false);
    } else if (!onButton && (isAction(e.key) || key === 'r')) {
      e.preventDefault();
      if (canGoOn() && !e.repeat) startRun({ rematch: key === 'r' });
    }
    return;
  }

  if (!locked()) {
    if (key === 'm') return toggleSound();
    if (key === 'f') return toggleFullScreen();
  }

  if (game.mode === 'title') {
    if (onButton) return;
    if (key === 'd') {
      if (!e.repeat && !locked()) toggleDaily();
      return;
    }
    if (isAction(e.key)) {
      e.preventDefault();
      if (sinceMode() > GUARD.title && !e.repeat) startRun();
    } else if (e.shiftKey && key === 'o' && !locked()) { // on a locked station only the two-second hold opens it
      staff.open();
    }
    return;
  }

  if (game.mode === 'run') {
    if (key === 'Escape') {
      leaveRun();
    } else if (game.still) {
      e.preventDefault();
      wakeUp();
    } else if (MOVE_KEYS[key]) {
      e.preventDefault();
      game.keys.add(key);
      setSource('key');
    } else if (isAction(e.key)) {
      e.preventDefault();
      if (!e.repeat) sendInput({ type: 'down', x: game.pointer.x, y: game.pointer.y, slop: 0, lead: leadFor(e) });
    }
  }
});

window.addEventListener('keyup', (e) => {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  game.keys.delete(key);
});

window.addEventListener('blur', () => {
  game.keys.clear();
  game.touches = 0;
  releaseQuit();
});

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

const onClick = (id, fn) => byId(id).addEventListener('click', () => { noteInput(); fn(); });
onClick('btn-start', () => { if (game.mode === 'title' && sinceMode() > GUARD.title) startRun(); });
onClick('btn-save', () => { if (canSave()) saveScore(); });
onClick('btn-skip', () => { if (canSave()) walkOff(); });
onClick('btn-next', () => { if (canGoOn()) startRun(); });
onClick('btn-rematch', () => { if (canGoOn()) startRun({ rematch: true }); });
onClick('btn-daily', () => { if (game.mode === 'title') toggleDaily(); });
onClick('btn-sound', toggleSound);
onClick('btn-full', toggleFullScreen);
// After a mouse or touch click (detail > 0) a title button lets go of the focus,
// so the next Space or Enter starts the run as before. A click made with the
// keyboard (detail 0) keeps the focus for the next press.
byId('screen-title').addEventListener('click', (e) => {
  const button = e.target instanceof Element ? e.target.closest('button') : null;
  if (button && e.detail > 0) button.blur();
});

const staff = createStaff({
  settings: () => settings,
  change: changeSettings,
  entries: () => entries,
  replaceEntries(next) {
    entries = next;
    saveEntries(store, entries, Date.now());
    tell('scores');
    if (game.mode === 'title') renderTitle();
  },
  resetLine(what) {
    const now = Date.now();
    const line = loadLine(store, now);
    const history = { new: line.history, today: line.history.filter((h) => dayKey(h.ts) !== dayKey(now)), all: [] }[what];
    saveLine(store, { ...line, seed: null, champion: null, defenses: 0, runs: 0, history });
    game.freshSeed = newSeed();
    tell('scores');
    if (game.mode === 'title') renderTitle();
  },
  fullScreen: toggleFullScreen,
  closed() {
    game.lastInput = game.time;
    game.modeAt = game.time;
  },
});

// Another tab (for example the board window, or a second station) changed the scores.
const refreshFromStorage = () => {
  entries = loadEntries(store);
  settings = loadSettings(store);
  bodyClass();
  if (game.mode === 'title') renderTitle();
};
window.addEventListener('storage', refreshFromStorage);
// The live messages of a second game window are for the board only.
if (channel) channel.addEventListener('message', (e) => { if (!e.data || e.data.type !== 'live') refreshFromStorage(); });

// ---------- frame loop ----------

/** The race moves on: heights, ceilings that break, and who is in front. */
function stepClimb(dt) {
  const { run, race } = game;
  const event = updateClimb(climb, { altitude: liveCeiling(run), rivalAltitude: rivalAltitude(race.rival, run), dt, reduced: isCalm() });
  const crossed = ranksCrossed(game.peak, climb.altitude);
  if (crossed.length) {
    for (const rank of crossed) {
      breakCeiling(climb, rank);
      game.broken.push(rank.name);
    }
    sfx('ceiling', { tier: crossed[crossed.length - 1].index });
  }
  game.peak = Math.max(game.peak, climb.altitude);
  if (event) sfx(event); // the tower lights up and a plate says who passed whom
}

function stepRunning(dt) {
  moveKeyCursor(dt);
  if (game.bot && game.run.phase === 'drill') {
    for (const e of game.bot.act(game.run.drill, dt)) act(e);
    game.pointer.x = game.bot.pointer.x;
    game.pointer.y = game.bot.pointer.y;
  }
  onEvents(stepRun(game.run, dt));
  if (!running()) return; // that was the last step of the run
  recordStep(game.rec, game.run);
  stepClimb(dt);

  const { run } = game;
  if (run.phase === 'intro') {
    const left = RUN_CFG.intro - run.phaseT;
    const n = left > COUNT_FROM ? 0 : Math.ceil(left / (COUNT_FROM / 3));
    if (n && n !== game.counted) {
      game.counted = n;
      put('intro-count', String(n));
      replay('intro-count', 'pop');
      sfx('count', { n });
    }
  }
  if (run.phase !== 'drill') return;
  const left = timeLeft(run.drill);
  if (left <= FINAL && !game.finalOn) {
    game.finalOn = true;
    sfx('final', { seconds: left });
  }
  if (game.mode !== 'run' || game.bot) return;
  if (game.touches > 0) game.lastInput = game.time; // a finger that rests on the screen is there
  // While the planes light up and fly there is nothing to press, so that time does not count.
  if (run.drill.id === 'aware' && run.drill.phase !== 'pick') game.lastInput += dt;
  if (game.time - game.lastInput > (STILL[run.drill.id] ?? STILL.after)) askStill();
}

function update(dt) {
  game.time += dt;
  if (running()) {
    if (game.quitHold >= 0) {
      game.quitHold += dt;
      game.lastInput = game.time;
      if (game.quitHold >= QUIT_HOLD) leaveRun();
    }
    if (game.still) {
      game.stillLeft -= dt;
      put('still-count', String(Math.max(0, Math.ceil(game.stillLeft))));
      if (game.stillLeft <= 0) leaveRun();
    } else if (running()) {
      stepRunning(dt);
    }
  } else if (game.mode === 'result' && game.party > 0 && game.time >= game.partyAt) {
    game.party -= 1;
    game.partyAt = game.time + 0.2;
    const x = (0.12 + 0.76 * Math.random()) * (game.width / game.height);
    shards(fx, x, 0.1 + 0.3 * Math.random(), [COLOR.amber, COLOR.amberLight, COLOR.mint, COLOR.paper], 22, 1.5);
  }
  updateFx(fx, dt);

  // The sky follows the climber. After a new start it first sinks back to the ground.
  if (game.mode === 'title') game.altitude *= Math.exp(-1.8 * dt);
  else {
    game.drop *= Math.exp(-2.6 * dt);
    game.altitude = climb.altitude + game.drop;
  }

  // Past midnight the title shows the new day's lists and date.
  if (game.mode === 'title' && game.time - game.dayCheckAt >= 1) {
    game.dayCheckAt = game.time;
    if (dayKey(Date.now()) !== game.titleDay) renderTitle();
  }

  // Idle handling keeps the station ready for the next player.
  const idle = game.time - game.lastInput;
  if (game.mode === 'title' && opts.attract && !staff.isOpen && idle > (game.afterDemo ? IDLE.titleAfterDemo : IDLE.title)) {
    startRun({ demo: true });
  } else if (game.mode === 'result' && idle > IDLE.result) {
    walkOff();
  }
}

function renderRun() {
  const { run, race, view, width: w, height: h } = game;
  const calm = isCalm();
  const { rect, compact } = game.layout;
  // The scope and the dial would hide the big name of a broken ceiling.
  const covered = run.phase === 'drill' && (run.drill.id === 'aware' || run.drill.id === 'timing');
  drawCeilingBreak(ctx, w, h, climb, game.time, calm, !covered);
  drawClimb(ctx, w, h, climb, { rect, rivalTag: race.rival.tag, house: race.rival.house, compact, time: game.time });
  const newsY = w < h ? rect.y + rect.h + h * 0.034 : h * 0.084; // between the bar at the top and the counter of the drill
  // In SNAP the mast of the lamp runs through that place, so the plate goes on top of it.
  const plateOnTop = covered || (run.phase === 'drill' && run.drill.id === 'react');
  if (!plateOnTop) drawPassPlate(ctx, w, h, climb, race.rival.tag, newsY, calm);
  if (run.phase === 'drill') {
    drawDrill(ctx, run.drill, view, game.time, fx, { reduced: calm, hang: w < h ? rect.y + rect.h : undefined, quiet: ceilingNews(climb) });
    drawFx(ctx, fx, view);
    if (game.bot || game.pointer.source === 'key') drawCursor(ctx, view, game.pointer.x, game.pointer.y, game.bot ? COLOR.amber : COLOR.paper);
    if (covered) drawCeilingPlate(ctx, w, h, climb, newsY, calm);
    if (plateOnTop) drawPassPlate(ctx, w, h, climb, race.rival.tag, newsY, calm);
  }
  byId('hud-bar-fill').style.transform = `scaleX(${Math.round(drillProgress(run) * 1000) / 1000})`;
  byId('hud-bar').classList.toggle('final', run.phase === 'drill' && timeLeft(run.drill) <= FINAL);
  put('hud-alt', formatMeters(Math.round(climb.altitude / 10) * 10));
  if (run.phase === 'intro') byId('intro-timer').style.transform = `scaleX(${clamp(1 - run.phaseT / RUN_CFG.intro)})`;
}

function render() {
  const { run, view, arena, width: w, height: h } = game;
  const racing = running();
  const drill = racing && run.phase === 'drill' ? run.drill : null;
  drawSky(ctx, w, h, game.altitude, game.time, sky, {
    ladder: racing,
    hud: game.hudHeight,
    // A wide tower names the ceilings itself. Elsewhere, the scope or the dial would cut the names off.
    rankNames: racing && game.layout.compact && (!drill || !(drill.id === 'aware' || (drill.id === 'timing' && w < h))),
    speed: racing ? clamp((climb.vel - 40) / 480) * 0.9 : 0,
    calmRect: drill ? { x: view.ox, y: view.oy, w: arena.w * view.s, h: arena.h * view.s } : null,
    kick: fx.kick,
    reduced: isCalm(),
  });
  if (racing) renderRun();
  else if (game.mode === 'title' && game.poster) drawTitleRace(ctx, game.poster.at, game.poster.name, game.poster.house, game.time, isCalm());
  else if (game.mode === 'result' && game.result) {
    updateReveal();
    drawFx(ctx, fx, { ox: 0, oy: 0, s: h }); // confetti
  }
}

function frame(ts) {
  const delta = Math.min(0.1, Math.max(0, (ts - game.frameAt) / 1000));
  game.frameAt = ts;
  game.acc += delta * opts.speed;
  while (game.acc >= STEP) {
    update(STEP);
    game.acc -= STEP;
  }
  audio.setIntensity(intensity());
  audio.update();
  render();
  if (game.mode === 'run') {
    if (raceNews(ts, game.run, game.race.rival)) broadcast(game.run.phase);
  } else if (game.mode === 'result' && ts - sentAt >= RESULT_EVERY) {
    sentAt = ts;
    broadcast('result', game.outcome);
  }
  requestAnimationFrame(frame);
}

// ---------- start-up ----------

byId('logo-mark').innerHTML = LOGO;
byId('chips').innerHTML = DRILLS.map((d) => `<li>${DRILL_ICONS[d.id]}${d.name}<small>${d.skill}</small></li>`).join('');

let resizeTimer = 0;
const onResize = () => {
  resize();
  // HOUSE BOT's climb depends a little on the shape of the play area, so the title may need a new number.
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (game.mode === 'title') renderTitle(); }, 150);
};
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', onResize);

const onMotion = () => {
  fx.reduced = isCalm();
  bodyClass();
};
calmQuery.addEventListener('change', onMotion);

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
    const { run, result: res, race } = game;
    const drill = run && run.drill;
    const line = loadLine(store, Date.now());
    return {
      mode: game.mode,
      demo: game.demo,
      daily: race ? race.daily : null,
      dailySwitch: settings.daily,
      locked: locked(),
      calm: isCalm(),
      phase: run ? run.phase : null,
      drill: run ? run.index : null,
      scores: run ? [...run.scores] : [],
      seed: run ? run.seed : null,
      kind: race ? race.kind : null,
      rival: race ? { tag: race.rival.tag, house: race.rival.house, skills: [...race.rival.skills], altitude: run ? rivalAltitude(race.rival, run) : null } : null,
      gap: climb.gap,
      passed: climb.pass ? climb.pass.lead : 0, // the plate "YOU PASSED KAI" is up
      broken: [...game.broken],
      still: game.still,
      count: game.counted,
      ceiling: res ? res.ceiling : null,
      stage: res ? res.stage : null,
      canSave: canSave(),
      saved: res ? res.saved : false,
      line: { seed: line.seed, champion: line.champion ? line.champion.tag : null, defenses: line.defenses, runs: line.runs, retired: line.history.map((x) => `${x.tag}:${x.reason}`) },
      altitude: Math.round(running() ? climb.altitude : game.altitude),
      liveCeiling: run ? liveCeiling(run) : null,
      entries: entries.length,
      arena: { ...game.arena },
      view: { ...game.view },
      drillId: drill ? drill.id : null,
      drillPhase: drill ? drill.phase || null : null,
      drillT: drill ? drill.t : null,
      target: drill && drill.target ? { x: drill.target.x, y: drill.target.y } : null,
      orb: drill && drill.orb ? { ...drill.orb } : null,
      dots: drill && drill.dots ? drill.dots.map((d) => ({ x: d.x, y: d.y, marked: d.marked, picked: d.picked })) : null,
      ring: drill && drill.id === 'timing' ? { theta: drill.theta, phi: drill.phi, hw: drill.hw, dir: drill.dir, omega: drill.omega } : null,
      pointer: { ...game.pointer },
      time: game.time,
      audioPeak: audio.peak(),
    };
  },
};

warmSky();
fx.reduced = isCalm();
resize();
game.freshSeed = newSeed();
showTitle(false);
game.modeAt = -GUARD.title; // no screen came before this one, so the first press counts at once
requestAnimationFrame((ts) => {
  game.frameAt = ts;
  requestAnimationFrame(frame);
});
