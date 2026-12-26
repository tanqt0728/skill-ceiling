import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  CHALLENGER, REVEAL, SHOUT, SIGNED, SILENCE, createLive, defenseNote, gapText, lineClosed, nextCeiling, placeMarks, receive, revealOf, takenBy, tick, undefeated,
} from '../src/board/state.js';
import { createTicker, isLiveMessage, liveMessage, liveOutcome } from '../src/live.js';
import { houseRival, recordStep, createRecorder, finishRecording, rivalAltitude } from '../src/rival.js';
import { createRun, stepRun, inputRun, liveCeiling } from '../src/run.js';
import { createBot } from '../src/bot.js';
import { settleLine } from '../src/line.js';
import { mulberry32 } from '../src/rng.js';
import { createClimb, leadText, updateClimb } from '../src/render/climb.js';
import { ARENA, DT } from './helpers.mjs';

const DRILL_NAMES = [['react', 'SNAP', 'Reaction'], ['flick', 'FLICK', 'Aim'], ['track', 'TRACK', 'Tracking'], ['aware', 'RADAR', 'Awareness'], ['timing', 'SYNC', 'Timing']];

/** A message by hand; the defaults are a race in the first drill. */
function msg(o = {}) {
  const index = o.index ?? 0;
  const [id, name, skill] = DRILL_NAMES[index];
  const m = {
    type: 'live', v: 1, phase: o.phase || 'drill', drill: { index, id, name, skill, progress: o.progress ?? 0.5 },
    altitude: o.altitude ?? 0, rank: 'Ground Fog', scores: o.scores || [], streak: o.streak || 0, call: o.call || null,
    rival: o.rival === null ? null : { tag: 'LEO', house: false, altitude: o.rivalAltitude ?? 0, skills: [70, 60, 80, 50, 40], ...o.rival },
    outcome: o.outcome || null,
  };
  assert.ok(isLiveMessage(m), 'the test sends a valid message');
  return m;
}

/** Runs the clock forward in frames of 1/60 s and collects the events. */
function run(live, from, seconds) {
  const events = [];
  for (let t = from; t <= from + seconds; t += 1 / 60) events.push(...tick(live, t));
  return events;
}

const LINE = { day: '2027-01-09', seed: 5, champion: { tag: 'LEO', skills: [70, 60, 80, 50, 40] }, defenses: 1, runs: 2, history: [] };
const OPEN = { day: '2027-01-09', seed: null, champion: null, defenses: 0, runs: 0, history: [] };
const outcome = (o = {}) => ({ win: true, margin: 420, tag: null, rivalTag: 'LEO', taken: ['player', 'rival', 'player', 'player', 'tie'], ceiling: 6420, rank: 'Altocumulus', type: 'The Magnet', line: 'race', ...o });

// ---------- which view ----------

test('board view: messages bring the live view, three quiet seconds bring the table back', () => {
  const live = createLive();
  assert.equal(live.view, 'table');
  receive(live, msg({ phase: 'intro' }), 10);
  assert.equal(live.view, 'live');
  tick(live, 10 + SILENCE - 0.05);
  assert.equal(live.view, 'live');
  tick(live, 10 + SILENCE + 0.05);
  assert.equal(live.view, 'table');
  receive(live, msg({ index: 2, altitude: 4000 }), 20);
  assert.equal(live.view, 'live', 'and the next message brings the race back');
});

test('board view: a player who leaves the run sends the board back to the table', () => {
  const live = createLive();
  receive(live, msg(), 1);
  receive(live, msg({ phase: 'end' }), 2);
  assert.equal(live.view, 'table');
});

test('board view: the result stays as long as the player is typing a tag', () => {
  const live = createLive();
  receive(live, msg({ index: 4 }), 1);
  const at = (t, tag = null) => { receive(live, msg({ phase: 'result', index: 4, outcome: outcome({ tag }) }), t); tick(live, t); };
  for (let t = 2; t < 40; t += 1) {
    at(t);
    assert.equal(live.view, 'reveal', `the game still waits for the tag at ${t}`);
  }
  for (let t = 40; t < 40 + SIGNED; t += 0.5) {
    at(t, 'KAI');
    assert.equal(live.view, 'reveal', `the name of the winner is up at ${t}`);
  }
  at(40.6 + SIGNED, 'KAI');
  assert.equal(live.view, 'table');
  at(50, 'KAI');
  assert.equal(live.view, 'table', 'the same result is not shown again');
});

test('board view: a result nobody signs goes away when the game leaves it or falls silent', () => {
  for (const leaves of [true, false]) {
    const live = createLive();
    receive(live, msg({ index: 4 }), 1);
    receive(live, msg({ phase: 'result', index: 4, outcome: outcome() }), 2);
    if (leaves) receive(live, msg({ phase: 'end' }), 3);
    for (let t = 2; t < 2 + REVEAL; t += 0.1) {
      tick(live, t);
      assert.equal(live.view, 'reveal', `at least five seconds: ${t}`);
    }
    tick(live, 2.1 + REVEAL);
    assert.equal(live.view, 'table');
  }
});

test('board view: a result that was left is over also for a champion who is still typing', () => {
  const live = createLive();
  receive(live, msg({ phase: 'result', index: 4, outcome: outcome() }), 0);
  receive(live, msg({ phase: 'end' }), 20);
  tick(live, 20.1);
  assert.equal(live.view, 'table', 'the walk-off is not held up any longer');
});

test('board view: a win comes back once with the name, a loss does not', () => {
  const win = createLive();
  receive(win, msg({ phase: 'result', index: 4, outcome: outcome() }), 0);
  tick(win, REVEAL + 1);
  receive(win, msg({ phase: 'result', index: 4, outcome: outcome({ tag: 'KAI' }) }), 12);
  assert.equal(win.view, 'reveal');
  assert.equal(win.result.outcome.tag, 'KAI');
  const loss = createLive();
  receive(loss, msg({ phase: 'result', index: 4, outcome: outcome({ win: false, margin: -100 }) }), 0);
  tick(loss, REVEAL + 1);
  receive(loss, msg({ phase: 'result', index: 4, outcome: outcome({ win: false, margin: -100, tag: 'KAI' }) }), 12);
  assert.equal(loss.view, 'table');
});

test('board view: the end of a result screen does not cut the reveal short', () => {
  const live = createLive();
  receive(live, msg({ phase: 'result', index: 4, outcome: outcome() }), 0);
  receive(live, msg({ phase: 'end' }), 1);
  tick(live, 2);
  assert.equal(live.view, 'reveal');
});

test('board view: a new run clears everything of the run before', () => {
  const live = createLive();
  receive(live, msg({ index: 1, altitude: 2400 }), 1);
  run(live, 1, 1);
  receive(live, msg({ phase: 'result', index: 4, outcome: outcome() }), 2);
  receive(live, msg({ phase: 'intro' }), 3);
  assert.equal(live.view, 'live', 'the next player does not wait for the reveal');
  assert.equal(live.me, 0);
  assert.equal(live.broken.length, 0);
  assert.equal(live.resultKey, '');
  receive(live, msg({ phase: 'result', index: 4, outcome: outcome() }), 90);
  assert.equal(live.view, 'reveal', 'the same ceiling by the next player counts as a new result');
});

// ---------- the race ----------

test('board race: the climbers glide to the sent altitude and arrive exactly', () => {
  const live = createLive();
  receive(live, msg(), 0);
  receive(live, msg({ altitude: 1000, rivalAltitude: 700 }), 0.1);
  tick(live, 0.12);
  assert.ok(live.me > 0 && live.me < 1000, `${live.me}`);
  run(live, 0.12, 1.5);
  assert.equal(live.me, 1000);
  assert.equal(live.rival, 700);
  assert.deepEqual(gapText(live), { label: `${CHALLENGER} LEADS`, value: '300 m', side: 1 });
});

test('board race: every ceiling breaks once, on the way up only', () => {
  const live = createLive();
  receive(live, msg(), 0);
  receive(live, msg({ altitude: 3600 }), 0.1);
  assert.deepEqual(run(live, 0.1, 2).filter((e) => e.type === 'ceiling').map((e) => e.rank.name), ['Low Stratus', 'Cumulus']);
  receive(live, msg({ altitude: 3300 }), 2.2);
  run(live, 2.2, 1);
  receive(live, msg({ altitude: 3700 }), 3.3);
  assert.deepEqual(run(live, 3.3, 1), []);
  assert.equal(live.broken.length, 2);
});

test('board race: a board opened in the middle of a run announces nothing old', () => {
  const live = createLive();
  receive(live, msg({ index: 3, altitude: 5200, rivalAltitude: 5600, call: { id: 9, text: 'x5 streak', tone: 'good' } }), 0);
  assert.equal(live.me, 5200, 'the climber is where it belongs at once');
  assert.deepEqual(run(live, 0, 1), []);
  assert.equal(live.shout, null);
  assert.equal(live.broken.length, 3);
});

test('board race: the lead changes only by a clear margin, and is called out', () => {
  const live = createLive();
  receive(live, msg({ altitude: 0, rivalAltitude: 300 }), 0);
  run(live, 0, 1);
  receive(live, msg({ altitude: 310, rivalAltitude: 300 }), 1);
  assert.deepEqual(run(live, 1, 1), [], '10 m in front is not a new leader yet');
  receive(live, msg({ altitude: 500, rivalAltitude: 300 }), 2);
  assert.deepEqual(run(live, 2, 0.8), [{ type: 'overtake' }]);
  assert.equal(live.shout.text, 'OVERTAKE');
  receive(live, msg({ altitude: 500, rivalAltitude: 900 }), 6);
  assert.deepEqual(run(live, 6, 0.8), [{ type: 'overtaken' }]);
  assert.equal(live.shout.sub, 'LEO IS BACK IN FRONT');
});

test('board race: a neck-and-neck race is not called out again and again', () => {
  const live = createLive();
  receive(live, msg({ altitude: 0, rivalAltitude: 300 }), 0);
  const events = [];
  for (let i = 0; i < 40; i++) { // the lead flips four times in every second
    receive(live, msg({ altitude: 1000 + (i % 2 ? 55 : 0), rivalAltitude: 1025 }), i * 0.25);
    events.push(...run(live, i * 0.25, 0.25));
  }
  assert.ok(events.length <= 4, `${events.length} calls in ten seconds`);
});

test('board race: the first lead is not an overtake', () => {
  const live = createLive();
  receive(live, msg(), 0);
  receive(live, msg({ altitude: 400, rivalAltitude: 100 }), 0.1);
  assert.deepEqual(run(live, 0.1, 1), []);
});

test('board race: the gap reads right level, behind and without a rival', () => {
  const live = createLive();
  receive(live, msg({ altitude: 1002, rivalAltitude: 1000 }), 0);
  assert.equal(gapText(live).label, 'NECK AND NECK');
  receive(live, msg({ phase: 'end' }), 0);
  receive(live, msg({ altitude: 1000, rivalAltitude: 2240 }), 0);
  assert.deepEqual(gapText(live), { label: 'LEO LEADS', value: '1,240 m', side: -1 });
  receive(live, msg({ phase: 'end' }), 0);
  receive(live, msg({ altitude: 1000, rival: null }), 0);
  assert.deepEqual(gapText(live), { label: 'ALTITUDE', value: '1,000 m', side: 0 });
  assert.equal(gapText(createLive()).side, 0);
});

test('board race: the next ceiling is named until the top', () => {
  assert.deepEqual(nextCeiling(0), { name: 'Low Stratus', meters: 2000 });
  assert.deepEqual(nextCeiling(2000), { name: 'Cumulus', meters: 1500 });
  assert.equal(nextCeiling(9000), null);
});

// ---------- callouts ----------

test('board callouts: each call of the game is shown once, then goes away', () => {
  const live = createLive();
  receive(live, msg(), 0);
  const call = { id: 1, text: 'Dead center', tone: 'good' };
  receive(live, msg({ call }), 0.1);
  assert.deepEqual({ ...live.shout }, { text: 'DEAD CENTER', sub: '', tone: 'good', at: 0.1 });
  for (let t = 0.2; t < 3; t += 0.1) { receive(live, msg({ call }), t); tick(live, t); }
  assert.equal(live.shout, null, `gone after ${SHOUT} s although the game still sends it`);
  receive(live, msg({ call: { id: 2, text: 'False start', tone: 'bad' } }), 3);
  assert.equal(live.shout.text, 'FALSE START');
});

test('board callouts: a second one waits its turn', () => {
  const live = createLive();
  receive(live, msg(), 0);
  receive(live, msg({ call: { id: 1, text: 'x5', tone: 'good' } }), 1);
  receive(live, msg({ call: { id: 2, text: 'Dead center', tone: 'good' } }), 1.1);
  assert.equal(live.shout.text, 'X5');
  tick(live, 1.5);
  assert.equal(live.shout.text, 'X5');
  tick(live, 1.85);
  assert.equal(live.shout.text, 'DEAD CENTER');
});

test('board callouts: the game and the board do not announce the same thing twice', () => {
  const live = createLive();
  receive(live, msg({ altitude: 1900 }), 0);
  receive(live, msg({ altitude: 2100, call: { id: 1, text: 'Low Stratus', tone: 'gold' } }), 0.1);
  run(live, 0.1, 0.9);
  assert.equal(live.shout.text, 'LOW STRATUS');
  assert.equal(live.shout.at, 0.1);
  assert.equal(live.waiting, null);
  assert.equal(live.broken.length, 1, 'the crack in the tower still shows');
});

test('board callouts: a finished drill says who takes the skill', () => {
  const texts = [];
  for (const mine of [82, 70, 41.4]) {
    const live = createLive();
    receive(live, msg(), 0);
    receive(live, msg({ phase: 'outro', scores: [mine] }), 1);
    texts.push([live.shout.text, live.shout.sub]);
    receive(live, msg({ phase: 'outro', scores: [mine] }), 1.1);
    assert.equal(live.waiting, null, 'only once');
  }
  assert.deepEqual(texts, [['82 : 70', 'CHALLENGER TAKES REACTION'], ['70 : 70', 'REACTION IS A TIE'], ['41 : 70', 'LEO KEEPS REACTION']]);
  assert.equal(takenBy(70.4, 70), 0, 'whole points decide, as on the score card');
});

// ---------- the reveal ----------

test('board reveal: a win takes the line and starts with no defenses', () => {
  const r = revealOf(outcome({ tag: 'KAI' }), LINE);
  assert.equal(`${r.name} ${r.verb}`, 'KAI TAKES THE LINE');
  assert.equal(r.margin, 'BY 420 m');
  assert.deepEqual([r.mine, r.theirs, r.defenses, r.tone], [3, 1, 0, 'player']);
  assert.equal(revealOf(outcome(), LINE).name, CHALLENGER, 'before the tag is entered');
});

test('board reveal: a hold shows the defenses, a near miss leads with the gap', () => {
  const lost = outcome({ win: false, margin: -1240 });
  assert.deepEqual(['name', 'verb', 'margin', 'defenses', 'tone'].map((k) => revealOf(lost, LINE)[k]), ['LEO', 'HOLDS THE LINE', 'BY 1,240 m', 1, 'rival']);
  assert.equal(revealOf({ ...lost, margin: -220 }, LINE).margin, 'SO CLOSE: 220 m');
  assert.equal(revealOf({ ...lost, margin: -400 }, LINE).margin, 'BY 400 m');
  assert.equal(revealOf({ ...lost, margin: 0 }, LINE).margin, 'A TIE KEEPS THE LINE');
  assert.equal(defenseNote('LEO', 1), '2 more wins and LEO retires undefeated');
  assert.equal(defenseNote('LEO', 2), '1 more win and LEO retires undefeated');
});

test('board reveal: HOUSE BOT wins a race but never holds the line', () => {
  const r = revealOf(outcome({ win: false, margin: -900, rivalTag: 'HOUSE BOT' }), OPEN);
  assert.equal(`${r.name} ${r.verb}`, 'HOUSE BOT WINS THE RACE');
  assert.match(r.note, /The line is still open/);
  assert.equal(r.defenses, null);
});

test('board reveal: only a winner without a tag is still entering one', () => {
  assert.equal(revealOf(outcome(), LINE).entering, true);
  assert.equal(revealOf(outcome({ tag: 'KAI' }), LINE).entering, false);
  assert.equal(revealOf(outcome({ win: false, margin: -900 }), LINE).entering, false);
});

test('board reveal: the last run of a line promises nobody a defense', () => {
  const won = revealOf(outcome({ line: 'last' }), LINE);
  assert.deepEqual([won.verb, won.defenses], ['TAKES THE LAST RUN', null]);
  assert.match(won.note, /new one opens/);
  const held = revealOf(outcome({ line: 'last', win: false, margin: -900 }), LINE);
  assert.deepEqual([held.verb, held.defenses], ['HOLDS TO THE END', null]);
});

test('board reveal: a champion who retires is news for a few seconds only', () => {
  const closed = { ...OPEN, history: [{ tag: 'LEO', score: 6000, defenses: 3, reason: 'undefeated', ts: 100000 }] };
  const lost = outcome({ win: false, margin: -500 });
  assert.equal(revealOf(lost, closed, { now: 101000 }).verb, 'RETIRES UNDEFEATED');
  assert.deepEqual([revealOf(lost, closed, { now: 101000 }).defenses, revealOf(lost, closed, { now: 101000 }).tone], [3, 'legend']);
  assert.notEqual(revealOf(lost, closed, { now: 500000 }).verb, 'RETIRES UNDEFEATED');
  assert.notEqual(revealOf(outcome({ win: false, margin: -500, rivalTag: 'ZED' }), closed, { now: 101000 }).verb, 'RETIRES UNDEFEATED');
});

test('board reveal: a retirement that is booked late brings the result back once', () => {
  const live = createLive();
  receive(live, msg({ phase: 'result', index: 4, outcome: outcome({ win: false, margin: -500 }) }), 0);
  assert.equal(lineClosed(live, 50, 0, 3), false, 'the reveal is still on');
  tick(live, REVEAL + 1);
  assert.equal(lineClosed(live, 50, 50, 15), false, 'nothing new');
  assert.equal(lineClosed(live, 50, 0, 15), true);
  assert.equal(live.view, 'reveal');
  assert.equal(lineClosed(createLive(), 50, 0, 15), false, 'nothing to show without a result');
});

test('board reveal: a daily race and a challenge link do not talk about the line', () => {
  assert.equal(revealOf(outcome({ tag: 'KAI', line: null }), LINE).verb, 'WINS THE RACE');
  assert.equal(revealOf(outcome({ rivalTag: 'HOUSE BOT', line: null }), LINE).verb, 'WINS THE RACE', 'a ?seed= run against HOUSE BOT');
  assert.equal(revealOf(outcome({ win: false, margin: -500, rivalTag: 'ZED', line: null }), LINE).verb, 'WINS THE RACE');
  assert.equal(revealOf(outcome({ rivalTag: null, taken: [], win: false, margin: 0 }), LINE).verb, 'REACHES');
});

test('board reveal: the words follow a real line from the first champion to retirement', () => {
  const play = (tag, seed, skill, ts) => {
    const r = createRun(seed, ARENA);
    const bot = createBot(mulberry32(skill * 1000), skill);
    const rec = createRecorder();
    while (!r.done) {
      if (r.phase === 'drill') for (const e of bot.act(r.drill, DT)) inputRun(r, e);
      for (const e of stepRun(r, DT)) if (e.type === 'drillStart') bot.reset();
      recordStep(rec, r);
    }
    return { run: r, rival: finishRecording(rec, r, { tag, ts }) };
  };
  const now = Date.UTC(2027, 0, 9, 10);
  let line = OPEN;
  const said = [];
  for (const [tag, skill] of [['KAI', 0.95], ['AAA', 0.2], ['BBB', 0.25], ['CCC', 0.15]]) {
    const { run: r, rival: mine } = play(tag, 11, skill, now);
    const held = line.champion || houseRival(11, ARENA);
    const settled = settleLine(line, mine, 12, now);
    line = settled.line;
    const m = liveMessage({ phase: 'result', run: r, rival: held, outcome: liveOutcome({ scores: r.scores, rival: held, tag, line: 'race' }) });
    assert.ok(isLiveMessage(m));
    const shown = revealOf(m.outcome, line, { now });
    said.push([shown.name, shown.verb, shown.defenses]);
  }
  assert.deepEqual(said, [['KAI', 'TAKES THE LINE', 0], ['KAI', 'HOLDS THE LINE', 1], ['KAI', 'HOLDS THE LINE', 2], ['KAI', 'RETIRES UNDEFEATED', 3]]);
  assert.deepEqual(undefeated(line).map((h) => h.tag), ['KAI']);
});

// ---------- marks on the tower ----------

test('board tower: the names of today keep their order, their distance and stay on the tower', () => {
  const yOf = (m) => 1000 - m / 10;
  for (const scores of [[9000, 8980, 8960, 8940, 8920], [7000, 5000, 3000], [60, 40, 20, 0, 0], [10000, 9990], []]) {
    const marks = placeMarks(scores.map((score, i) => ({ tag: `T${i}`, score })), { limit: 5, gap: 50, yOf, top: 0, bottom: 1000 });
    assert.equal(marks.length, scores.length);
    marks.forEach((m, i) => {
      assert.equal(m.pos, i + 1);
      assert.equal(m.at, yOf(scores[i]));
      assert.ok(m.y >= 0 && m.y <= 1000, `${m.y}`);
      if (i) assert.ok(m.y - marks[i - 1].y >= 50 - 1e-9, `${marks[i - 1].y} ${m.y}`);
    });
  }
  assert.equal(placeMarks(Array.from({ length: 9 }, () => ({ tag: 'A', score: 1 })), { limit: 5, gap: 1, yOf, top: 0, bottom: 1000 }).length, 5);
});

test('board logic: the state of the board is free of browser APIs', () => {
  const text = readFileSync(new URL('../src/board/state.js', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!/\b(document|window|localStorage|navigator|requestAnimationFrame|Date\.now)\b/.test(text));
});

// ---------- two screens, one race ----------

/** Plays a race at 60 frames a second and shows it on both screens. The board hears from the game as it does in main.js. */
function twoScreens(seed, skill) {
  const run = createRun(seed, ARENA);
  const rival = houseRival(seed, ARENA);
  const bot = createBot(mulberry32(seed ^ 0x51ed), skill);
  const climb = createClimb();
  const live = createLive();
  const due = createTicker();
  const seen = [];
  let sent = 0;
  let frame = 0;
  for (; !run.done && frame < 60 * 200; frame += 1) {
    for (let i = 0; i < 2 && !run.done; i += 1) {
      if (run.phase === 'drill') for (const e of bot.act(run.drill, DT)) inputRun(run, e);
      stepRun(run, DT);
      if (!run.done) updateClimb(climb, { altitude: liveCeiling(run), rivalAltitude: rivalAltitude(rival, run), dt: DT });
    }
    if (due(frame * 1000 / 60, run, rival)) {
      sent += 1;
      // The height as drawn is passed on purpose: the news must not depend on what the caller smooths.
      receive(live, JSON.parse(JSON.stringify(liveMessage({ phase: run.phase, run, rival, altitude: climb.altitude }))), frame / 60);
    }
    tick(live, frame / 60);
    if (run.phase === 'drill') seen.push({ game: climb.gap, board: live.me - live.rival });
  }
  return { seen, perSecond: sent / (frame / 60) };
}

test('two screens: the board shows the same gap as the game, and never another leader', () => {
  for (const [seed, skill] of [[42, 0.5], [7, 0.7], [2026, 0.6], [99, 0.62]]) {
    const { seen, perSecond } = twoScreens(seed, skill);
    const off = seen.map((s) => Math.abs(s.game - s.board)).sort((a, b) => a - b);
    const worst = Math.round(off[off.length - 1]);
    const usual = Math.round(off[Math.floor(off.length * 0.9)]);
    const contrary = seen.filter((s) => s.game * s.board < 0 && Math.min(Math.abs(s.game), Math.abs(s.board)) > 15).length;
    assert.ok(usual <= 10 && worst <= 30 && contrary === 0, `seed ${seed}: nine frames of ten within ${usual} m, at worst ${worst} m, ${contrary} frames with another leader`);
    assert.ok(perSecond < 13, `the board gets ${perSecond.toFixed(1)} messages a second`);
  }
});

test('two screens: the shout over the gap never contradicts the number under it', () => {
  const o = { rivalTag: 'KAI' };
  const c = { ...createClimb(), flash: 1, flashLead: 1, gap: 40 };
  assert.equal(leadText(c, o), 'YOU LEAD!');
  assert.equal(leadText({ ...c, gap: 2 }, o), 'VS KAI', 'the number says EVEN');
  assert.equal(leadText({ ...c, gap: -10 }, o), 'VS KAI', 'the number says -10 m');
  assert.equal(leadText({ ...c, flashLead: -1, gap: -30 }, o), 'KAI LEADS');
  assert.equal(leadText({ ...c, flashLead: -1, gap: 12 }, o), 'VS KAI');
});
