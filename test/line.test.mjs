import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LINE_KEY, DEFENSES_TO_RETIRE, MAX_RUNS_PER_SEED, loadLine, saveLine, opponentFor, settleLine } from '../src/line.js';
import { houseRival, rivalFromScores } from '../src/rival.js';
import { dayKey } from '../src/leaderboard.js';
import { ARENA } from './helpers.mjs';

const NOW = new Date(2027, 0, 9, 12, 0, 0).getTime(); // noon, local time
const DAY = 86400000;
const SEED = 555;
const FRESH = 777;

const memoryStorage = (text = null) => {
  const map = new Map(text == null ? [] : [[LINE_KEY, text]]);
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); }, map };
};
const run = (tag, score, seed = SEED) => ({ ...rivalFromScores({ tag, skills: Array(5).fill(score), seed, arena: ARENA }), ts: NOW });
const emptyLine = () => loadLine(memoryStorage(), NOW);
/** Books several runs in a row and returns every result. */
function play(line, runs) {
  const results = [];
  for (const r of runs) {
    results.push(settleLine(results.length ? results.at(-1).line : line, r, FRESH, NOW));
  }
  return results;
}

test('line: a new line has no seed and no champion, so HOUSE BOT waits there', () => {
  const line = emptyLine();
  assert.deepEqual(line, { day: dayKey(NOW), seed: null, champion: null, defenses: 0, runs: 0, history: [] });
  const { seed, rival } = opponentFor(line, { freshSeed: SEED, arena: ARENA });
  assert.equal(seed, SEED);
  assert.deepEqual(rival, houseRival(SEED, ARENA));
});

test('line: beating HOUSE BOT makes the first champion, losing leaves HOUSE BOT there', () => {
  const [lost, won] = play(emptyLine(), [run('LOW', 5), run('KAI', 95)]);
  assert.equal(lost.outcome, 'house-holds');
  assert.equal(lost.won, false);
  assert.equal(lost.champion, null);
  assert.deepEqual([lost.line.seed, lost.line.champion, lost.line.runs, lost.line.defenses], [SEED, null, 1, 0]);
  assert.equal(opponentFor(lost.line, { freshSeed: 1, arena: ARENA }).seed, SEED, 'the seed stays, fresh or not');
  assert.equal(won.outcome, 'first');
  assert.equal(won.won, true);
  assert.equal(won.champion.tag, 'KAI');
  assert.deepEqual([won.line.runs, won.line.defenses], [2, 0]);
  const next = opponentFor(won.line, { freshSeed: 1, arena: ARENA });
  assert.equal(next.seed, SEED, 'the next player gets the same seed');
  assert.equal(next.rival.tag, 'KAI');
});

test('line: a tie with HOUSE BOT is not a win', () => {
  const house = houseRival(SEED, ARENA);
  const same = { ...run('KAI', 1), skills: house.skills };
  assert.equal(settleLine(emptyLine(), same, FRESH, NOW).outcome, 'house-holds');
});

test('line: the higher ceiling takes the line, a tie stays with the champion', () => {
  const [, tie, higher] = play(emptyLine(), [run('KAI', 90), run('TIE', 90), run('MIA', 91)]);
  assert.equal(tie.outcome, 'holds');
  assert.equal(tie.champion.tag, 'KAI');
  assert.equal(tie.line.defenses, 1);
  assert.equal(higher.outcome, 'takes');
  assert.equal(higher.champion.tag, 'MIA');
  assert.equal(higher.line.defenses, 0, 'the new champion starts from zero');
});

test('line: three defenses in a row retire the champion undefeated and open a new line', () => {
  const results = play(emptyLine(), [run('KAI', 90), run('A', 10), run('B', 20), run('C', 30)]);
  assert.deepEqual(results.map((r) => r.outcome), ['first', 'holds', 'holds', 'retires']);
  const last = results.at(-1);
  assert.equal(last.champion.tag, 'KAI');
  assert.equal(last.won, false);
  assert.deepEqual(last.line, {
    day: dayKey(NOW), seed: FRESH, champion: null, defenses: 0, runs: 0,
    history: [{ tag: 'KAI', score: 9000, defenses: DEFENSES_TO_RETIRE, reason: 'undefeated', ts: NOW }],
  });
  assert.equal(opponentFor(last.line, { freshSeed: 1, arena: ARENA }).rival.house, true);
});

test('line: a seed is used for ten runs at most', () => {
  const climbing = Array.from({ length: MAX_RUNS_PER_SEED }, (_, i) => run(`P${i}`, 85 + i));
  const results = play(emptyLine(), climbing);
  assert.deepEqual(results.map((r) => r.outcome), ['first', ...Array(8).fill('takes'), 'line-full']);
  const last = results.at(-1);
  assert.equal(last.champion.tag, 'P9');
  assert.equal(last.won, true, 'the last player still beat the champion');
  assert.equal(last.line.seed, FRESH);
  assert.deepEqual(last.line.history.map((h) => [h.tag, h.reason, h.defenses]), [['P9', 'full', 0]]);

  const house = play(emptyLine(), Array.from({ length: MAX_RUNS_PER_SEED }, () => run('LOW', 1)));
  assert.deepEqual(house.map((r) => r.outcome), [...Array(9).fill('house-holds'), 'line-full']);
  assert.equal(house.at(-1).champion, null);
  assert.deepEqual(house.at(-1).line.history, [], 'HOUSE BOT never enters the history');
});

test('line: retiring undefeated comes before a full line', () => {
  const runs = [...Array.from({ length: 6 }, () => run('LOW', 1)), run('KAI', 90), run('A', 1), run('B', 1), run('C', 1)];
  assert.equal(runs.length, MAX_RUNS_PER_SEED);
  assert.equal(play(emptyLine(), runs).at(-1).outcome, 'retires');
});

test('line: a run from another seed changes nothing', () => {
  const [{ line }] = play(emptyLine(), [run('KAI', 90)]);
  const stray = settleLine(line, run('MIA', 100, 1), FRESH, NOW);
  assert.equal(stray.counted, false);
  assert.equal(stray.line, line);
  assert.equal(stray.outcome, 'holds');
  assert.equal(settleLine(line, run('MIA', 100), FRESH, NOW).counted, true);
});

test('line: settling never changes the line it was given', () => {
  const [{ line }] = play(emptyLine(), [run('KAI', 90)]);
  const before = JSON.stringify(line);
  play(line, [run('A', 1), run('B', 1), run('C', 1), run('D', 99)]);
  assert.equal(JSON.stringify(line), before);
});

test('line: it survives a save and load, and ends with the day', () => {
  const st = memoryStorage();
  const line = play(emptyLine(), [run('KAI', 90), run('A', 1), run('B', 1), run('C', 1), run('MIA', 88, FRESH), run('D', 2, FRESH)]).at(-1).line;
  assert.equal(line.champion.tag, 'MIA');
  assert.equal(saveLine(st, line), true);
  assert.deepEqual(loadLine(st, NOW + 60000), line);
  const tomorrow = loadLine(st, NOW + DAY);
  assert.deepEqual([tomorrow.day, tomorrow.seed, tomorrow.champion, tomorrow.runs], [dayKey(NOW + DAY), null, null, 0]);
  assert.deepEqual(tomorrow.history.map((h) => h.tag), ['KAI'], 'undefeated champions stay in the history');
});

test('line: the history keeps the last twenty', () => {
  let line = emptyLine();
  for (let i = 0; i < 25; i++) {
    line = play(line, [run(`Q${i}`, 95, line.seed ?? SEED), ...Array(3).fill(run('LOW', 1, line.seed ?? SEED))]).at(-1).line;
  }
  assert.equal(line.history.length, 20);
  assert.deepEqual([line.history[0].tag, line.history.at(-1).tag], ['Q5', 'Q24']);
});

test('line: corrupt, old or blocked storage never crashes and is dropped', () => {
  const empty = emptyLine();
  const [{ line }] = play(empty, [run('KAI', 90)]);
  const stored = (change) => JSON.stringify({ ...JSON.parse(JSON.stringify(line)), ...change });
  for (const text of ['', '{{{', 'null', '5', '"x"', '[]', '{}', stored({ seed: 'abc' }), stored({ seed: -4 }), stored({ champion: { tag: 'X' } }),
    stored({ champion: { ...line.champion, house: true } }), stored({ champion: { ...line.champion, seed: 9 } }), stored({ history: 'none', day: 'x' })]) {
    assert.deepEqual(loadLine(memoryStorage(text), NOW), empty, text.slice(0, 60));
  }
  const odd = loadLine(memoryStorage(stored({ defenses: 99, runs: 'many', history: [null, { tag: 'ok', score: 4, ts: 5, reason: 'full', defenses: 1 }, { tag: 'X', reason: 'magic', score: 1, ts: 1 }] })), NOW);
  assert.equal(odd.champion.tag, 'KAI');
  assert.deepEqual([odd.defenses, odd.runs], [DEFENSES_TO_RETIRE - 1, 0]);
  assert.deepEqual(odd.history, [{ tag: 'OK', score: 4, defenses: 1, reason: 'full', ts: 5 }]);
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('quota'); } };
  assert.deepEqual(loadLine(blocked, NOW), empty);
  assert.equal(saveLine(blocked, line), false);
});

test('line: a run that started on another day or on another line changes nothing', () => {
  // Midnight: KAI held yesterday's line, and the run against KAI ends today on an empty line.
  const [{ line: old }] = play(emptyLine(), [run('KAI', 90)]);
  const today = { ...emptyLine(), day: dayKey(NOW + DAY) };
  for (const score of [20, 99]) {
    const late = settleLine(today, run('AAA', score), FRESH, NOW + DAY, { started: { day: old.day, seed: old.seed } });
    assert.deepEqual([late.counted, late.line], [false, today], `${score}`);
  }
  // Somebody pressed "Start a new line" in another window.
  const reset = settleLine(emptyLine(), run('AAA', 99), FRESH, NOW, { started: { day: old.day, seed: SEED } });
  assert.equal(reset.counted, false);
  // The normal start of a line: no seed yet, and the run brings one.
  const first = settleLine(emptyLine(), run('AAA', 99), FRESH, NOW, { started: { day: emptyLine().day, seed: null } });
  assert.deepEqual([first.counted, first.won, first.line.champion.tag], [true, true, 'AAA']);
  // The next player of the same line.
  assert.equal(settleLine(old, run('MIA', 95), FRESH, NOW, { started: { day: old.day, seed: SEED } }).counted, true);
});

test('line: a history entry with an impossible date is dropped', () => {
  const at = (ts) => ({ tag: 'KAI', score: 5000, defenses: 3, reason: 'undefeated', ts });
  const text = JSON.stringify({ day: dayKey(NOW), seed: null, champion: null, defenses: 0, runs: 0, history: [at(NOW), at(8.64e15), at(1e16), at(1e300)] });
  assert.deepEqual(loadLine(memoryStorage(text), NOW).history.map((h) => h.ts), [NOW]);
});

test('line: a guest can win the race but never holds the line', () => {
  const guest = { guest: true };
  const open = settleLine(emptyLine(), run('AAA', 95), FRESH, NOW, guest);
  assert.deepEqual([open.outcome, open.won, open.champion, open.line.champion, open.line.runs, open.line.seed], ['house-holds', true, null, null, 1, SEED]);
  const [{ line }] = play(emptyLine(), [run('KAI', 80)]);
  const won = settleLine(line, run('AAA', 95), FRESH, NOW, guest);
  assert.deepEqual([won.outcome, won.won, won.line.champion.tag, won.line.defenses, won.line.runs], ['holds', true, 'KAI', 0, 2]);
  const lost = settleLine(line, run('AAA', 10), FRESH, NOW, guest);
  assert.deepEqual([lost.outcome, lost.won, lost.line.defenses], ['holds', false, 1], 'beating a guest is a defense like any other');
});
