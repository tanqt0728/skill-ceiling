// Daily challenge: one seed per local calendar date, so every player on the
// same day gets the same five drills. Pure logic: the date comes in as an
// argument, never from a clock.

import { seedFromString } from './rng.js';

// Never change this: it would change every past and future daily challenge.
export const DAILY_SALT = 'skill-ceiling/daily/';

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * True for a real calendar date written as YYYY-MM-DD ("2026-02-30" is false).
 * @param {*} text
 * @returns {boolean}
 */
export function isDayKey(text) {
  if (typeof text !== 'string') return false;
  const m = DAY_RE.exec(text);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/**
 * The run seed of a date.
 * @param {string} day YYYY-MM-DD
 * @returns {number} a 32-bit seed
 */
export function dailySeed(day) {
  if (!isDayKey(day)) throw new RangeError(`Not a YYYY-MM-DD date: ${day}`);
  return seedFromString(DAILY_SALT + day);
}

/**
 * Chooses the seed of a run. Precedence: a demo, then an explicit ?seed=,
 * then a scripted-player run, then the daily challenge, then a random seed.
 * @param {{demo: boolean, urlSeed: (string|null|undefined), bot: boolean, daily: boolean, day: string, random: number}} o
 * @returns {{seed: number, daily: (string|null)}} daily is the date when this is a daily run
 */
export function chooseSeed({ demo, urlSeed, bot, daily, day, random }) {
  const fallback = { seed: random >>> 0, daily: null };
  if (demo) return fallback;
  if (urlSeed) return { seed: seedFromString(String(urlSeed)), daily: null };
  if (bot || !daily) return fallback;
  return { seed: dailySeed(day), daily: day };
}
