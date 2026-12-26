import { test } from 'node:test';
import assert from 'node:assert/strict';

import { mulberry32 } from '../src/rng.js';
import { angDiff, dist } from '../src/util.js';
import * as react from '../src/drills/react.js';
import * as flick from '../src/drills/flick.js';
import * as track from '../src/drills/track.js';
import * as aware from '../src/drills/aware.js';
import * as timing from '../src/drills/timing.js';
import { ARENA, PORTRAIT, DT, runDrill } from './helpers.mjs';

const down = (x = 0, y = 0, extra = {}) => ({ type: 'down', x, y, ...extra });

// ---------- SNAP (reaction) ----------

test('react: points scale between the best and worst reaction time', () => {
  assert.equal(react.reactPoints(0.16), 100);
  assert.equal(react.reactPoints(0.1), 100);
  assert.equal(react.reactPoints(0.48), 0);
  assert.equal(react.reactPoints(0.9), 0);
  assert.equal(react.reactPoints(0.32), 50);
  assert.equal(react.reactPoints(null), 0);
});

test('react: a steady 250 ms responder finishes five trials with a fair score', () => {
  const s = react.create(mulberry32(11), ARENA);
  runDrill(react, s, (st) => (st.phase === 'go' && st.t - st.goAt >= 0.25 ? [down()] : []));
  assert.equal(s.done, true);
  assert.equal(s.results.length, 5);
  assert.ok(s.results.every((r) => r.outcome === 'hit'));
  const { score, stats } = react.score(s);
  assert.ok(stats.avgMs >= 250 && stats.avgMs <= 262, `avg ${stats.avgMs}`);
  assert.ok(score >= 66 && score <= 73, `score ${score}`);
});

test('react: pressing before the signal scores nothing for that trial', () => {
  const s = react.create(mulberry32(3), ARENA);
  react.step(s, DT);
  const ev = react.input(s, down());
  assert.equal(ev[0].type, 'miss');
  assert.equal(s.results[0].outcome, s.results[0].outcome === 'fake' ? 'fake' : 'early');
  assert.equal(s.results[0].points, 0);
  assert.equal(s.phase, 'feedback');
});

test('react: pressing on the fake signal is recorded as a fake', () => {
  let found = false;
  for (let seed = 1; seed < 40 && !found; seed++) {
    const s = react.create(mulberry32(seed), ARENA);
    if (s.decoyAt < 0) continue;
    while (!s.decoyOn && s.phase === 'wait') react.step(s, DT);
    assert.equal(s.decoyOn, true);
    react.input(s, down());
    assert.equal(s.results[0].outcome, 'fake');
    found = true;
  }
  assert.ok(found, 'no seed produced a fake signal');
});

test('react: a fake signal always ends well before the real one', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const s = react.create(mulberry32(seed), ARENA);
    if (s.decoyAt >= 0) assert.ok(s.decoyAt + s.cfg.decoyDur + 0.3 < s.waitFor);
    assert.ok(s.waitFor >= s.cfg.waitMin && s.waitFor <= s.cfg.waitMax);
  }
});

test('react: an impossibly fast press counts as a guess', () => {
  const s = react.create(mulberry32(5), ARENA);
  while (s.phase !== 'go') react.step(s, DT);
  react.step(s, 0.05);
  react.input(s, down());
  assert.equal(s.results[0].outcome, 'early');
});

test('react: no response times out and the drill still ends', () => {
  const s = react.create(mulberry32(8), ARENA);
  const { seconds } = runDrill(react, s);
  assert.equal(s.done, true);
  assert.ok(s.results.every((r) => r.outcome === 'slow'));
  assert.equal(react.score(s).score, 0);
  assert.ok(seconds < 20, `took ${seconds}s`);
  assert.equal(react.summary(s), 'No clean reactions');
});

test('react: the input lead time is added to the reaction time', () => {
  const a = react.create(mulberry32(21), ARENA);
  const b = react.create(mulberry32(21), ARENA);
  for (const s of [a, b]) {
    while (s.phase !== 'go') react.step(s, DT);
    for (let i = 0; i < 30; i++) react.step(s, DT);
  }
  react.input(a, down());
  react.input(b, down(0, 0, { lead: 0.004 }));
  assert.ok(Math.abs(b.results[0].rt - a.results[0].rt - 0.004) < 1e-9);
});

// ---------- FLICK (aim) ----------

test('flick: a hit scores, shrinks the next target and moves it far away', () => {
  const s = flick.create(mulberry32(1), ARENA);
  const first = { ...s.target };
  const ev = flick.input(s, down(first.x, first.y));
  assert.equal(ev[0].type, 'hit');
  assert.equal(s.hits, 1);
  assert.ok(s.target.r < first.r);
  assert.ok(dist(first.x, first.y, s.target.x, s.target.y) >= s.cfg.minJump);
});

test('flick: a miss costs half a hit and lets the target grow back', () => {
  const s = flick.create(mulberry32(2), ARENA);
  for (let i = 0; i < 4; i++) flick.input(s, down(s.target.x, s.target.y));
  const small = s.r;
  const far = { x: s.target.x > 0.8 ? 0.01 : 1.59, y: 0.01 };
  const ev = flick.input(s, down(far.x, far.y));
  assert.equal(ev[0].type, 'miss');
  assert.equal(s.misses, 1);
  assert.equal(s.streak, 0);
  assert.ok(s.r > small);
  assert.equal(flick.score(s).score, Math.round((100 * 3.5) / s.cfg.full));
});

test('flick: the edge of the target counts, just outside does not', () => {
  const s = flick.create(mulberry32(4), ARENA);
  const t = s.target;
  assert.equal(flick.input(s, down(t.x + t.r + 0.001, t.y))[0].type, 'miss');
  const t2 = s.target;
  assert.equal(flick.input(s, down(t2.x + t2.r - 0.001, t2.y))[0].type, 'hit');
});

test('flick: touch slop widens the hit area a little', () => {
  const s = flick.create(mulberry32(4), ARENA);
  const t = s.target;
  assert.equal(flick.input(s, down(t.x + t.r + 0.008, t.y, { slop: 0.012 }))[0].type, 'hit');
});

test('flick: targets always spawn fully inside the arena', () => {
  for (const arena of [ARENA, PORTRAIT]) {
    for (let seed = 1; seed <= 40; seed++) {
      const s = flick.create(mulberry32(seed), arena);
      for (let i = 0; i < 40; i++) {
        const t = s.target;
        assert.ok(t.x - t.r >= 0 && t.x + t.r <= arena.w, `x ${t.x}`);
        assert.ok(t.y - t.r >= 0 && t.y + t.r <= arena.h, `y ${t.y}`);
        flick.input(s, down(t.x, t.y));
      }
    }
  }
});

test('flick: an untouched target expires and the drill ends on time', () => {
  const s = flick.create(mulberry32(6), ARENA);
  const { events, seconds } = runDrill(flick, s);
  assert.ok(Math.abs(seconds - s.cfg.duration) < 0.05);
  assert.equal(s.expired, events.filter((e) => e.type === 'expire').length);
  assert.ok(s.expired >= 7);
  assert.equal(flick.score(s).score, 0);
  assert.deepEqual(flick.input(s, down(s.target.x, s.target.y)), []);
});

test('flick: radius never leaves its limits and the score is capped at 100', () => {
  const s = flick.create(mulberry32(7), ARENA);
  for (let i = 0; i < 60; i++) flick.input(s, down(s.target.x, s.target.y));
  assert.ok(Math.abs(s.r - s.cfg.rMin) < 1e-12);
  assert.equal(flick.score(s).score, 100);
  for (let i = 0; i < 60; i++) flick.input(s, down(-1, -1));
  assert.ok(Math.abs(s.r - s.cfg.r0) < 1e-12);
});

// ---------- TRACK (tracking) ----------

test('track: staying on the orb scores 100, never touching it scores 0', () => {
  const on = track.create(mulberry32(1), ARENA);
  runDrill(track, on, (s) => [{ type: 'move', x: s.orb.x, y: s.orb.y }]);
  assert.equal(track.score(on).score, 100);

  const off = track.create(mulberry32(1), ARENA);
  runDrill(track, off);
  assert.equal(track.score(off).score, 0);
  assert.equal(track.onTargetShare(off), 0);
});

test('track: the orb stays inside the arena and keeps shrinking', () => {
  for (const arena of [ARENA, PORTRAIT]) {
    for (let seed = 1; seed <= 25; seed++) {
      const s = track.create(mulberry32(seed), arena);
      let lastR = s.orb.r;
      while (!s.done) {
        track.step(s, DT);
        assert.ok(s.orb.x - s.orb.r >= 0 && s.orb.x + s.orb.r <= arena.w);
        assert.ok(s.orb.y - s.orb.r >= 0 && s.orb.y + s.orb.r <= arena.h);
        assert.ok(s.orb.r <= lastR + 1e-12);
        lastR = s.orb.r;
      }
      assert.ok(Math.abs(s.orb.r - s.cfg.r1) < 1e-6);
    }
  }
});

test('track: the orb never moves faster than a hand can follow', () => {
  const s = track.create(mulberry32(9), ARENA);
  let prev = { ...s.orb };
  let max = 0;
  while (!s.done) {
    track.step(s, DT);
    max = Math.max(max, dist(prev.x, prev.y, s.orb.x, s.orb.y) / DT);
    prev = { ...s.orb };
  }
  assert.ok(max < 2.6, `peak speed ${max.toFixed(2)} units/s`);
});

test('track: lifting a finger takes the pointer off the orb', () => {
  const s = track.create(mulberry32(2), ARENA);
  track.input(s, { type: 'move', x: s.orb.x, y: s.orb.y });
  const ev = track.step(s, DT);
  assert.equal(s.on, true);
  assert.equal(ev[0].type, 'lock');
  track.input(s, { type: 'up' });
  assert.equal(track.step(s, DT)[0].type, 'unlock');
  assert.equal(s.on, false);
});

test('track: the grace period is not counted', () => {
  const s = track.create(mulberry32(3), ARENA);
  while (s.t < s.cfg.grace - DT) track.step(s, DT);
  assert.equal(s.countTime, 0);
  runDrill(track, s, (st) => [{ type: 'move', x: st.orb.x, y: st.orb.y }]);
  assert.ok(track.onTargetShare(s) > 0.99);
});

test('track: half the time on target lands mid-scale', () => {
  const s = track.create(mulberry32(4), ARENA);
  runDrill(track, s, (st) => (Math.floor(st.t) % 2 === 0 ? [{ type: 'move', x: st.orb.x, y: st.orb.y }] : [{ type: 'up' }]));
  const sc = track.score(s);
  assert.ok(sc.stats.onTargetPct >= 40 && sc.stats.onTargetPct <= 60, `pct ${sc.stats.onTargetPct}`);
  assert.ok(sc.score >= 33 && sc.score <= 60, `score ${sc.score}`);
});

// ---------- RADAR (awareness) ----------

function pickAll(s, wanted) {
  return s.phase === 'pick'
    ? s.dots.filter((d) => d.marked === wanted && !d.picked).slice(0, 1).map((d) => down(d.x, d.y))
    : [];
}

test('aware: picking every lit dot scores 100', () => {
  const s = aware.create(mulberry32(1), ARENA);
  runDrill(aware, s, (st) => pickAll(st, true));
  assert.equal(s.correct, aware.totalMarked());
  assert.equal(s.wrong, 0);
  assert.equal(aware.score(s).score, 100);
});

test('aware: wrong picks score 0 and cost points', () => {
  const s = aware.create(mulberry32(1), ARENA);
  runDrill(aware, s, (st) => pickAll(st, false));
  assert.equal(s.correct, 0);
  assert.equal(s.wrong, aware.totalMarked());
  assert.equal(aware.score(s).score, 0);
  assert.equal(aware.summary(s), 'Found 0 of 8 · 8 wrong');
});

test('aware: the reveal says whether a round was full, partial or missed', () => {
  const s = aware.create(mulberry32(9), ARENA);
  assert.deepEqual(aware.AWARE_CFG.rounds, [[7, 2], [8, 3], [9, 3]]);
  assert.deepEqual(s.roundResults, []);
  const reveals = [];
  runDrill(aware, s, (st) => {
    if (st.phase === 'reveal' && reveals.length === st.round) reveals.push({ ...st.roundResults[st.round] });
    if (st.phase !== 'pick') assert.equal(st.roundResults.length, st.phase === 'reveal' ? st.round + 1 : st.round);
    if (st.phase !== 'pick') return [];
    if (st.round === 0) return pickAll(st, true);
    if (st.round === 1) return pickAll(st, st.picks < 1); // one right, two wrong
    return []; // no answer at all
  });
  const expected = [
    { outcome: 'full', need: 2, correct: 2, wrong: 0 },
    { outcome: 'partial', need: 3, correct: 1, wrong: 2 },
    { outcome: 'missed', need: 3, correct: 0, wrong: 0 },
  ];
  assert.deepEqual(s.roundResults, expected);
  assert.deepEqual(reveals, expected);
});

test('aware: each closed round sends one reveal event with the same result', () => {
  const s = aware.create(mulberry32(9), ARENA);
  const { events } = runDrill(aware, s, (st) => (st.round < 2 ? pickAll(st, true) : []));
  assert.deepEqual(events.filter((e) => e.type === 'reveal'), [
    { type: 'reveal', round: 0, outcome: 'full', need: 2, correct: 2 },
    { type: 'reveal', round: 1, outcome: 'full', need: 3, correct: 3 },
    { type: 'reveal', round: 2, outcome: 'missed', need: 3, correct: 0 },
  ]);
});

test('aware: a quick right answer is worth a little more than a slow one', () => {
  const play = (gap) => {
    const s = aware.create(mulberry32(5), ARENA);
    runDrill(aware, s, (st) => (st.phase === 'pick' && st.phaseT >= gap * (st.picks + 1) ? pickAll(st, true) : []));
    assert.equal(s.correct, 8, `gap ${gap}`);
    return aware.score(s).score;
  };
  const [quick, normal, slow] = [play(0.35), play(0.7), play(0.95)];
  assert.equal(quick, 100);
  assert.ok(quick > normal && normal > slow, `${quick} / ${normal} / ${slow}`);
  assert.ok(slow >= 85, 'all eight right is never worth less than 85');
  assert.equal(aware.pickValue(0), 1);
  assert.ok(Math.abs(aware.pickValue(9) - 0.85) < 1e-12);
});

test('aware: later rounds move faster', () => {
  const s = aware.create(mulberry32(5), ARENA);
  const speeds = [];
  while (!s.done) {
    if (s.phase === 'mark' && speeds.length === s.round) speeds.push(Math.hypot(s.dots[0].vx, s.dots[0].vy));
    aware.step(s, DT);
  }
  assert.ok(speeds[0] < speeds[1] && speeds[1] < speeds[2] && speeds[2] < 0.6, speeds.join(' '));
});

test('aware: rounds use the configured dot counts and end after the picks', () => {
  const s = aware.create(mulberry32(5), ARENA);
  const seen = [];
  let lastRound = -1;
  while (!s.done) {
    if (s.round !== lastRound) {
      lastRound = s.round;
      seen.push([s.dots.length, s.dots.filter((d) => d.marked).length]);
    }
    for (const e of pickAll(s, true)) aware.input(s, e);
    aware.step(s, DT);
  }
  assert.deepEqual(seen, aware.AWARE_CFG.rounds);
});

test('aware: input is ignored unless the dots have stopped', () => {
  const s = aware.create(mulberry32(2), ARENA);
  const d = s.dots[0];
  assert.deepEqual(aware.input(s, down(d.x, d.y)), []);
  while (s.phase !== 'shuffle') aware.step(s, DT);
  assert.deepEqual(aware.input(s, down(s.dots[0].x, s.dots[0].y)), []);
  assert.equal(s.picks, 0);
});

test('aware: a dot cannot be picked twice and empty space picks nothing', () => {
  const s = aware.create(mulberry32(3), ARENA);
  while (s.round < 1 || s.phase !== 'pick') {
    for (const e of s.round < 1 ? pickAll(s, true) : []) aware.input(s, e);
    aware.step(s, DT);
  }
  const d = s.dots.find((x) => x.marked);
  assert.equal(aware.input(s, down(d.x, d.y)).length, 1);
  assert.deepEqual(aware.input(s, down(d.x, d.y)), []);
  assert.deepEqual(aware.input(s, down(-5, -5)), []);
  assert.equal(s.picks, 1);
});

test('aware: dots stay inside the arena and never overlap when they stop', () => {
  for (const arena of [ARENA, PORTRAIT]) {
    for (let seed = 1; seed <= 30; seed++) {
      const s = aware.create(mulberry32(seed), arena);
      while (!s.done) {
        const wasShuffle = s.phase === 'shuffle';
        aware.step(s, DT);
        if (wasShuffle && s.phase === 'pick') {
          for (let i = 0; i < s.dots.length; i++) {
            const a = s.dots[i];
            assert.ok(a.x >= 0 && a.x <= arena.w && a.y >= 0 && a.y <= arena.h);
            for (let j = i + 1; j < s.dots.length; j++) {
              const b = s.dots[j];
              assert.ok(dist(a.x, a.y, b.x, b.y) >= s.cfg.r * 2, `overlap seed ${seed}`);
            }
          }
        }
        for (const e of pickAll(s, true)) aware.input(s, e);
      }
    }
  }
});

test('aware: nobody answering still ends the drill in bounded time', () => {
  const s = aware.create(mulberry32(4), ARENA);
  const { seconds } = runDrill(aware, s);
  assert.equal(s.done, true);
  assert.ok(seconds < 21, `took ${seconds}s`);
  assert.equal(aware.score(s).score, 0);
});

test('aware: progress only moves forward', () => {
  const s = aware.create(mulberry32(6), ARENA);
  let last = 0;
  while (!s.done) {
    for (const e of pickAll(s, true)) aware.input(s, e);
    aware.step(s, DT);
    const p = aware.progress(s);
    assert.ok(p >= 0 && p <= 1);
    if (s.phase !== 'reveal') {
      assert.ok(p >= last - 0.2, `progress jumped back ${last} -> ${p}`);
      last = p;
    }
  }
});

// ---------- SYNC (timing) ----------

test('timing: a press inside the window scores, reverses and moves the window ahead', () => {
  const s = timing.create(mulberry32(1), ARENA);
  while (Math.abs(angDiff(s.theta, s.phi)) > 0.02) timing.step(s, DT);
  const before = { dir: s.dir, omega: s.omega, hw: s.hw };
  const ev = timing.input(s, down());
  assert.equal(ev[0].type, 'hit');
  assert.equal(ev[0].perfect, true);
  assert.equal(s.dir, -before.dir);
  assert.ok(s.omega > before.omega);
  assert.ok(s.hw < before.hw);
  const ahead = s.dir * angDiff(s.phi, s.theta);
  assert.ok(ahead >= s.cfg.minGap - 1e-9 && ahead <= Math.PI + 1e-9, `ahead ${ahead}`);
  assert.ok(s.points > 0.9 && s.points <= 1);
});

test('timing: a press outside the window costs points and widens the window', () => {
  const s = timing.create(mulberry32(2), ARENA);
  while (Math.abs(angDiff(s.theta, s.phi)) > 0.02) timing.step(s, DT);
  timing.input(s, down());
  const pts = s.points;
  const hw = s.hw;
  const ev = timing.input(s, down()); // the new window is far away
  assert.equal(ev[0].type, 'miss');
  assert.ok(Math.abs(s.points - (pts - s.cfg.missCost)) < 1e-9);
  assert.ok(s.hw > hw);
  for (let i = 0; i < 20; i++) timing.input(s, down());
  assert.equal(s.points, 0);
  assert.ok(Math.abs(s.hw - s.cfg.hw0) < 1e-9);
});

test('timing: an edge hit earns the base points, the center earns full points', () => {
  const s = timing.create(mulberry32(3), ARENA);
  s.theta = s.phi - s.hw * 0.999;
  timing.input(s, down());
  assert.ok(Math.abs(s.points - s.cfg.hitBase) < 0.01);
  assert.equal(s.perfects, 0);
});

test('timing: mashing the button does not pay', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const s = timing.create(mulberry32(seed), ARENA);
    let next = 0;
    runDrill(timing, s, (st) => {
      if (st.t >= next) {
        next += 0.1;
        return [down()];
      }
      return [];
    });
    assert.ok(timing.score(s).score <= 25, `seed ${seed} scored ${timing.score(s).score}`);
  }
});

test('timing: a precise player reaches full marks and limits hold', () => {
  const s = timing.create(mulberry32(4), ARENA);
  runDrill(timing, s, (st) => (Math.abs(angDiff(st.theta, st.phi)) < 0.03 ? [down()] : []));
  assert.equal(timing.score(s).score, 100);
  assert.ok(s.omega <= s.cfg.omegaMax + 1e-9);
  assert.ok(s.hw >= s.cfg.hwMin - 1e-9);
  assert.ok(Math.abs(s.t - s.cfg.duration) < 0.05);
});

// ---------- all drills ----------

test('every drill is deterministic for a given seed', () => {
  const mods = { react, flick, track, aware, timing };
  for (const [name, mod] of Object.entries(mods)) {
    const snap = (seed) => {
      const s = mod.create(mulberry32(seed), ARENA);
      let next = 0.37;
      runDrill(mod, s, (st) => {
        if (st.t >= next) {
          next += 0.37;
          return [down(0.8, 0.5)];
        }
        return [];
      });
      return JSON.stringify(mod.score(s));
    };
    assert.equal(snap(77), snap(77), name);
  }
});

test('every drill has a running score that starts at 0 and ends on the final score', () => {
  const plays = {
    react: [react, (s) => (s.phase === 'go' && s.t - s.goAt >= 0.3 ? [down()] : [])],
    flick: [flick, (s) => (s.t - s.target.born > 0.6 ? [down(s.target.x, s.target.y)] : [])],
    track: [track, (s) => (s.t < 8 ? [{ type: 'move', x: s.orb.x, y: s.orb.y }] : [{ type: 'up' }])],
    aware: [aware, (s) => pickAll(s, s.round < 2)],
    timing: [timing, (s) => (s.t < 7 && Math.abs(angDiff(s.theta, s.phi)) < 0.08 ? [down()] : [])],
  };
  for (const [name, [mod, play]] of Object.entries(plays)) {
    const s = mod.create(mulberry32(3), ARENA);
    assert.equal(mod.running(s), 0, name);
    runDrill(mod, s, (st) => {
      const v = mod.running(st);
      assert.ok(v >= 0 && v <= 100, `${name}: ${v}`);
      return play(st);
    });
    const { score } = mod.score(s);
    assert.ok(score > 20 && score < 100, `${name}: ${score}`);
    assert.ok(Math.abs(mod.running(s) - score) <= 0.6, `${name}: running ${mod.running(s)}, final ${score}`);
  }
});

test('track: the running score never falls, even when the pointer leaves the orb', () => {
  const s = track.create(mulberry32(8), ARENA);
  let last = 0;
  runDrill(track, s, (st) => {
    assert.ok(track.running(st) >= last);
    last = track.running(st);
    return Math.floor(st.t * 2) % 2 ? [{ type: 'up' }] : [{ type: 'move', x: st.orb.x, y: st.orb.y }];
  });
  assert.ok(last > 20);
});

test('every drill reports scores from 0 to 100 and a text summary', () => {
  const mods = [react, flick, track, aware, timing];
  for (const mod of mods) {
    const s = mod.create(mulberry32(1), ARENA);
    runDrill(mod, s);
    const r = mod.score(s);
    assert.ok(Number.isInteger(r.score) && r.score >= 0 && r.score <= 100);
    assert.equal(typeof mod.summary(s), 'string');
    assert.equal(mod.progress(s), 1);
  }
});
