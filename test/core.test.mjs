import { test } from 'node:test';
import assert from 'node:assert/strict';

import { angDiff, clamp, lerp, makeArena, leadOf, TAU } from '../src/util.js';
import { mulberry32, randInt, randRange, seedFromString } from '../src/rng.js';
import {
  SKILLS, MAX_CEILING, RANKS, PAR, ARCHETYPES, ceilingOf, altitudeOf, cleanScores, cleanTrace, rankFor, ranksCrossed, archetypeFor, coachNote, formatMeters,
} from '../src/scoring.js';
import { DRILLS, createRun, stepRun, inputRun, drillProgress, drillSeed, liveScores, liveCeiling } from '../src/run.js';
import { normalizeEntry } from '../src/leaderboard.js';
import { createBot } from '../src/bot.js';
import { ARENA, PORTRAIT, DT, playRun, drillLayouts } from './helpers.mjs';

// ---------- util and rng ----------

test('util: clamp, lerp and angle difference', () => {
  assert.equal(clamp(2), 1);
  assert.equal(clamp(-1), 0);
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(lerp(10, 20, 0.25), 12.5);
  assert.ok(Math.abs(angDiff(0.1, TAU - 0.1) - 0.2) < 1e-9);
  assert.ok(Math.abs(angDiff(TAU - 0.1, 0.1) + 0.2) < 1e-9);
  assert.ok(Math.abs(angDiff(50 * TAU + 1, 1)) < 1e-9);
  assert.ok(Math.abs(Math.abs(angDiff(Math.PI, 0)) - Math.PI) < 1e-9);
});

test('util: the arena keeps its short side at 1 and caps extreme shapes', () => {
  assert.deepEqual(makeArena(1920, 1080), { w: 1.6, h: 1 });
  assert.deepEqual(makeArena(1000, 1000), { w: 1, h: 1 });
  assert.deepEqual(makeArena(390, 844), { w: 1, h: 1.6 });
  const a = makeArena(1200, 900);
  assert.ok(Math.abs(a.w - 4 / 3) < 1e-9 && a.h === 1);
  assert.deepEqual(makeArena(0, 0), { w: 1, h: 1 });
});

test('util: input lead time is limited', () => {
  assert.equal(leadOf({}), 0);
  assert.equal(leadOf({ lead: -1 }), 0);
  assert.equal(leadOf({ lead: 0.01 }), 0.01);
  assert.equal(leadOf({ lead: 3 }), 0.05);
});

test('rng: same seed gives the same sequence, values stay in range', () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  const c = mulberry32(43);
  const seqA = Array.from({ length: 50 }, () => a());
  const seqB = Array.from({ length: 50 }, () => b());
  const seqC = Array.from({ length: 50 }, () => c());
  assert.deepEqual(seqA, seqB);
  assert.notDeepEqual(seqA, seqC);
  assert.ok(seqA.every((v) => v >= 0 && v < 1));
  const r = mulberry32(1);
  for (let i = 0; i < 500; i++) {
    const v = randRange(r, 2, 3);
    assert.ok(v >= 2 && v < 3);
    const n = randInt(r, 1, 6);
    assert.ok(Number.isInteger(n) && n >= 1 && n <= 6);
  }
  assert.equal(seedFromString('booth'), seedFromString('booth'));
  assert.notEqual(seedFromString('booth'), seedFromString('Booth'));
});

test('rng: output is roughly uniform', () => {
  const r = mulberry32(2026);
  const buckets = new Array(10).fill(0);
  for (let i = 0; i < 20000; i++) buckets[Math.floor(r() * 10)] += 1;
  for (const b of buckets) assert.ok(b > 1800 && b < 2200, `bucket ${b}`);
});

// ---------- scoring ----------

test('scoring: the ceiling is 20 m per point, 10,000 m at most', () => {
  assert.equal(MAX_CEILING, 10000);
  assert.equal(ceilingOf([100, 100, 100, 100, 100]), 10000);
  assert.equal(ceilingOf([0, 0, 0, 0, 0]), 0);
  assert.equal(ceilingOf([70, 64, 71, 83, 65]), 7060);
});

test('scoring: bad input is cleaned, never trusted', () => {
  assert.deepEqual(cleanScores([120, -5, NaN, '80', 49.6]), [100, 0, 0, 0, 50]);
  assert.deepEqual(cleanScores(null), [0, 0, 0, 0, 0]);
  assert.deepEqual(cleanScores([50]), [50, 0, 0, 0, 0]);
  assert.equal(cleanScores([1, 2, 3, 4, 5, 6, 7]).length, SKILLS.length);
  assert.equal(ceilingOf([1000, 1000, 1000, 1000, 1000]), 10000);
});

test('scoring: rank boundaries', () => {
  assert.equal(rankFor(0).name, 'Ground Fog');
  assert.equal(rankFor(1999).name, 'Ground Fog');
  assert.equal(rankFor(2000).name, 'Low Stratus');
  assert.equal(rankFor(6499).name, 'Altocumulus');
  assert.equal(rankFor(6500).name, 'Cirrus');
  assert.equal(rankFor(10000).name, 'Stratosphere');
  assert.equal(rankFor(10000).nextName, null);
  assert.equal(rankFor(10000).toNext, 0);
  const r = rankFor(7060);
  assert.equal(r.nextName, 'Jet Stream');
  assert.equal(r.toNext, 940);
  for (let i = 1; i < RANKS.length; i++) assert.ok(RANKS[i].min > RANKS[i - 1].min);
});

test('scoring: the player type follows the strongest skill', () => {
  assert.equal(archetypeFor([90, 40, 40, 40, 40]).id, 'react');
  assert.equal(archetypeFor([40, 90, 40, 40, 40]).title, 'The Sharpshooter');
  assert.equal(archetypeFor([40, 40, 90, 40, 40]).id, 'track');
  assert.equal(archetypeFor([40, 40, 40, 90, 40]).title, 'The Shot-Caller');
  assert.equal(archetypeFor([40, 40, 40, 40, 90]).id, 'timing');
  assert.equal(archetypeFor([80, 78, 82, 75, 79]).id, 'flex');
  assert.equal(archetypeFor([10, 5, 0, 20, 3]).id, 'rookie');
  for (const t of [[0, 0, 0, 0, 0], [100, 100, 100, 100, 100], [50, 60, 70, 80, 90]]) {
    const a = archetypeFor(t);
    assert.ok(a.title.length > 3 && a.line.length > 5);
  }
});

test('scoring: crossed rank lines are reported once, lowest first, only on the way up', () => {
  assert.deepEqual(ranksCrossed(1999, 2000), [{ index: 1, name: 'Low Stratus', min: 2000 }]);
  assert.deepEqual(ranksCrossed(2000, 3499), [], 'the line you stand on is not crossed again');
  assert.deepEqual(ranksCrossed(0, 5000).map((r) => r.name), ['Low Stratus', 'Cumulus', 'Altocumulus']);
  assert.deepEqual(ranksCrossed(8800, 10000).map((r) => r.index), [6]);
  assert.deepEqual(ranksCrossed(5200, 1000), []);
  assert.deepEqual(ranksCrossed(0, 0), []);
  // The names agree with rankFor on both sides of every line.
  for (const r of ranksCrossed(0, 10000)) assert.equal(rankFor(r.min).name, r.name);
});

test('scoring: a type is measured against PAR, not by the raw number', () => {
  assert.equal(PAR.length, SKILLS.length);
  assert.ok(Object.isFrozen(PAR));
  // Reaction is the lowest number here and still the best result: 11 above par.
  assert.equal(archetypeFor([52, 47, 53, 54, 46]).id, 'react');
  assert.equal(archetypeFor([62, 63, 66, 64, 90]).id, 'timing');
  for (let i = 0; i < 5; i++) {
    const above = PAR.map((p, k) => (k === i ? p + 20 : p - 5));
    assert.equal(archetypeFor(above).id, SKILLS[i].id);
  }
});

test('scoring: every pair of skills has its own type', () => {
  const titles = new Set();
  for (let a = 0; a < 5; a++) {
    for (let b = a + 1; b < 5; b++) {
      const t = archetypeFor(PAR.map((p, k) => (k === a || k === b ? p + 15 + (k === b ? 2 : 0) : p - 10)));
      assert.equal(t.id, `${SKILLS[a].id}+${SKILLS[b].id}`);
      titles.add(t.title);
    }
  }
  assert.equal(titles.size, 10);
  // A clear leader stays a one-skill type, and so does a leader with two followers.
  assert.equal(archetypeFor(PAR.map((p, k) => p + [30, 12, 0, 0, 0][k])).id, 'react');
  assert.equal(archetypeFor(PAR.map((p, k) => p + [30, 25, 24, 0, 0][k])).id, 'react');
});

test('scoring: close calls use the unrounded distance', () => {
  // Rounded, both are 20 above par. Unrounded, the second one is ahead.
  const s = PAR.map((p) => p - 30);
  s[1] = PAR[1] + 19.6;
  s[3] = PAR[3] + 20.4;
  s[2] = PAR[2] + 12;
  assert.equal(archetypeFor(s).id, 'flick+aware');
  s[2] = PAR[2] + 19.5; // now three are close, so the best one alone names the type
  assert.equal(archetypeFor(s).id, 'aware');
});

test('scoring: every type has an original title that fits the stored entry, and a short line', () => {
  const all = Object.values(ARCHETYPES);
  assert.equal(all.length, 17);
  assert.equal(new Set(all.map((a) => a.title)).size, all.length);
  for (const { title, line } of all) {
    assert.ok(title.startsWith('The ') && line.length <= 44, title);
    assert.equal(normalizeEntry({ id: 'x', tag: 'A', skills: [1, 2, 3, 4, 5], ts: 1, archetype: title }).archetype, title);
    assert.ok(!/[\u2013\u2014]/.test(title + line), 'no long dashes');
  }
});

// The numbers in this test come from the scripted player, not from people.
test('scoring: PAR is what a middling scripted player gets', () => {
  const sum = [0, 0, 0, 0, 0];
  for (let i = 1; i <= 160; i++) playRun(i * 613, 0.55, i % 2 ? ARENA : PORTRAIT).run.scores.forEach((v, k) => { sum[k] += v / 160; });
  sum.forEach((v, k) => assert.ok(Math.abs(v - PAR[k]) < 5, `${SKILLS[k].id}: ${v.toFixed(1)} against PAR ${PAR[k]}`));
});

test('scoring: 300 different players do not all get the same type', () => {
  for (const first of [1, 50000]) {
    const seen = {};
    for (let i = 0; i < 300; i++) {
      const { title } = archetypeFor(playRun(first + i * 97, 0.2 + (0.75 * i) / 299).run.scores);
      seen[title] = (seen[title] || 0) + 1;
    }
    const shares = Object.values(seen).map((n) => n / 300);
    assert.ok(shares.length >= 6, `only ${shares.length} types`);
    assert.ok(Math.max(...shares) <= 0.4, JSON.stringify(seen));
  }
});

test('scoring: a very good player ends near the top of FLICK, TRACK and SYNC, not on the cap', () => {
  const sum = [0, 0, 0, 0, 0];
  for (let i = 1; i <= 80; i++) playRun(i * 7919, 0.9).run.scores.forEach((v, k) => { sum[k] += v / 80; });
  for (const k of [1, 2, 4]) assert.ok(sum[k] >= 84 && sum[k] <= 95, `${SKILLS[k].id} averages ${sum[k].toFixed(1)}`);
});

test('scoring: the note never names the skill that gave the player type', () => {
  assert.match(coachNote([58, 60, 67, 60, 60]), /^Awareness/, 'SNAP is the lowest number here, but well above par');
  assert.equal(archetypeFor([58, 60, 62, 40, 60]).id, 'react');
  for (let i = 1; i <= 60; i++) {
    const { scores } = playRun(i * 31, 0.2 + i / 80).run;
    const { id } = archetypeFor(scores);
    if (['flex', 'rookie'].includes(id)) continue;
    const word = coachNote(scores).split(' ')[0];
    const named = id.split('+').map((k) => SKILLS.find((s) => s.id === k).label);
    assert.ok(!named.includes(word), `${id} and "${word}" from ${scores}`);
  }
});

test('scoring: a recorded trace is checked and always ends on the real score', () => {
  assert.deepEqual(cleanTrace([[0, 10.04, 99], [0, 5], [7], [0, 250, -3, 1], [0]], [50, 5, 7, 20, 0]), [[0, 10, 50], [0, 5], [7], [0, 100, 0, 20], [0]]);
  for (const bad of [null, [], [[1], [1], [1], [1]], [[1], [1], [1], [1], []], [[1], [1], [1], [1], [NaN]], [[1], [1], [1], [1], 'x']]) assert.equal(cleanTrace(bad, [1, 1, 1, 1, 1]), null);
});

test('scoring: the coach note names the weakest skill', () => {
  assert.match(coachNote([20, 80, 80, 80, 80]), /^Reaction/);
  assert.match(coachNote([80, 80, 80, 80, 20]), /^Timing/);
  assert.match(coachNote([80, 80, 10, 80, 20]), /^Tracking/);
  assert.match(coachNote([95, 90, 99, 88, 91]), /^Nothing to fix/);
});

test('scoring: meters are formatted the same everywhere', () => {
  assert.equal(formatMeters(0), '0 m');
  assert.equal(formatMeters(940), '940 m');
  assert.equal(formatMeters(7060), '7,060 m');
  assert.equal(formatMeters(10000), '10,000 m');
  assert.equal(formatMeters(-3), '0 m');
});

// ---------- run ----------

test('run: five drills in order, each with a name, a hint and a module', () => {
  assert.deepEqual(DRILLS.map((d) => d.id), SKILLS.map((s) => s.id));
  for (const d of DRILLS) {
    assert.ok(d.name && d.hint && d.control && d.skill);
    for (const fn of ['create', 'step', 'input', 'score', 'progress', 'summary']) assert.equal(typeof d.mod[fn], 'function');
  }
});

test('run: phases go intro, drill, outro for every drill, then done', () => {
  const { run, events } = playRun(123, 0.85);
  assert.equal(run.done, true);
  assert.equal(run.phase, 'done');
  assert.equal(run.scores.length, 5);
  assert.equal(run.summaries.length, 5);
  const flow = events.filter((e) => ['drillStart', 'drillEnd', 'intro', 'runEnd'].includes(e.type)).map((e) => e.type);
  const expected = [];
  for (let i = 0; i < 5; i++) expected.push('drillStart', 'drillEnd', i < 4 ? 'intro' : 'runEnd');
  assert.deepEqual(flow, expected);
});

test('run: a session fits a booth (60 to 120 seconds) for any player', () => {
  for (const skill of [null, 0, 0.5, 1]) {
    for (const arena of [ARENA, PORTRAIT]) {
      for (let seed = 1; seed <= 5; seed++) {
        const { seconds } = playRun(seed * 101, skill, arena);
        assert.ok(seconds >= 60 && seconds <= 120, `skill ${skill} seed ${seed}: ${seconds.toFixed(1)}s`);
      }
    }
  }
});

test('run: the same seed and the same inputs give the same result', () => {
  const a = playRun(555, 0.7);
  const b = playRun(555, 0.7);
  assert.deepEqual(a.run.scores, b.run.scores);
  assert.deepEqual(a.run.summaries, b.run.summaries);
  assert.equal(a.seconds, b.seconds);
  const c = playRun(556, 0.7);
  assert.notDeepEqual([a.run.scores, a.seconds], [c.run.scores, c.seconds]);
});

test('run: nobody playing scores zero everywhere', () => {
  const { run } = playRun(9, null);
  assert.deepEqual(run.scores, [0, 0, 0, 0, 0]);
  assert.equal(ceilingOf(run.scores), 0);
});

test('run: a sharper player climbs higher than a clumsy one', () => {
  let weak = 0;
  let mid = 0;
  let strong = 0;
  for (let seed = 1; seed <= 8; seed++) {
    weak += ceilingOf(playRun(seed * 31, 0.05).run.scores);
    mid += ceilingOf(playRun(seed * 31, 0.45).run.scores);
    strong += ceilingOf(playRun(seed * 31, 0.95).run.scores);
  }
  assert.ok(weak < mid && mid < strong, `${weak} / ${mid} / ${strong}`);
  assert.ok(strong / 8 > 8000, `strong average ${strong / 8}`);
});

test('run: the live score follows the drill and meets the final score at its end', () => {
  for (const [seed, skill] of [[3, 0.3], [4, 0.6], [5, 0.95], [6, null]]) {
    const run = createRun(seed, ARENA);
    const bot = skill == null ? null : createBot(mulberry32(seed), skill);
    assert.deepEqual(liveScores(run), []);
    assert.equal(liveCeiling(run), 0);
    let last = 0;
    while (!run.done) {
      if (bot && run.phase === 'drill') for (const e of bot.act(run.drill, DT)) inputRun(run, e);
      const wasDrill = run.phase === 'drill';
      stepRun(run, DT);
      const live = liveScores(run);
      assert.ok(live.length <= 5 && live.every((v) => Number.isFinite(v) && v >= 0 && v <= 100));
      const now = liveCeiling(run);
      if (run.phase === 'drill') {
        assert.equal(live.length, run.scores.length + 1);
        if (run.drill.id === 'track' || run.drill.id === 'react') assert.ok(now >= last - 1e-9, `${run.drill.id} fell`);
      } else {
        assert.deepEqual(live, run.scores);
        assert.equal(now, ceilingOf(run.scores));
        if (wasDrill && run.scores.length === 3) assert.ok(Math.abs(now - last) < 25, `TRACK ends ${Math.abs(now - last).toFixed(1)} m from the live value`);
      }
      last = now;
    }
  }
});

test('run: a rank line crossed live is still crossed after the score is rounded', () => {
  for (let v = 0; v <= 100; v += 0.1) {
    const live = altitudeOf([100, 75, v]);
    const final = ceilingOf([100, 75, v]);
    assert.ok(ranksCrossed(0, final).length >= ranksCrossed(0, live).length, `at ${v}`);
  }
});

test('run: input outside a drill is ignored, progress stays in range', () => {
  const run = createRun(1, ARENA);
  assert.deepEqual(inputRun(run, { type: 'down', x: 0.5, y: 0.5 }), []);
  assert.equal(drillProgress(run), 0);
  let sawDrill = false;
  while (!run.done) {
    stepRun(run, DT);
    const p = drillProgress(run);
    assert.ok(p >= 0 && p <= 1);
    if (run.phase === 'drill') sawDrill = true;
  }
  assert.ok(sawDrill);
  assert.deepEqual(inputRun(run, { type: 'down', x: 0.5, y: 0.5 }), []);
  assert.deepEqual(stepRun(run, DT), []);
});

test('run: large and tiny time steps both finish cleanly', () => {
  for (const dt of [1 / 30, 1 / 240, 0.1]) {
    const run = createRun(77, ARENA);
    let t = 0;
    while (!run.done && t < 300) {
      stepRun(run, dt);
      t += dt;
    }
    assert.equal(run.done, true, `dt ${dt}`);
    assert.equal(run.scores.length, 5);
  }
});

test('run: one seed gives every player the same drills, however they play', () => {
  for (const seed of [42, 9001]) {
    const weak = drillLayouts(seed, 0.1);
    const strong = drillLayouts(seed, 0.95);
    const idle = drillLayouts(seed, null);
    for (const other of [strong, idle]) {
      assert.deepEqual(other.react, weak.react, `seed ${seed}: SNAP`);
      assert.deepEqual(other.flick, weak.flick, `seed ${seed}: FLICK targets`);
      assert.deepEqual(other.track, weak.track, `seed ${seed}: TRACK path`);
      assert.deepEqual(other.aware, weak.aware, `seed ${seed}: RADAR dots`);
      assert.deepEqual(other.timing, weak.timing, `seed ${seed}: SYNC ring`);
    }
    assert.equal(weak.react.length, 5);
    assert.equal(weak.flick.length, 8);
    assert.equal(weak.aware.length, 3);
  }
});

test('run: each drill gets its own seed, taken only from the run seed', () => {
  for (const seed of [0, 1, 42, 0xffffffff]) {
    const seeds = DRILLS.map((_, i) => drillSeed(seed, i));
    assert.equal(new Set(seeds).size, DRILLS.length, `seed ${seed}`);
    assert.ok(seeds.every((s) => Number.isInteger(s) && s >= 0 && s <= 0xffffffff));
    assert.deepEqual(DRILLS.map((_, i) => drillSeed(seed, i)), seeds);
  }
  assert.notEqual(drillSeed(1, 0), drillSeed(2, 0));
});
