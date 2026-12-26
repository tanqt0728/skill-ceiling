// Local high-score board. Pure list operations plus a thin storage adapter.
// Nothing here talks to a network: scores live in the browser's localStorage.

import { cleanScores, cleanTrace, ceilingOf, MAX_CEILING } from './scoring.js';
import { isDayKey } from './daily.js';
import { seedFromString } from './rng.js';

export const SCORES_KEY = 'skill-ceiling.scores.v1';
export const SETTINGS_KEY = 'skill-ceiling.settings.v1';
export const MAX_ENTRIES = 500;
export const DEFAULT_TAG = 'AAA';
export const REPLACEMENT_TAG = 'GG';
/** Times after the year 2100 are damaged data: a date far enough out would make every calendar function throw. */
export const MAX_TS = Date.UTC(2100, 0, 1);

// Three-letter tags that should not appear on a public screen.
const BLOCKED = new Set([
  'ASS', 'A55', 'FUK', 'FUC', 'FCK', 'FUQ', 'FKU', 'SEX', 'S3X', 'CUM', 'KKK', 'NIG', 'N1G', 'FAG', 'F4G',
  'DIK', 'DIC', 'D1K', 'COK', 'COC', 'CUK', 'TIT', 'T1T', 'PIS', 'JIZ', 'WTF', 'STD', 'KYS', 'NAZ', 'HOE',
  'SUK', 'SUC', 'VAG', 'PUS', 'RAP', 'JEW', 'GAS', 'DIE', 'KIL', 'XXX', 'BUM', 'PEE', 'POO', 'FAP', 'CNT',
]);

/** Upper-case letters and digits only, at most three, never empty, never rude. */
export function sanitizeTag(raw) {
  const tag = String(raw == null ? '' : raw).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);
  if (!tag) return DEFAULT_TAG;
  return BLOCKED.has(tag) ? REPLACEMENT_TAG : tag;
}

const ID_LENGTH = 40;

// Letters and digits that are hard to mix up on a screen or on paper: no
// vowels, and none of 0 O, 1 I L, 2 Z, 5 S, 6 G, 8 B.
const CODE_CHARS = 'CDFHJKMNPQRTVWXY23479';

/**
 * The short code a player shows at the prize desk. It is worked out from the
 * run's id, so it is never stored and older runs have one too. Two runs can
 * share a code by chance (about 1 in 194,000 per pair), so staff compare the
 * tag and the score as well.
 * @param {string} id the id of a run
 * @returns {string} four characters
 */
export function claimCode(id) {
  for (let salt = 0; ; salt++) {
    let n = seedFromString(`claim/${salt}/${String(id).slice(0, ID_LENGTH)}`);
    n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d) >>> 0; // ids that differ in one character get unlike codes
    n = (n ^ (n >>> 13)) >>> 0;
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += CODE_CHARS[n % CODE_CHARS.length];
      n = Math.floor(n / CODE_CHARS.length);
    }
    if (!BLOCKED.has(code.slice(0, 3)) && !BLOCKED.has(code.slice(1))) return code;
  }
}

/** Returns a safe copy of an entry, or null when it cannot be trusted. */
export function normalizeEntry(e) {
  if (!e || typeof e !== 'object') return null;
  const ts = Number(e.ts);
  if (!Number.isFinite(ts) || ts <= 0 || ts > MAX_TS) return null;
  if (!Array.isArray(e.skills)) return null;
  const skills = cleanScores(e.skills);
  const score = ceilingOf(skills); // never trust a stored total
  if (score > MAX_CEILING) return null;
  const daily = isDayKey(e.daily);
  const guest = e.guest === true;
  // The climb of a daily run is kept, so later players can race it.
  const trace = daily && !guest ? cleanTrace(e.trace, skills) : null;
  return {
    id: String(e.id || `${ts}`).slice(0, ID_LENGTH),
    tag: sanitizeTag(e.tag),
    score,
    skills,
    archetype: String(e.archetype || '').replace(/[^\w '-]/g, '').slice(0, 24),
    ts,
    // Daily-challenge runs carry their date. Older entries have no such key and
    // stay exactly as they were; a broken date turns the run into a normal one.
    ...(daily ? { daily: e.daily } : {}),
    // A guest finished a run but walked off without entering a tag. The run
    // counts in the totals and exports, and is on no board and has no rank.
    ...(guest ? { guest: true } : {}),
    ...(trace ? { trace } : {}),
  };
}

/** Highest score first; on a tie the earlier run stays ahead. */
export function sortEntries(entries) {
  return [...entries].sort((a, b) => b.score - a.score || a.ts - b.ts || (a.id < b.id ? -1 : 1));
}

/** Runs that may appear on a board: everything except guests. */
const listed = (entries) => entries.filter((e) => !e.guest);

/** Time of the newest run: the "now" used when no time is passed in. */
const newestTs = (entries) => entries.reduce((t, e) => Math.max(t, e.ts), 0);

/**
 * Cuts a board down to `max` runs without touching the current day when it can.
 * The current day is the normal runs of the local day of `now` (by time) and
 * the daily-challenge runs of that date. Earlier days make room first, lowest
 * score first. Only when the current day alone has more than `max` runs are its
 * lowest dropped too. Guest runs make room before the runs that are on a board.
 * The run `keepId` (the one just saved) always stays, so its player always sees
 * a place.
 * @param {Array<Object>} entries clean entries
 * @param {number} [max]
 * @param {number} [now] current time; by default the time of the newest run
 * @param {number} [offsetMinutes] time-zone offset of the local day
 * @param {(string|null)} [keepId] id of a run that must stay
 * @returns {Array<Object>} best first
 */
export function pruneEntries(entries, max = MAX_ENTRIES, now = newestTs(entries), offsetMinutes = new Date(now).getTimezoneOffset(), keepId = null) {
  const sorted = sortEntries(entries);
  if (sorted.length <= max) return sorted;
  const key = dayKey(now, offsetMinutes);
  const isCurrent = (e) => (e.daily ? e.daily === key : dayKey(e.ts, offsetMinutes) === key);
  const kept = keepId == null ? null : sorted.find((e) => e.id === keepId) || null;
  const rest = sorted.filter((e) => e !== kept);
  const guestsLast = (list) => [...listed(list), ...list.filter((e) => e.guest)];
  const current = guestsLast(rest.filter(isCurrent));
  const older = guestsLast(rest.filter((e) => !isCurrent(e)));
  const room = Math.max(0, max - (kept ? 1 : 0));
  const keep = current.length >= room ? current.slice(0, room) : [...current, ...older.slice(0, room - current.length)];
  return sortEntries(kept ? [kept, ...keep] : keep);
}

/**
 * Adds or replaces one run. Over `max`, earlier days make room first (see
 * pruneEntries), and the added run always stays.
 * @param {Array<Object>} entries clean entries
 * @param {Object} entry the new run
 * @param {number} [max]
 * @param {number} [now] current time; by default the time of the newest run
 * @param {number} [offsetMinutes] time-zone offset of the local day
 */
export function addEntry(entries, entry, max = MAX_ENTRIES, now = undefined, offsetMinutes = undefined) {
  const clean = normalizeEntry(entry);
  if (!clean) return sortEntries(entries);
  const rest = entries.filter((e) => e.id !== clean.id);
  return pruneEntries([...rest, clean], max, now, offsetMinutes, clean.id);
}

/** 1-based position of an entry id, or 0 when it is not on the board. Guests have no place and take none. */
export function rankOf(entries, id) {
  return sortEntries(listed(entries)).findIndex((e) => e.id === id) + 1;
}

/** Local calendar day of a timestamp, as YYYY-MM-DD. */
export function dayKey(ts, offsetMinutes = new Date(ts).getTimezoneOffset()) {
  return new Date(ts - offsetMinutes * 60000).toISOString().slice(0, 10);
}

/** Normal runs of the local day of `now`, best first. Daily-challenge runs and guests are left out. */
export function entriesForDay(entries, now, offsetMinutes = new Date(now).getTimezoneOffset()) {
  const key = dayKey(now, offsetMinutes);
  return sortEntries(listed(entries).filter((e) => !e.daily && dayKey(e.ts, offsetMinutes) === key));
}

/** Daily-challenge runs of one date (YYYY-MM-DD), best first. Guests are left out. */
export function dailyForDay(entries, day) {
  return sortEntries(listed(entries).filter((e) => e.daily === day));
}

/** Every normal run, best first. Daily-challenge runs and guests are left out. */
export function normalEntries(entries) {
  return sortEntries(listed(entries).filter((e) => !e.daily));
}

/**
 * How many runs a local day had, guests included, for the staff panel.
 * @returns {{runs: number, guests: number, daily: number}} runs is every run;
 *   guests and daily say how many of them were walk-offs and daily runs
 */
export function dayTotals(entries, now, offsetMinutes = new Date(now).getTimezoneOffset()) {
  const key = dayKey(now, offsetMinutes);
  const day = entries.filter((e) => (e.daily || dayKey(e.ts, offsetMinutes)) === key);
  return { runs: day.length, guests: day.filter((e) => e.guest).length, daily: day.filter((e) => e.daily).length };
}

/** Removes the day's normal runs (by time) and the day's daily-challenge runs (by date). */
export function removeDay(entries, now, offsetMinutes = new Date(now).getTimezoneOffset()) {
  const key = dayKey(now, offsetMinutes);
  return sortEntries(entries.filter((e) => dayKey(e.ts, offsetMinutes) !== key && e.daily !== key));
}

/**
 * Joins two lists. On a shared id the run from `a` wins; invalid rows vanish.
 * Over `max`, earlier days make room first (see pruneEntries).
 * @param {Array<Object>} a
 * @param {Array<Object>} b
 * @param {number} [max]
 * @param {number} [now] current time; by default the time of the newest run
 * @param {number} [offsetMinutes] time-zone offset of the local day
 */
export function mergeEntries(a, b, max = MAX_ENTRIES, now = undefined, offsetMinutes = undefined) {
  const byId = new Map();
  for (const e of [...a, ...b]) {
    const clean = normalizeEntry(e);
    if (clean && !byId.has(clean.id)) byId.set(clean.id, clean);
  }
  return pruneEntries([...byId.values()], max, now, offsetMinutes);
}

/**
 * Adds imported runs to the board and counts what happened, for the staff panel.
 * @param {Array<Object>} current the board now
 * @param {Array<Object>} incoming runs read from a backup (see parseImport)
 * @param {number} [max]
 * @param {number} [now] current time; by default the time of the newest run
 * @param {number} [offsetMinutes] time-zone offset of the local day
 * @returns {{entries: Array<Object>, read: number, added: number, leftOutFile: number, leftOutBoard: number}}
 *   added: new runs now on the board; leftOutFile: new runs that did not fit;
 *   leftOutBoard: runs that were on the board and made room
 */
export function mergeImport(current, incoming, max = MAX_ENTRIES, now = undefined, offsetMinutes = undefined) {
  const all = mergeEntries(current, incoming, Infinity);
  const entries = pruneEntries(all, max, now, offsetMinutes);
  const kept = new Set(entries.map((e) => e.id));
  const had = new Set(current.map((e) => e.id));
  const fresh = all.filter((e) => !had.has(e.id));
  return {
    entries,
    read: incoming.length,
    added: fresh.filter((e) => kept.has(e.id)).length,
    leftOutFile: fresh.filter((e) => !kept.has(e.id)).length,
    leftOutBoard: all.filter((e) => had.has(e.id) && !kept.has(e.id)).length,
  };
}

const csvCell = (v) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCSV(entries) {
  const head = 'rank,tag,ceiling_m,reaction,aim,tracking,awareness,timing,type,time_utc,daily,guest,claim_code';
  let place = 0;
  const rows = mergeEntries([], entries, Infinity).map((e) =>
    [e.guest ? '' : ++place, e.tag, e.score, ...e.skills, e.archetype, new Date(e.ts).toISOString(), e.daily || '', e.guest ? 'yes' : '', claimCode(e.id)]
      .map(csvCell).join(','),
  );
  return [head, ...rows].join('\n') + '\n';
}

/**
 * Parses an exported JSON file into every valid run it holds (not capped:
 * mergeImport decides what fits). Invalid rows are dropped; bad JSON throws.
 */
export function parseImport(text) {
  const data = JSON.parse(text);
  const list = Array.isArray(data) ? data : data && Array.isArray(data.entries) ? data.entries : null;
  if (!list) throw new Error('No score list found in this file');
  return mergeEntries([], list, Infinity);
}

export function makeId(now, rand) {
  return `${Math.floor(now).toString(36)}-${Math.floor(rand * 0xffffff).toString(36)}`;
}

// ---- storage adapter (anything with getItem / setItem) ----

export function loadEntries(storage) {
  try {
    const raw = storage.getItem(SCORES_KEY);
    return raw ? mergeEntries([], JSON.parse(raw)) : [];
  } catch {
    return []; // unreadable or blocked storage: start with an empty board
  }
}

/**
 * Stores the board. Over MAX_ENTRIES, earlier days make room first (see pruneEntries).
 * @param {{setItem: Function}} storage
 * @param {Array<Object>} entries clean entries
 * @param {number} [now] current time; by default the time of the newest run
 * @param {number} [offsetMinutes] time-zone offset of the local day
 * @returns {boolean} false when the storage refused
 */
export function saveEntries(storage, entries, now = undefined, offsetMinutes = undefined) {
  try {
    storage.setItem(SCORES_KEY, JSON.stringify(pruneEntries(entries, MAX_ENTRIES, now, offsetMinutes)));
    return true;
  } catch {
    return false;
  }
}

/**
 * Settings of this browser.
 * boothLock: the station runs unattended at a booth, so visitors get no controls that belong to staff.
 * cardBase: https address of the take-home card page for the QR code, or '' for none.
 */
export const DEFAULT_SETTINGS = Object.freeze({ booth: '', sound: true, attractSound: false, daily: false, boothLock: false, cardBase: '' });

export function sanitizeBooth(raw) {
  return String(raw == null ? '' : raw).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40);
}

/**
 * A page address for the QR code: https only, without sign-in data, query or
 * #part (the card's data goes there), and short enough for a small code.
 * @param {*} raw
 * @returns {string} the clean address, or '' when it cannot be used
 */
export function sanitizeCardBase(raw) {
  let url;
  try {
    url = new URL(String(raw == null ? '' : raw).trim());
  } catch {
    return '';
  }
  if (url.protocol !== 'https:' || url.username || url.password) return '';
  const base = url.origin + url.pathname;
  return base.length <= 120 && !/[\s"'<>]/.test(base) ? base : '';
}

const cleanSettings = (data) => ({
  booth: sanitizeBooth(data.booth),
  sound: data.sound !== false,
  attractSound: data.attractSound === true,
  daily: data.daily === true,
  boothLock: data.boothLock === true,
  cardBase: sanitizeCardBase(data.cardBase),
});

export function loadSettings(storage) {
  try {
    return cleanSettings(JSON.parse(storage.getItem(SETTINGS_KEY) || '{}') || {});
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(storage, settings) {
  try {
    storage.setItem(SETTINGS_KEY, JSON.stringify(cleanSettings(settings)));
    return true;
  } catch {
    return false;
  }
}
