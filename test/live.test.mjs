import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LIVE_PHASES, liveMessage, liveOutcome, isLiveMessage } from '../src/live.js';
import { houseRival, rivalFromScores } from '../src/rival.js';
import { createRun, stepRun, inputRun, liveCeiling } from '../src/run.js';
import { ceilingOf, rankFor } from '../src/scoring.js';
import { createBot } from '../src/bot.js';
import { mulberry32 } from '../src/rng.js';
import { ARENA, DT } from './helpers.mjs';

const RIVAL = houseRival(8, ARENA);

test('live: a whole run gives valid messages that survive a structured clone', () => {
  const run = createRun(8, ARENA);
  const bot = createBot(mulberry32(1), 0.8);
  const phases = new Set();
  let n = 0;
  let best = 0;
  while (!run.done) {
    if (run.phase === 'drill') for (const e of bot.act(run.drill, DT)) inputRun(run, e);
    stepRun(run, DT);
    if (n++ % 12) continue; // ten times a second
    const m = structuredClone(liveMessage({ phase: run.done ? 'result' : run.phase, run, rival: RIVAL, call: n % 5 ? null : { id: n, text: 'NICE', tone: 'good' } }));
    assert.equal(isLiveMessage(m), true, JSON.stringify(m));
    assert.ok(JSON.stringify(m).length < 700);
    phases.add(m.phase);
    best = Math.max(best, m.streak);
    if (m.phase === 'drill') assert.equal(m.scores.length, m.drill.index + 1);
  }
  assert.deepEqual([...phases].slice(0, 3), ['intro', 'drill', 'outro']);
  assert.ok(best > 3, `best streak ${best}`);
  const end = liveMessage({ phase: 'result', run, rival: RIVAL, outcome: liveOutcome({ scores: run.scores, rival: RIVAL, tag: 'kai' }) });
  assert.equal(isLiveMessage(end), true);
  assert.equal(end.altitude, ceilingOf(run.scores));
  assert.equal(end.drill.progress, 1);
  assert.equal(end.rival.altitude, ceilingOf(RIVAL.skills));
  assert.deepEqual([end.rival.tag, end.rival.house], ['HOUSE BOT', true]);
  assert.equal(end.outcome.tag, 'KAI');
  assert.equal(end.outcome.rivalTag, 'HOUSE BOT');
  assert.equal(end.outcome.win, end.outcome.margin > 0);
  assert.equal(end.outcome.taken.length, 5);
});

test('live: a message without a run, a rival or a tag is still complete', () => {
  const m = liveMessage({ phase: 'end' });
  assert.equal(isLiveMessage(m), true);
  assert.deepEqual([m.phase, m.altitude, m.rank, m.scores, m.rival, m.outcome, m.call], ['end', 0, 'Ground Fog', [], null, null, null]);
  const solo = liveOutcome({ scores: [90, 40, 40, 40, 40] });
  assert.deepEqual(solo, { win: false, margin: 0, tag: null, rivalTag: null, taken: [], ceiling: 5000, rank: 'Altocumulus', type: 'The Opener', line: null });
  assert.equal(isLiveMessage(liveMessage({ phase: 'result', outcome: solo })), true);
  assert.equal(isLiveMessage(liveMessage({ phase: 'result', outcome: { ...solo, line: 'last' } })), true);
  assert.equal(isLiveMessage({ ...liveMessage({ phase: 'result', outcome: solo }), outcome: { ...solo, line: 'mine' } }), false);
  assert.equal(liveMessage({ phase: 'nonsense' }).phase, 'end');
  assert.deepEqual(LIVE_PHASES, ['intro', 'drill', 'outro', 'result', 'end']);
});

test('live: the height is the true one of the run, whatever the caller draws; a shout is kept in range', () => {
  const run = createRun(1, ARENA);
  run.scores = [80, 60];
  run.index = 2;
  assert.equal(liveMessage({ phase: 'intro', run }).altitude, liveCeiling(run));
  assert.equal(liveMessage({ phase: 'intro', run }).rank, rankFor(liveCeiling(run)).name);
  assert.equal(liveMessage({ phase: 'intro', run, altitude: 3512.4 }).altitude, liveCeiling(run));
  assert.equal(liveMessage({ phase: 'end' }).altitude, 0);
  assert.equal(liveMessage({ phase: 'drill', run, streak: 7 }).streak, 7);
  assert.deepEqual(liveMessage({ phase: 'drill', run, call: { id: 'c1', text: 'x'.repeat(99), tone: 'x" onload' } }).call, { id: 'c1', text: 'x'.repeat(40), tone: 'info' });
});

test('live: anything else on the channel is refused', () => {
  const good = liveMessage({ phase: 'drill', run: createRun(1, ARENA), rival: rivalFromScores({ tag: 'KAI', skills: [1, 2, 3, 4, 5], seed: 1, arena: ARENA }), call: { id: 1, text: 'GO', tone: 'good' } });
  assert.equal(isLiveMessage(good), true);
  for (const bad of [null, undefined, 5, 'live', [], {}, { type: 'scores', id: 'x' }, { type: 'settings' }, { type: 'live' }]) assert.equal(isLiveMessage(bad), false);
  for (const change of [{ v: 2 }, { phase: 'x' }, { drill: null }, { drill: { ...good.drill, index: 9 } }, { drill: { ...good.drill, progress: 'half' } }, { altitude: NaN }, { altitude: -1 },
    { rank: null }, { scores: 'none' }, { scores: [1, 2, 3, 4, 5, 6] }, { scores: [999] }, { streak: null }, { call: 'hey' }, { call: { id: 1, text: 5, tone: 'good' } },
    { rival: { tag: 'KAI' } }, { rival: { ...good.rival, skills: [1] } }, { outcome: {} }, { outcome: undefined }]) {
    assert.equal(isLiveMessage({ ...good, ...change }), false, JSON.stringify(change));
  }
});
