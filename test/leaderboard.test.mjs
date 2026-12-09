import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  SCORES_KEY, SETTINGS_KEY, MAX_ENTRIES, DEFAULT_TAG, REPLACEMENT_TAG,
  sanitizeTag, normalizeEntry, sortEntries, addEntry, rankOf, dayKey, entriesForDay, removeDay, dailyForDay, normalEntries,
  mergeEntries, toCSV, parseImport, makeId, loadEntries, saveEntries,
  sanitizeBooth, loadSettings, saveSettings,
} from '../src/leaderboard.js';

const memoryStorage = () => {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    map,
  };
};

const brokenStorage = () => ({
  getItem() { throw new Error('blocked'); },
  setItem() { throw new Error('quota'); },
});

const T0 = Date.UTC(2027, 0, 9, 10, 0, 0);
const entry = (over = {}) => ({ id: 'a1', tag: 'ACE', skills: [70, 60, 50, 40, 30], archetype: 'The Opener', ts: T0, ...over });

test('tag: letters and digits only, three at most, never empty', () => {
  assert.equal(sanitizeTag('ace'), 'ACE');
  assert.equal(sanitizeTag(' d.t! '), 'DT');
  assert.equal(sanitizeTag('longname'), 'LON');
  assert.equal(sanitizeTag('<b>'), 'B');
  assert.equal(sanitizeTag(''), DEFAULT_TAG);
  assert.equal(sanitizeTag(null), DEFAULT_TAG);
  assert.equal(sanitizeTag(undefined), DEFAULT_TAG);
  assert.equal(sanitizeTag('😀😀'), DEFAULT_TAG);
  assert.equal(sanitizeTag(7), '7');
});

test('tag: rude tags are replaced, and the result is stable', () => {
  assert.equal(sanitizeTag('ass'), REPLACEMENT_TAG);
  assert.equal(sanitizeTag('f.u.k'), REPLACEMENT_TAG);
  assert.equal(sanitizeTag(REPLACEMENT_TAG), REPLACEMENT_TAG);
  for (const t of ['ACE', 'DT', 'LON', 'B', DEFAULT_TAG, REPLACEMENT_TAG]) assert.equal(sanitizeTag(sanitizeTag(t)), t);
});

test('entry: the stored total is recomputed from the skills', () => {
  const e = normalizeEntry(entry({ score: 999999 }));
  assert.equal(e.score, 5000);
  assert.deepEqual(e.skills, [70, 60, 50, 40, 30]);
  assert.equal(e.tag, 'ACE');
});

test('entry: broken rows are rejected', () => {
  assert.equal(normalizeEntry(null), null);
  assert.equal(normalizeEntry('x'), null);
  assert.equal(normalizeEntry(entry({ ts: 'soon' })), null);
  assert.equal(normalizeEntry(entry({ ts: -1 })), null);
  assert.equal(normalizeEntry(entry({ skills: 'none' })), null);
  const e = normalizeEntry(entry({ archetype: '<img src=x onerror=1>', tag: '<script>' }));
  assert.ok(!/[<>=]/.test(e.archetype));
  assert.equal(e.tag, 'SCR');
});

test('board: highest first, earlier run wins a tie', () => {
  let list = [];
  list = addEntry(list, entry({ id: 'low', skills: [10, 10, 10, 10, 10] }));
  list = addEntry(list, entry({ id: 'late', ts: T0 + 5000 }));
  list = addEntry(list, entry({ id: 'early', ts: T0 + 1000 }));
  list = addEntry(list, entry({ id: 'top', skills: [100, 100, 100, 100, 100], ts: T0 + 9000 }));
  assert.deepEqual(list.map((e) => e.id), ['top', 'early', 'late', 'low']);
  assert.equal(rankOf(list, 'early'), 2);
  assert.equal(rankOf(list, 'missing'), 0);
});

test('board: adding the same id twice replaces it, bad entries change nothing', () => {
  let list = addEntry([], entry({ id: 'x', tag: 'ONE' }));
  list = addEntry(list, entry({ id: 'x', tag: 'TWO' }));
  assert.equal(list.length, 1);
  assert.equal(list[0].tag, 'TWO');
  assert.equal(addEntry(list, { nonsense: true }).length, 1);
});

test('board: the list is capped and keeps the best scores', () => {
  let list = [];
  for (let i = 0; i < 30; i++) list = addEntry(list, entry({ id: `e${i}`, skills: [i, i, i, i, i], ts: T0 + i }), 10);
  assert.equal(list.length, 10);
  assert.equal(list[0].score, 29 * 5 * 20);
  assert.equal(list[9].score, 20 * 5 * 20);
  assert.ok(MAX_ENTRIES >= 100);
});

test('board: addEntry does not change the list it was given', () => {
  const list = [normalizeEntry(entry())];
  const copy = JSON.stringify(list);
  addEntry(list, entry({ id: 'b2' }));
  sortEntries(list);
  assert.equal(JSON.stringify(list), copy);
});

test('day: the local calendar day follows the time-zone offset', () => {
  const lateUtc = Date.UTC(2027, 0, 9, 23, 30, 0);
  assert.equal(dayKey(lateUtc, 0), '2027-01-09');
  assert.equal(dayKey(lateUtc, -480), '2027-01-10'); // UTC+8
  assert.equal(dayKey(lateUtc, 480), '2027-01-09'); // UTC-8
  assert.equal(dayKey(Date.UTC(2027, 0, 9, 2, 0, 0), 480), '2027-01-08');
});

test('day: today shows only today, clearing today keeps other days', () => {
  const day = 86400000;
  const list = mergeEntries([], [
    entry({ id: 'today1' }), entry({ id: 'today2', ts: T0 + 3600000 }),
    entry({ id: 'yesterday', ts: T0 - day }), entry({ id: 'lastweek', ts: T0 - 7 * day }),
  ]);
  assert.deepEqual(entriesForDay(list, T0, 0).map((e) => e.id).sort(), ['today1', 'today2']);
  assert.deepEqual(removeDay(list, T0, 0).map((e) => e.id).sort(), ['lastweek', 'yesterday']);
  assert.equal(entriesForDay(list, T0 + 30 * day, 0).length, 0);
});

test('merge: duplicates collapse, invalid rows vanish', () => {
  const merged = mergeEntries([entry({ id: 'a' }), entry({ id: 'b' })], [entry({ id: 'b', tag: 'DUP' }), null, { id: 'c' }, entry({ id: 'd' })]);
  assert.deepEqual(merged.map((e) => e.id).sort(), ['a', 'b', 'd']);
  assert.equal(merged.find((e) => e.id === 'b').tag, 'ACE');
});

test('csv: header, ranks, and quoting', () => {
  const csv = toCSV([entry({ id: 'x', archetype: 'The Shot-Caller' }), entry({ id: 'y', skills: [100, 90, 80, 70, 60], tag: 'top' })]);
  const lines = csv.trim().split('\n');
  assert.equal(lines[0], 'rank,tag,ceiling_m,reaction,aim,tracking,awareness,timing,type,time_utc,daily');
  assert.equal(lines[1], `1,TOP,8000,100,90,80,70,60,The Opener,${new Date(T0).toISOString()},`);
  assert.match(lines[2], /^2,ACE,5000,70,60,50,40,30,The Shot-Caller,/);
  assert.equal(toCSV([]).trim().split('\n').length, 1);
});

test('import: accepts an array or an {entries} object, rejects junk', () => {
  const rows = [entry({ id: 'a' }), entry({ id: 'b', skills: [1, 2, 3, 4, 5] })];
  assert.equal(parseImport(JSON.stringify(rows)).length, 2);
  assert.equal(parseImport(JSON.stringify({ entries: rows, exported: 'x' })).length, 2);
  assert.throws(() => parseImport('not json'));
  assert.throws(() => parseImport('{"hello":1}'), /No score list/);
  assert.equal(parseImport('[1,2,{"id":"z"}]').length, 0);
});

test('id: ids are short strings and differ', () => {
  const a = makeId(T0, 0.123);
  const b = makeId(T0, 0.456);
  assert.equal(typeof a, 'string');
  assert.ok(a.length < 24);
  assert.notEqual(a, b);
});

test('storage: save then load returns the same board', () => {
  const st = memoryStorage();
  const list = mergeEntries([], [entry({ id: 'a' }), entry({ id: 'b', skills: [90, 90, 90, 90, 90] })]);
  assert.equal(saveEntries(st, list), true);
  assert.ok(st.map.has(SCORES_KEY));
  assert.deepEqual(loadEntries(st), list);
  assert.deepEqual(loadEntries(memoryStorage()), []);
});

test('storage: corrupt or blocked storage never throws', () => {
  const st = memoryStorage();
  st.setItem(SCORES_KEY, '{{{{');
  assert.deepEqual(loadEntries(st), []);
  st.setItem(SCORES_KEY, '"just a string"');
  assert.deepEqual(loadEntries(st), []);
  assert.deepEqual(loadEntries(brokenStorage()), []);
  assert.equal(saveEntries(brokenStorage(), []), false);
  assert.deepEqual(loadSettings(brokenStorage()), { booth: '', sound: true, attractSound: false, daily: false });
  assert.equal(saveSettings(brokenStorage(), {}), false);
});

test('storage: tampered scores are cleaned on load', () => {
  const st = memoryStorage();
  st.setItem(SCORES_KEY, JSON.stringify([{ id: 'hax', tag: 'lol', score: 99999999, skills: [500, 500, 500, 500, 500], ts: T0 }]));
  const [e] = loadEntries(st);
  assert.equal(e.score, 10000);
  assert.equal(e.tag, 'LOL');
});

test('settings: defaults, round trip and booth name cleaning', () => {
  const st = memoryStorage();
  assert.deepEqual(loadSettings(st), { booth: '', sound: true, attractSound: false, daily: false });
  saveSettings(st, { booth: '  <b>Main Stage</b>  ', sound: false, attractSound: true });
  assert.ok(st.map.has(SETTINGS_KEY));
  assert.deepEqual(loadSettings(st), { booth: 'bMain Stage/b', sound: false, attractSound: true, daily: false });
  assert.equal(sanitizeBooth('x'.repeat(100)).length, 40);
  assert.equal(sanitizeBooth(null), '');
  assert.equal(sanitizeBooth('Hall\u0007 B'), 'Hall B');
});

// ---------- daily challenge ----------

const DAY = 86400000;
const D1 = '2027-01-09'; // the local day of T0 at offset 0
const D0 = '2027-01-08';

test('daily: old entries without a date load exactly as before', () => {
  const e = normalizeEntry(entry());
  assert.deepEqual(e, { id: 'a1', tag: 'ACE', score: 5000, skills: [70, 60, 50, 40, 30], archetype: 'The Opener', ts: T0 });
  assert.equal('daily' in e, false);
});

test('daily: a valid date is kept, a broken one turns the run into a normal one', () => {
  assert.equal(normalizeEntry(entry({ daily: D1 })).daily, D1);
  for (const bad of ['yesterday', 42, '2026-02-30', '', null, { day: D1 }, `${D1} `]) {
    const e = normalizeEntry(entry({ daily: bad }));
    assert.ok(e, `entry with daily ${JSON.stringify(bad)} is kept`);
    assert.equal('daily' in e, false, JSON.stringify(bad));
  }
});

test('daily: daily runs get their own list, by their date, not by their time', () => {
  const list = mergeEntries([], [
    entry({ id: 'normal' }),
    entry({ id: 'dailyLow', daily: D1, skills: [10, 10, 10, 10, 10] }),
    entry({ id: 'dailyHigh', daily: D1, skills: [90, 90, 90, 90, 90], ts: T0 + 1000 }),
    // Started before midnight, saved after it: it belongs to the day it started.
    entry({ id: 'pastMidnight', daily: D0, ts: Date.UTC(2027, 0, 9, 0, 0, 30) }),
    entry({ id: 'oldDaily', daily: D0, ts: T0 - DAY }),
  ]);
  assert.deepEqual(entriesForDay(list, T0, 0).map((e) => e.id), ['normal']);
  assert.deepEqual(entriesForDay(list, T0 - DAY, 0).map((e) => e.id), []);
  assert.deepEqual(dailyForDay(list, D1).map((e) => e.id), ['dailyHigh', 'dailyLow']);
  assert.deepEqual(dailyForDay(list, D0).map((e) => e.id).sort(), ['oldDaily', 'pastMidnight']);
  assert.deepEqual(dailyForDay(list, '2030-01-01'), []);
  assert.deepEqual(normalEntries(list).map((e) => e.id), ['normal']);
});

test("daily: clearing today's scores clears today's daily runs too", () => {
  const list = mergeEntries([], [
    entry({ id: 'normal' }), entry({ id: 'daily', daily: D1 }),
    entry({ id: 'savedAfterMidnight', daily: D1, ts: T0 + DAY }),
    entry({ id: 'yesterdayNormal', ts: T0 - DAY }), entry({ id: 'yesterdayDaily', daily: D0, ts: T0 - DAY }),
  ]);
  assert.deepEqual(removeDay(list, T0, 0).map((e) => e.id).sort(), ['yesterdayDaily', 'yesterdayNormal']);
});

test('daily: the CSV marks daily runs in a last column', () => {
  const lines = toCSV([entry({ id: 'n' }), entry({ id: 'd', daily: D1, skills: [90, 90, 90, 90, 90] })]).trim().split('\n');
  assert.ok(lines[0].endsWith(',time_utc,daily'));
  assert.ok(lines[1].startsWith('1,ACE,9000,') && lines[1].endsWith(`,${D1}`), lines[1]);
  assert.ok(lines[2].endsWith(','), lines[2]);
  assert.equal(lines[2].split(',').length, lines[0].split(',').length);
});

test('daily: a mixed board survives a save and load, and old stored data still loads', () => {
  const st = memoryStorage();
  const list = mergeEntries([], [entry({ id: 'n' }), entry({ id: 'd', daily: D1 })]);
  saveEntries(st, list);
  assert.deepEqual(loadEntries(st), list);
  assert.equal(loadEntries(st).find((e) => e.id === 'd').daily, D1);
  // Written by the version before the daily challenge.
  st.setItem(SCORES_KEY, '[{"id":"mj3k-1x","tag":"ACE","score":5000,"skills":[70,60,50,40,30],"archetype":"The Opener","ts":1799488800000}]');
  const old = loadEntries(st);
  assert.deepEqual(old, [{ id: 'mj3k-1x', tag: 'ACE', score: 5000, skills: [70, 60, 50, 40, 30], archetype: 'The Opener', ts: 1799488800000 }]);
  assert.equal(normalEntries(old).length, 1);
});

test('daily: the switch is off by default and is stored with the settings', () => {
  const st = memoryStorage();
  assert.equal(loadSettings(st).daily, false);
  saveSettings(st, { booth: 'Hall', sound: true, attractSound: false, daily: true });
  assert.deepEqual(loadSettings(st), { booth: 'Hall', sound: true, attractSound: false, daily: true });
  saveSettings(st, { booth: 'Hall', daily: 'yes' });
  assert.equal(loadSettings(st).daily, false);
  st.setItem(SETTINGS_KEY, '{"booth":"Old","sound":false}'); // written by an older version
  assert.deepEqual(loadSettings(st), { booth: 'Old', sound: false, attractSound: false, daily: false });
  assert.equal(loadSettings(brokenStorage()).daily, false);
});
