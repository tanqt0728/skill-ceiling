// Local high-score board. Pure list operations plus a thin storage adapter.
// Nothing here talks to a network: scores live in the browser's localStorage.

import { cleanScores, ceilingOf, MAX_CEILING } from './scoring.js';
import { isDayKey } from './daily.js';

export const SCORES_KEY = 'skill-ceiling.scores.v1';
export const SETTINGS_KEY = 'skill-ceiling.settings.v1';
export const MAX_ENTRIES = 500;
export const DEFAULT_TAG = 'AAA';
export const REPLACEMENT_TAG = 'GG';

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

/** Returns a safe copy of an entry, or null when it cannot be trusted. */
export function normalizeEntry(e) {
  if (!e || typeof e !== 'object') return null;
  const ts = Number(e.ts);
  if (!Number.isFinite(ts) || ts <= 0) return null;
  if (!Array.isArray(e.skills)) return null;
  const skills = cleanScores(e.skills);
  const score = ceilingOf(skills); // never trust a stored total
  if (score > MAX_CEILING) return null;
  return {
    id: String(e.id || `${ts}`).slice(0, 40),
    tag: sanitizeTag(e.tag),
    score,
    skills,
    archetype: String(e.archetype || '').replace(/[^\w '-]/g, '').slice(0, 24),
    ts,
    // Daily-challenge runs carry their date. Older entries have no such key and
    // stay exactly as they were; a broken date turns the run into a normal one.
    ...(isDayKey(e.daily) ? { daily: e.daily } : {}),
  };
}

/** Highest score first; on a tie the earlier run stays ahead. */
export function sortEntries(entries) {
  return [...entries].sort((a, b) => b.score - a.score || a.ts - b.ts || (a.id < b.id ? -1 : 1));
}

/** Time of the newest run: the "now" used when no time is passed in. */
const newestTs = (entries) => entries.reduce((t, e) => Math.max(t, e.ts), 0);

/**
 * Cuts a board down to `max` runs without touching the current day when it can.
 * The current day is the normal runs of the local day of `now` (by time) and
 * the daily-challenge runs of that date. Earlier days make room first, lowest
 * score first. Only when the current day alone has more than `max` runs are its
 * lowest dropped too. The run `keepId` (the one just saved) always stays, so
 * its player always sees a place.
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
  const current = rest.filter(isCurrent);
  const older = rest.filter((e) => !isCurrent(e));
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

/** 1-based position of an entry id, or 0 when it is not on the board. */
export function rankOf(entries, id) {
  return sortEntries(entries).findIndex((e) => e.id === id) + 1;
}

/** Local calendar day of a timestamp, as YYYY-MM-DD. */
export function dayKey(ts, offsetMinutes = new Date(ts).getTimezoneOffset()) {
  return new Date(ts - offsetMinutes * 60000).toISOString().slice(0, 10);
}

/** Normal runs of the local day of `now`, best first. Daily-challenge runs are left out. */
export function entriesForDay(entries, now, offsetMinutes = new Date(now).getTimezoneOffset()) {
  const key = dayKey(now, offsetMinutes);
  return sortEntries(entries.filter((e) => !e.daily && dayKey(e.ts, offsetMinutes) === key));
}

/** Daily-challenge runs of one date (YYYY-MM-DD), best first. */
export function dailyForDay(entries, day) {
  return sortEntries(entries.filter((e) => e.daily === day));
}

/** Every normal run, best first. Daily-challenge runs are left out. */
export function normalEntries(entries) {
  return sortEntries(entries.filter((e) => !e.daily));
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
  const head = 'rank,tag,ceiling_m,reaction,aim,tracking,awareness,timing,type,time_utc,daily';
  const rows = mergeEntries([], entries, Infinity).map((e, i) =>
    [i + 1, e.tag, e.score, ...e.skills, e.archetype, new Date(e.ts).toISOString(), e.daily || ''].map(csvCell).join(','),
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

export const DEFAULT_SETTINGS = Object.freeze({ booth: '', sound: true, attractSound: false, daily: false });

export function sanitizeBooth(raw) {
  return String(raw == null ? '' : raw).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40);
}

export function loadSettings(storage) {
  try {
    const data = JSON.parse(storage.getItem(SETTINGS_KEY) || '{}') || {};
    return {
      booth: sanitizeBooth(data.booth),
      sound: data.sound !== false,
      attractSound: data.attractSound === true,
      daily: data.daily === true,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(storage, settings) {
  try {
    storage.setItem(SETTINGS_KEY, JSON.stringify({
      booth: sanitizeBooth(settings.booth),
      sound: settings.sound !== false,
      attractSound: settings.attractSound === true,
      daily: settings.daily === true,
    }));
    return true;
  } catch {
    return false;
  }
}
