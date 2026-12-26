import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import {
  TRACE_DT, HOUSE_TAG, HOUSE_SKILL, createRecorder, recordStep, finishRecording, rivalAltitude, houseRival, rivalFromScores,
  dailyRival, normalizeRival, parseVs, formatVs, compareRun, FAIR_HOUSE, fairSeed, LEAD, createLead, updateLead,
} from '../src/rival.js';
import { DRILLS, createRun, stepRun, inputRun, liveCeiling } from '../src/run.js';
import { METERS_PER_POINT, ceilingOf } from '../src/scoring.js';
import { mergeEntries, loadEntries, saveEntries } from '../src/leaderboard.js';
import { createBot } from '../src/bot.js';
import { mulberry32 } from '../src/rng.js';
import { ARENA, PORTRAIT, DT, drillLayouts } from './helpers.mjs';

const T0 = Date.UTC(2027, 0, 9, 10, 0, 0);
const TRACK = DRILLS.findIndex((d) => d.id === 'track');

/** Plays a run with a bot and records it. `watch(run)` is called after every step. */
function record(seed, skill, { arena = ARENA, tag = 'KAI', watch = () => {} } = {}) {
  const run = createRun(seed, arena);
  const bot = skill == null ? null : createBot(mulberry32(seed + 5), skill);
  const rec = createRecorder();
  while (!run.done) {
    if (bot && run.phase === 'drill') for (const e of bot.act(run.drill, DT)) inputRun(run, e);
    stepRun(run, DT);
    recordStep(rec, run);
    watch(run);
  }
  return { run, rival: finishRecording(rec, run, { tag, ts: T0 }) };
}

test('rival: a recorded run keeps its scores and a trace that ends on them', () => {
  const { run, rival } = record(77, 0.6, { tag: 'k.a.i!' });
  assert.equal(rival.tag, 'KAI');
  assert.equal(rival.house, false);
  assert.equal(rival.seed, 77);
  assert.deepEqual(rival.arena, ARENA);
  assert.equal(rival.ts, T0);
  assert.deepEqual(rival.skills, run.scores);
  assert.equal(rival.trace.length, 5);
  rival.trace.forEach((list, i) => {
    assert.equal(list.at(-1), run.scores[i], DRILLS[i].id);
    assert.equal(list[0], 0, `${DRILLS[i].id} starts at zero`);
    assert.ok(list.every((v) => v >= 0 && v <= 100));
  });
  assert.equal(rival.trace[TRACK].length, 12 / TRACE_DT + 1);
  assert.ok(JSON.stringify(rival).length < 2500, `a stored rival stays small: ${JSON.stringify(rival).length}`);
});

test('rival: racing your own recording is a dead heat, all the way up', () => {
  const { rival } = record(4242, 0.7);
  let worst = 0;
  record(4242, 0.7, {
    watch(run) {
      if (run.phase !== 'drill') assert.equal(rivalAltitude(rival, run), liveCeiling(run));
      // A hit shows up in the trace at most one sample later.
      else worst = Math.max(worst, Math.abs(rivalAltitude(rival, run) - liveCeiling(run)));
    },
  });
  assert.ok(worst <= 21 * METERS_PER_POINT, `at most one SNAP trial apart, was ${worst.toFixed(0)} m`);
});

test('rival: the altitude in TRACK only rises and equals the final when the drill ends', () => {
  for (const rival of [record(31, 0.35).rival, record(31, 0.95).rival, houseRival(31, ARENA), rivalFromScores({ tag: 'KAI', skills: [10, 20, 77, 40, 50], seed: 31, arena: ARENA })]) {
    const before = ceilingOf(rival.skills.slice(0, TRACK));
    const after = ceilingOf(rival.skills.slice(0, TRACK + 1));
    let last = before;
    let lastPhase = '';
    record(31, 0.5, {
      watch(run) {
        if (run.index !== TRACK) return;
        const h = rivalAltitude(rival, run);
        assert.ok(h >= last - 1e-9, `fell from ${last} to ${h} at ${run.drill && run.drill.t}`);
        if (run.phase === 'outro' && lastPhase === 'drill') {
          assert.equal(h, after);
          assert.ok(after - last < 5 * METERS_PER_POINT, `no jump at the end: ${after - last} m`);
        }
        last = h;
        lastPhase = run.phase;
      },
    });
    assert.equal(last, after);
  }
});

test('rival: the altitude ignores how the player does', () => {
  const rival = houseRival(99, ARENA);
  const seen = (skill) => {
    const out = new Map();
    record(99, skill, { watch(run) { if (run.phase === 'drill') out.set(`${run.index}:${run.drill.t.toFixed(4)}`, rivalAltitude(rival, run)); } });
    return out;
  };
  const strong = seen(0.95);
  const idle = seen(null);
  let shared = 0;
  for (const [key, h] of strong) if (idle.has(key)) { shared += 1; assert.equal(idle.get(key), h, key); }
  assert.ok(shared > 4000, `compared ${shared} moments`);
  // Even a player whose scores were changed by hand sees the same rival.
  const run = createRun(99, ARENA);
  while (run.index < 3) stepRun(run, DT);
  const h = rivalAltitude(rival, run);
  run.scores = [100, 100, 100];
  assert.equal(rivalAltitude(rival, run), h);
});

test('rival: a slower finisher is held at the final score, and the end is the ceiling', () => {
  const rival = houseRival(5, ARENA);
  const run = createRun(5, ARENA);
  while (!run.done) stepRun(run, DT); // nobody plays, so SNAP and RADAR take longer than for the rival
  assert.equal(rivalAltitude(rival, run), ceilingOf(rival.skills));
  const fake = { index: 0, phase: 'drill', drill: { t: 500 } };
  assert.equal(rivalAltitude(rival, fake), rival.skills[0] * METERS_PER_POINT);
  assert.equal(rivalAltitude(rival, createRun(5, ARENA)), 0);
});

test('rival: one seed gives HOUSE BOT, a champion and the player the same drills', () => {
  for (const arena of [ARENA, PORTRAIT]) {
    const house = drillLayouts(2026, HOUSE_SKILL, arena);
    for (const skill of [0.1, 0.9, null]) {
      const player = drillLayouts(2026, skill, arena);
      for (const id of ['react', 'flick', 'track', 'aware', 'timing']) assert.deepEqual(player[id], house[id], `${id} at ${skill}`);
    }
  }
});

test('house bot: the same seed always gives the same rival, clearly labelled', () => {
  const a = houseRival(123456, ARENA);
  assert.deepEqual(houseRival(123456, ARENA), a);
  assert.equal(a.tag, HOUSE_TAG);
  assert.equal(HOUSE_TAG, 'HOUSE BOT');
  assert.equal(a.house, true);
  assert.equal(a.ts, 0);
  assert.notDeepEqual(houseRival(123457, ARENA).trace, a.trace);
  let weak = 0;
  let strong = 0;
  let house = 0;
  for (let seed = 1; seed <= 20; seed++) {
    weak += ceilingOf(houseRival(seed * 17, ARENA, 0.2).skills) / 20;
    house += ceilingOf(houseRival(seed * 17, ARENA).skills) / 20;
    strong += ceilingOf(houseRival(seed * 17, ARENA, 0.9).skills) / 20;
  }
  assert.ok(weak < house && house < strong);
  assert.ok(house > 4300 && house < 6000, `HOUSE BOT averages ${house.toFixed(0)} m: beatable, not a pushover`);
});

test('house bot: simulating it takes under 60 ms', () => {
  for (let i = 0; i < 3; i++) houseRival(i, ARENA); // let the engine warm up, as the idle demo does
  const times = Array.from({ length: 15 }, (_, i) => {
    const t = performance.now();
    houseRival(1000 + i, ARENA);
    return performance.now() - t;
  }).sort((x, y) => x - y);
  assert.ok(times[7] < 60, `median ${times[7].toFixed(1)} ms`);
});

test('challenge link: tag and scores survive the trip, junk gives null', () => {
  assert.equal(formatVs('kai', [80, 71, 66, 90, 58]), 'KAI-80.71.66.90.58');
  assert.deepEqual(parseVs('KAI-80.71.66.90.58'), { tag: 'KAI', skills: [80, 71, 66, 90, 58] });
  assert.deepEqual(parseVs('k7-0.100.0.100.5'), { tag: 'K7', skills: [0, 100, 0, 100, 5] });
  assert.equal(parseVs('ass-1.2.3.4.5').tag, 'GG');
  for (const bad of [null, undefined, '', 'KAI', 'KAI-', 'KAI-1.2.3.4', 'KAI-1.2.3.4.5.6', 'KAI-1.2.3.4.101', 'KAI--1.2.3.4.5', 'KAIA-1.2.3.4.5', '-1.2.3.4.5',
    'KAI-1.2.3.4.x', 'KAI-1,2,3,4,5', '<b>-1.2.3.4.5', 42, {}, 'KAI-1e1.2.3.4.5']) assert.equal(parseVs(bad), null, String(bad));
});

test('challenge link: a rival built from five scores climbs in straight lines', () => {
  const r = rivalFromScores({ tag: 'mia', skills: [80, 71, 66, 90, 58], seed: 7, arena: PORTRAIT });
  assert.deepEqual([r.tag, r.house, r.seed, r.skills], ['MIA', false, 7, [80, 71, 66, 90, 58]]);
  r.trace.forEach((list, i) => {
    assert.equal(list[0], 0);
    assert.equal(list.at(-1), r.skills[i]);
    for (let k = 1; k < list.length; k++) assert.ok(Math.abs(list[k] - list[k - 1] - r.skills[i] / (list.length - 1)) < 0.11);
  });
  assert.deepEqual(normalizeRival(JSON.parse(JSON.stringify(r))), r, 'it can be stored like any other');
});

test('stored rivals: a good one survives, a broken one is refused', () => {
  const { rival } = record(12, 0.6);
  const copy = () => JSON.parse(JSON.stringify(rival));
  assert.deepEqual(normalizeRival(copy()), rival);
  for (const [name, change] of Object.entries({
    house: { house: true }, seed: { seed: -1 }, bigSeed: { seed: 2 ** 32 }, noArena: { arena: null }, arena: { arena: { w: 'x', h: 1 } },
    skills: { skills: [1, 2, 3] }, noTrace: { trace: undefined }, shortTrace: { trace: [[1], [2]] }, emptyDrill: { trace: [[], [1], [1], [1], [1]] },
    textTrace: { trace: [['a'], [1], [1], [1], [1]] }, hugeTrace: { trace: [Array(5000).fill(1), [1], [1], [1], [1]] }, ts: { ts: 'now' },
  })) assert.equal(normalizeRival({ ...copy(), ...change }), null, name);
  for (const bad of [null, undefined, 5, 'x', []]) assert.equal(normalizeRival(bad), null);
  const cheat = normalizeRival({ ...copy(), tag: '<script>', skills: [900, 1, 1, 1, 1] });
  assert.equal(cheat.tag, 'SCR');
  assert.equal(cheat.skills[0], 100);
  assert.equal(cheat.trace[0].at(-1), 100);
});

test('house bot: a new line starts with a fair bot, the same way for the same numbers', () => {
  for (const arena of [ARENA, PORTRAIT]) {
    let fair = 0;
    for (let i = 0; i < 12; i++) {
      const numbers = () => { const rng = mulberry32(i); return () => Math.floor(rng() * 2 ** 32); };
      const seed = fairSeed(numbers(), arena);
      assert.equal(seed, fairSeed(numbers(), arena));
      const m = ceilingOf(houseRival(seed, arena).skills);
      if (m >= FAIR_HOUSE.min && m <= FAIR_HOUSE.max) fair += 1;
    }
    assert.ok(fair >= 11, `${fair} of 12`);
  }
  let asked = 0;
  assert.equal(typeof fairSeed(() => { asked += 1; return 7; }, ARENA, 3), 'number');
  assert.ok(asked <= 3, 'it never tries for long');
});

test('lead: a change is called out when it is clear or has lasted, and not too often', () => {
  const l = createLead();
  assert.equal(updateLead(l, -300, 0), 0, 'the first lead is not an overtake');
  assert.equal(l.lead, -1);
  assert.equal(updateLead(l, LEAD.margin, 1), 0);
  assert.equal(l.lead, -1, 'level is no new leader');
  assert.equal(updateLead(l, 40, 1.1), 0, 'a small lead has to last');
  assert.equal(l.lead, 1, 'the arrow turns at once');
  assert.equal(updateLead(l, 40, 1.1 + LEAD.hold + 0.01), 1);
  assert.equal(updateLead(l, 40, 2), 0, 'only once');
  assert.equal(updateLead(l, -200, 2.2), 0, 'not again within three seconds');
  assert.equal(updateLead(l, -200, 1.72 + LEAD.every), -1);
  assert.equal(updateLead(l, LEAD.sure + 1, 9), 1, 'a clear lead counts at once');
  assert.equal(updateLead(l, -30, 13), 0);
  assert.equal(updateLead(l, 30, 13.2), 0, 'a lead that was given back at once is no news');
  assert.equal(updateLead(l, 30, 14), 0);
});

test('daily rival: the best daily run of the day, also one from before climbs were recorded', () => {
  const day = '2027-01-09';
  const { rival: a } = record(3, 0.3, { tag: 'LOW' });
  const { rival: b } = record(3, 0.8, { tag: 'TOP' });
  const row = (id, r, over = {}) => ({ id, tag: r.tag, skills: r.skills, trace: r.trace, ts: T0, daily: day, ...over });
  const entries = mergeEntries([], [
    row('low', a), row('top', b),
    row('noTrace', b, { skills: [100, 100, 100, 100, 99], trace: undefined }),
    row('guest', b, { skills: [100, 100, 100, 100, 98], guest: true }),
    row('yesterday', b, { skills: [100, 100, 100, 100, 97], daily: '2027-01-08' }),
  ]);
  const map = new Map();
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
  saveEntries(storage, entries);
  const got = dailyRival(loadEntries(storage), day, { seed: 3, arena: ARENA });
  assert.equal(got.tag, 'TOP');
  assert.deepEqual(got.skills, [100, 100, 100, 100, 99], 'the run without a trace is the best one, so it is the one to beat');
  assert.equal(got.house, false);
  assert.equal(got.ts, T0);
  assert.equal(rivalAltitude(got, DRILLS.length, 0), ceilingOf(got.skills));
  const best = dailyRival(entries.filter((e) => e.id !== 'noTrace'), day, { seed: 3, arena: ARENA });
  assert.deepEqual([best.skills, best.trace], [b.skills, b.trace]);
  assert.equal(dailyRival(entries, '2027-01-10', { seed: 3, arena: ARENA }), null);
  assert.equal('trace' in mergeEntries([], [row('n', a, { daily: undefined })])[0], false, 'normal runs are stored without a trace');
});

test('duel: higher ceiling wins, a tie goes to the rival, skills are counted one by one', () => {
  const rival = rivalFromScores({ tag: 'KAI', skills: [50, 50, 50, 50, 50], seed: 1, arena: ARENA });
  assert.deepEqual(compareRun([60, 40, 50, 70, 49], rival), { win: true, margin: 19 * 20, taken: ['player', 'rival', 'tie', 'player', 'rival'], playerSkills: 2, rivalSkills: 2 });
  assert.deepEqual(compareRun([50, 50, 50, 50, 50], rival), { win: false, margin: 0, taken: ['tie', 'tie', 'tie', 'tie', 'tie'], playerSkills: 0, rivalSkills: 0 });
  const lost = compareRun([51, 51, 51, 51, 35], rival);
  assert.equal(lost.win, false);
  assert.equal(lost.margin, -11 * 20, 'behind is negative');
  assert.equal(lost.playerSkills, 4);
});
