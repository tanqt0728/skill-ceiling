import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  SCORES_KEY, SETTINGS_KEY, MAX_ENTRIES, DEFAULT_TAG, REPLACEMENT_TAG,
  sanitizeTag, normalizeEntry, sortEntries, addEntry, rankOf, dayKey, entriesForDay, removeDay, dailyForDay, normalEntries,
  mergeEntries, mergeImport, pruneEntries, toCSV, parseImport, makeId, loadEntries, saveEntries,
  sanitizeBooth, sanitizeCardBase, loadSettings, saveSettings, DEFAULT_SETTINGS, claimCode, dayTotals,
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
  assert.equal(lines[0], 'rank,tag,ceiling_m,reaction,aim,tracking,awareness,timing,type,time_utc,daily,guest,claim_code');
  assert.equal(lines[1], `1,TOP,8000,100,90,80,70,60,The Opener,${new Date(T0).toISOString()},,,${claimCode('y')}`);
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
  assert.deepEqual(loadSettings(brokenStorage()), DEFAULT_SETTINGS);
  assert.equal(saveSettings(brokenStorage(), {}), false);
});

test('storage: a score with an impossible date is dropped, also from an import', () => {
  // A Date ends at 8.64e15. One such row used to stop the game and the board at start-up.
  const rows = [entry(), ...[8.64e15, 8.64e15 + 1, 1e16, 1e300].map((ts, i) => entry({ id: `bad${i}`, ts }))];
  const st = memoryStorage();
  st.setItem(SCORES_KEY, JSON.stringify(rows));
  assert.deepEqual(loadEntries(st).map((e) => e.id), ['a1']);
  assert.deepEqual(parseImport(JSON.stringify(rows)).map((e) => e.id), ['a1']);
  assert.deepEqual(mergeImport([], rows).entries?.map((e) => e.id) ?? mergeImport([], rows).map((e) => e.id), ['a1']);
  for (const e of loadEntries(st)) assert.match(dayKey(e.ts, -840), /^\d{4}-\d\d-\d\d$/);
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
  assert.deepEqual(loadSettings(st), { booth: '', sound: true, attractSound: false, daily: false, boothLock: false, cardBase: '' });
  assert.deepEqual(loadSettings(st), DEFAULT_SETTINGS);
  saveSettings(st, { booth: '  <b>Main Stage</b>  ', sound: false, attractSound: true });
  assert.ok(st.map.has(SETTINGS_KEY));
  assert.deepEqual(loadSettings(st), { ...DEFAULT_SETTINGS, booth: 'bMain Stage/b', sound: false, attractSound: true });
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

test('daily: the CSV marks daily runs in their own column', () => {
  const lines = toCSV([entry({ id: 'n' }), entry({ id: 'd', daily: D1, skills: [90, 90, 90, 90, 90] })]).trim().split('\n');
  const at = lines[0].split(',').indexOf('daily');
  assert.ok(lines[1].startsWith('1,ACE,9000,'), lines[1]);
  assert.equal(lines[1].split(',')[at], D1);
  assert.equal(lines[2].split(',')[at], '');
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
  assert.deepEqual(loadSettings(st), { ...DEFAULT_SETTINGS, booth: 'Hall', daily: true });
  saveSettings(st, { booth: 'Hall', daily: 'yes' });
  assert.equal(loadSettings(st).daily, false);
  st.setItem(SETTINGS_KEY, '{"booth":"Old","sound":false}'); // written by an older version
  assert.deepEqual(loadSettings(st), { ...DEFAULT_SETTINGS, booth: 'Old', sound: false });
  assert.equal(loadSettings(brokenStorage()).daily, false);
});

// ---------- the cap: earlier days make room first ----------

/** `n` high runs from earlier days (skills 60 to 99), newest first. */
const olderRuns = (n, daysBack = 1) => Array.from({ length: n }, (_, i) =>
  entry({ id: `old${daysBack}-${i}`, skills: Array(5).fill(60 + (i % 40)), ts: T0 - daysBack * DAY - i * 1000 }));

test('cap: a new low run of today survives a full board of earlier days', () => {
  const full = mergeEntries([], olderRuns(MAX_ENTRIES), Infinity);
  assert.equal(full.length, MAX_ENTRIES);
  const mine = entry({ id: 'mine', skills: [10, 10, 10, 10, 10], ts: T0 });
  const list = addEntry(full, mine, MAX_ENTRIES, T0, 0);
  assert.equal(list.length, MAX_ENTRIES);
  assert.ok(list.some((e) => e.id === 'mine'), 'the run just saved is on the board');
  assert.equal(rankOf(entriesForDay(list, T0, 0), 'mine'), 1);
  const lowestOld = sortEntries(full).at(-1);
  assert.ok(!list.some((e) => e.id === lowestOld.id), 'the lowest run of an earlier day made room');
});

test('cap: earlier days give up their lowest runs first, whichever day they are from', () => {
  const list = mergeEntries([], [
    entry({ id: 'todayLow', skills: [1, 1, 1, 1, 1] }),
    entry({ id: 'yesterdayLow', skills: [5, 5, 5, 5, 5], ts: T0 - DAY }),
    entry({ id: 'lastWeekHigh', skills: [99, 99, 99, 99, 99], ts: T0 - 7 * DAY }),
    entry({ id: 'lastWeekLow', skills: [3, 3, 3, 3, 3], ts: T0 - 7 * DAY }),
  ], Infinity);
  assert.deepEqual(pruneEntries(list, 3, T0, 0).map((e) => e.id).sort(), ['lastWeekHigh', 'todayLow', 'yesterdayLow']);
  assert.deepEqual(pruneEntries(list, 2, T0, 0).map((e) => e.id).sort(), ['lastWeekHigh', 'todayLow']);
  assert.deepEqual(pruneEntries(list, 1, T0, 0).map((e) => e.id), ['todayLow']);
  assert.deepEqual(pruneEntries(list, 10, T0, 0), sortEntries(list), 'under the cap nothing changes');
  assert.deepEqual(pruneEntries([], 3, T0, 0), []);
});

test("cap: today's daily runs are kept by their date, earlier dailies are not", () => {
  const list = mergeEntries([], [
    entry({ id: 'dailyToday', daily: D1, skills: [2, 2, 2, 2, 2] }),
    // Started yesterday, saved after midnight: it is yesterday's daily, so it can make room.
    entry({ id: 'dailyPastMidnight', daily: D0, skills: [4, 4, 4, 4, 4], ts: Date.UTC(2027, 0, 9, 0, 0, 30) }),
    entry({ id: 'dailyYesterday', daily: D0, skills: [6, 6, 6, 6, 6], ts: T0 - DAY }),
    entry({ id: 'normalYesterday', skills: [8, 8, 8, 8, 8], ts: T0 - DAY }),
  ], Infinity);
  assert.deepEqual(pruneEntries(list, 2, T0, 0).map((e) => e.id).sort(), ['dailyToday', 'normalYesterday']);
  // ...unless it is the run just saved.
  const added = addEntry(list.filter((e) => e.id !== 'dailyPastMidnight'), list.find((e) => e.id === 'dailyPastMidnight'), 2, T0, 0);
  assert.deepEqual(added.map((e) => e.id).sort(), ['dailyPastMidnight', 'dailyToday']);
});

test('cap: when today alone is over the cap, today loses its lowest, but never the run just saved', () => {
  let list = [];
  for (let i = 0; i < 10; i++) list = addEntry(list, entry({ id: `t${i}`, skills: Array(5).fill(50 + i), ts: T0 + i }), 10, T0 + i, 0);
  list = mergeEntries(list, [entry({ id: 'yesterday', skills: [99, 99, 99, 99, 99], ts: T0 - DAY })], 10, T0 + 20, 0);
  assert.ok(!list.some((e) => e.id === 'yesterday'), 'a full day leaves no room for earlier days');
  const mine = entry({ id: 'mine', skills: [1, 1, 1, 1, 1], ts: T0 + 30 });
  const after = addEntry(list, mine, 10, T0 + 30, 0);
  assert.equal(after.length, 10);
  assert.equal(rankOf(entriesForDay(after, T0, 0), 'mine'), 10, 'last, but on the board');
  assert.ok(!after.some((e) => e.id === 't0'), "today's lowest other run made room");
  assert.ok(after.some((e) => e.id === 't1'));
});

test('cap: without a time, the day of the newest run counts as today (older callers keep working)', () => {
  const full = mergeEntries([], olderRuns(MAX_ENTRIES), Infinity);
  const list = addEntry(full, entry({ id: 'mine', skills: [10, 10, 10, 10, 10], ts: T0 }));
  assert.ok(list.some((e) => e.id === 'mine'));
  assert.equal(list.length, MAX_ENTRIES);
});

test('cap: saving and loading an over-full board keeps the current day', () => {
  const st = memoryStorage();
  const list = mergeEntries([], [...olderRuns(MAX_ENTRIES), entry({ id: 'mine', skills: [10, 10, 10, 10, 10], ts: T0 })], Infinity);
  assert.equal(list.length, MAX_ENTRIES + 1);
  assert.equal(saveEntries(st, list, T0, 0), true);
  const loaded = loadEntries(st);
  assert.equal(loaded.length, MAX_ENTRIES);
  assert.ok(loaded.some((e) => e.id === 'mine'));
  // Stored data with more rows than the cap (written by hand, say) is cut the same way on load.
  st.setItem(SCORES_KEY, JSON.stringify(list));
  assert.ok(loadEntries(st).some((e) => e.id === 'mine'));
  assert.equal(loadEntries(st).length, MAX_ENTRIES);
});

test('import: a backup is read in full, then cut by the same rule, and the cut is counted', () => {
  const backup = JSON.stringify({ app: 'skill-ceiling', version: 1, entries: olderRuns(600, 3) });
  const incoming = parseImport(backup);
  assert.equal(incoming.length, 600, 'parseImport no longer cuts the file');

  const board = mergeEntries([], [entry({ id: 'todayLow', skills: [1, 1, 1, 1, 1] }), ...olderRuns(10, 1)], Infinity);
  const res = mergeImport(board, incoming, MAX_ENTRIES, T0, 0);
  assert.equal(res.entries.length, MAX_ENTRIES);
  assert.ok(res.entries.some((e) => e.id === 'todayLow'), "today's run survives the import");
  assert.equal(res.read, 600);
  assert.equal(res.added + res.leftOutFile, 600);
  assert.equal(res.added + (board.length - res.leftOutBoard), MAX_ENTRIES);
  assert.equal(res.leftOutFile + res.leftOutBoard, board.length + 600 - MAX_ENTRIES);
  const kept = new Set(res.entries.map((e) => e.id));
  const dropped = [...board, ...incoming].filter((e) => !kept.has(e.id));
  const lowestKeptOld = Math.min(...res.entries.filter((e) => e.id !== 'todayLow').map((e) => e.score));
  assert.ok(dropped.every((e) => e.score <= lowestKeptOld), 'only the lowest earlier runs were left out');

  const again = mergeImport(res.entries, incoming, MAX_ENTRIES, T0, 0);
  assert.equal(again.added, 0, 'importing the same file twice adds nothing');
  assert.deepEqual(again.entries, res.entries);

  const small = mergeImport(board, parseImport(JSON.stringify([entry({ id: 'n1' }), entry({ id: 'todayLow' })])), MAX_ENTRIES, T0, 0);
  assert.deepEqual([small.read, small.added, small.leftOutFile, small.leftOutBoard], [2, 1, 0, 0]);
});

// ---------- guests, claim codes and booth settings ----------

test('guests: a walk-off counts in totals and exports, but has no place on any board', () => {
  const list = mergeEntries([], [
    entry({ id: 'walkOff', guest: true, skills: [99, 99, 99, 99, 99] }),
    entry({ id: 'first', skills: [80, 80, 80, 80, 80] }),
    entry({ id: 'second' }),
    entry({ id: 'dailyGuest', guest: true, daily: D1, skills: [98, 98, 98, 98, 98] }),
    entry({ id: 'daily', daily: D1 }),
  ]);
  assert.equal(list.length, 5);
  assert.deepEqual(entriesForDay(list, T0, 0).map((e) => e.id), ['first', 'second']);
  assert.deepEqual(dailyForDay(list, D1).map((e) => e.id), ['daily']);
  assert.deepEqual(normalEntries(list).map((e) => e.id), ['first', 'second']);
  assert.equal(rankOf(list, 'first'), 1, 'a guest above takes no place');
  assert.equal(rankOf(list, 'walkOff'), 0);
  assert.deepEqual(dayTotals(list, T0, 0), { runs: 5, guests: 2, daily: 2 });
  assert.deepEqual(dayTotals(list, T0 + DAY, 0), { runs: 0, guests: 0, daily: 0 });
  const rows = toCSV(list).trim().split('\n').map((l) => l.split(','));
  const guest = rows[0].indexOf('guest');
  assert.deepEqual(rows.slice(1).map((r) => [r[0], r[guest]]), [['', 'yes'], ['', 'yes'], ['1', ''], ['2', ''], ['3', '']]);
  assert.deepEqual(removeDay(list, T0, 0), [], 'clearing today clears the guests too');
});

test('guests: the mark is stored, and only a real true counts', () => {
  const st = memoryStorage();
  const list = mergeEntries([], [entry({ id: 'g', guest: true }), entry({ id: 'n' })]);
  saveEntries(st, list, T0, 0);
  assert.deepEqual(loadEntries(st), list);
  assert.equal(loadEntries(st).find((e) => e.id === 'g').guest, true);
  for (const v of ['yes', 1, 'false', null, undefined, false]) assert.equal('guest' in normalizeEntry(entry({ guest: v })), false, String(v));
});

test('guests: on a full board they make room before the runs people signed', () => {
  const list = mergeEntries([], [
    entry({ id: 'guestHigh', guest: true, skills: [90, 90, 90, 90, 90] }),
    entry({ id: 'low', skills: [1, 1, 1, 1, 1] }),
    entry({ id: 'high' }),
    entry({ id: 'oldGuest', guest: true, skills: [95, 95, 95, 95, 95], ts: T0 - DAY }),
    entry({ id: 'old', skills: [2, 2, 2, 2, 2], ts: T0 - DAY }),
  ], Infinity);
  assert.deepEqual(pruneEntries(list, 4, T0, 0).map((e) => e.id).sort(), ['guestHigh', 'high', 'low', 'old']);
  assert.deepEqual(pruneEntries(list, 2, T0, 0).map((e) => e.id).sort(), ['high', 'low']);
});

test('claim code: four characters nobody can mix up, always the same for a run', () => {
  const seen = new Map();
  for (let i = 0; i < 3000; i++) {
    const id = makeId(T0 + i * 1000, (i * 0.6180339887) % 1);
    const code = claimCode(id);
    assert.match(code, /^[CDFHJKMNPQRTVWXY23479]{4}$/);
    assert.equal(claimCode(id), code);
    seen.set(code, (seen.get(code) || 0) + 1);
  }
  assert.ok(seen.size > 2950, `${seen.size} different codes for 3000 runs`);
  assert.notEqual(claimCode('mj3k-1x'), claimCode('mj3k-1y'));
  assert.equal(claimCode('x'.repeat(60)), claimCode(normalizeEntry(entry({ id: 'x'.repeat(60) })).id), 'a cut id keeps its code');
  for (const id of [null, undefined, '', 7]) assert.equal(claimCode(id).length, 4);
});

test('claim code: the CSV lists it for every run, also for runs of the first version', () => {
  const st = memoryStorage();
  st.setItem(SCORES_KEY, '[{"id":"mj3k-1x","tag":"ACE","score":5000,"skills":[70,60,50,40,30],"archetype":"The Opener","ts":1799488800000}]');
  const [head, row] = toCSV(loadEntries(st)).trim().split('\n').map((l) => l.split(','));
  assert.equal(head.at(-1), 'claim_code');
  assert.equal(row.at(-1), claimCode('mj3k-1x'));
});

test('settings: booth lock and card address', () => {
  const st = memoryStorage();
  assert.deepEqual([loadSettings(st).boothLock, loadSettings(st).cardBase], [false, '']);
  saveSettings(st, { boothLock: true, cardBase: ' https://example.org/skill-ceiling/card.html?x=1#old ' });
  assert.deepEqual(loadSettings(st), { ...DEFAULT_SETTINGS, boothLock: true, cardBase: 'https://example.org/skill-ceiling/card.html' });
  saveSettings(st, { boothLock: 'yes', cardBase: 'http://example.org/' });
  assert.deepEqual(loadSettings(st), DEFAULT_SETTINGS);
  assert.equal(sanitizeCardBase('https://example.org'), 'https://example.org/');
  for (const bad of [null, undefined, '', 'card.html', 'http://example.org/card.html', 'javascript:alert(1)', 'data:text/html,x', 'https://', 'https://user:pw@localhost/', `https://example.org/${'a'.repeat(200)}`,
    "https://example.org/'x", 42, {}]) assert.equal(sanitizeCardBase(bad), '', String(bad));
  assert.ok(!/["<>\s]/.test(sanitizeCardBase('https://example.org/a"b<c> d')));
});
