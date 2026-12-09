import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DAILY_SALT, isDayKey, dailySeed, chooseSeed } from '../src/daily.js';
import { seedFromString } from '../src/rng.js';
import { ARENA, PORTRAIT, drillLayouts } from './helpers.mjs';

test('daily: only real YYYY-MM-DD dates count as day keys', () => {
  for (const ok of ['2026-12-09', '2028-02-29', '2027-01-01', '1999-12-31']) assert.equal(isDayKey(ok), true, ok);
  for (const bad of ['2026-02-30', '2027-02-29', '2026-13-01', '2026-00-10', '2026-12-00', '26-12-09', '2026-1-9',
    '', null, undefined, 20261209, '20261209', ' 2026-12-09', '2026-12-09 ', '2026/12/09', '2026-12-09T00:00']) {
    assert.equal(isDayKey(bad), false, String(bad));
  }
});

test('daily: the seed of a date never changes', () => {
  // Pinned on purpose: a different value means everybody's daily challenge changed.
  assert.equal(DAILY_SALT, 'skill-ceiling/daily/');
  assert.equal(dailySeed('2026-12-09'), 1831121849);
  assert.equal(dailySeed('2026-12-10'), 4196913223);
  assert.equal(dailySeed('2026-12-09'), dailySeed('2026-12-09'));
  const days = ['2026-12-09', '2026-12-10', '2026-12-11', '2027-12-09', '2026-11-09'];
  assert.equal(new Set(days.map(dailySeed)).size, days.length);
  for (const bad of ['2026-02-30', 'today', '', null]) assert.throws(() => dailySeed(bad), RangeError);
});

test('daily: a plain ?seed= with the date is not the daily challenge', () => {
  assert.notEqual(dailySeed('2026-12-09'), seedFromString('2026-12-09'));
});

test('daily: the seed is chosen in the right order', () => {
  const day = '2026-12-09';
  const base = { demo: false, urlSeed: null, bot: false, daily: false, day, random: 777 };
  const daily = { seed: dailySeed(day), daily: day };
  const random = { seed: 777, daily: null };
  assert.deepEqual(chooseSeed(base), random);
  assert.deepEqual(chooseSeed({ ...base, daily: true }), daily);
  assert.deepEqual(chooseSeed({ ...base, daily: true, demo: true }), random, 'the demo is never daily');
  assert.deepEqual(chooseSeed({ ...base, daily: true, demo: true, urlSeed: 'x' }), random, 'the demo ignores ?seed=');
  assert.deepEqual(chooseSeed({ ...base, daily: true, urlSeed: 'booth' }), { seed: seedFromString('booth'), daily: null });
  assert.deepEqual(chooseSeed({ ...base, urlSeed: 'booth', bot: true }), { seed: seedFromString('booth'), daily: null });
  assert.deepEqual(chooseSeed({ ...base, daily: true, bot: true }), random, 'a scripted-player run is not daily');
  assert.deepEqual(chooseSeed({ ...base, daily: true, urlSeed: '' }), daily, 'an empty ?seed= counts as none');
  assert.equal(chooseSeed({ ...base, random: -1 }).seed, 0xffffffff, 'the random seed is a 32-bit unsigned number');
});

test('daily: the same date gives the same five drills, another date does not', () => {
  for (const arena of [ARENA, PORTRAIT]) {
    const a = drillLayouts(dailySeed('2026-12-09'), 0.3, arena);
    const b = drillLayouts(dailySeed('2026-12-09'), 0.9, arena);
    assert.deepEqual(a, b);
    const c = drillLayouts(dailySeed('2026-12-10'), 0.3, arena);
    assert.notDeepEqual(a.track, c.track);
    assert.notDeepEqual(a.aware, c.aware);
  }
});
