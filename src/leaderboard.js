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

export function addEntry(entries, entry, max = MAX_ENTRIES) {
  const clean = normalizeEntry(entry);
  if (!clean) return sortEntries(entries);
  const rest = entries.filter((e) => e.id !== clean.id);
  return sortEntries([...rest, clean]).slice(0, max);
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

export function mergeEntries(a, b, max = MAX_ENTRIES) {
  const byId = new Map();
  for (const e of [...a, ...b]) {
    const clean = normalizeEntry(e);
    if (clean && !byId.has(clean.id)) byId.set(clean.id, clean);
  }
  return sortEntries([...byId.values()]).slice(0, max);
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

/** Parses an exported JSON file. Invalid rows are dropped; bad JSON throws. */
export function parseImport(text) {
  const data = JSON.parse(text);
  const list = Array.isArray(data) ? data : data && Array.isArray(data.entries) ? data.entries : null;
  if (!list) throw new Error('No score list found in this file');
  return mergeEntries([], list);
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

export function saveEntries(storage, entries) {
  try {
    storage.setItem(SCORES_KEY, JSON.stringify(sortEntries(entries).slice(0, MAX_ENTRIES)));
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
