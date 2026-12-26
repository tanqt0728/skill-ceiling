// The take-home card travels inside its own link: every value is packed into
// the part after "#", which a browser never sends to a server. Pure logic.
//
// A link can be edited by anyone, so decodeCard trusts nothing. It reads the
// values, cleans them the way encodeCard does, and accepts the link only when
// that gives the same text again.

import { cleanScores, ceilingOf, formatMeters, MAX_CEILING } from './scoring.js';
import { sanitizeBooth, sanitizeTag } from './leaderboard.js';
import { isDayKey } from './daily.js';

export const HOUSE_TAG = 'HOUSE BOT';
export const MAX_CARD_LENGTH = 91; // longest text encodeCard can return, so a QR code always has room

const FORMAT = 1; // bump when the byte layout changes; old links are then refused, not misread
const HAS_RIVAL = 1;
const RIVAL_IS_HOUSE = 2;
const HAS_DAY = 4;
const BOOTH_BYTES = 48;
const DAY_MS = 86400000;
const DAY_ZERO = Date.UTC(2020, 0, 1);
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const TAG_CHARS = ' ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'; // the space fills up short tags

// Control characters, invisible characters and text-direction overrides.
const HIDDEN_CHARS = /[\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\p{Cs}]/gu;

/** @typedef {{tag: string, skills: number[], seed: number, rivalTag: (string|null), margin: (number|null), day: (string|null), booth: string}} Card */

const utf8 = (text) => new TextEncoder().encode(text);

function cleanBooth(raw) {
  const chars = Array.from(sanitizeBooth(raw).replace(HIDDEN_CHARS, ''));
  while (utf8(chars.join('')).length > BOOTH_BYTES) chars.pop();
  return chars.join('').trim();
}

/** Every field in range; a rival needs a margin that both ceilings allow. */
function cleanCard(data) {
  const d = data && typeof data === 'object' ? data : {};
  const skills = cleanScores(d.skills);
  const ceiling = ceilingOf(skills);
  const hasRival = !!d.rivalTag && Number.isFinite(d.margin);
  const isHouse = hasRival && /^house/i.test(String(d.rivalTag)) && String(d.rivalTag).length > 3;
  return {
    tag: sanitizeTag(d.tag),
    skills,
    seed: Number(d.seed) >>> 0,
    rivalTag: hasRival ? (isHouse ? HOUSE_TAG : sanitizeTag(d.rivalTag)) : null,
    margin: hasRival ? Math.min(ceiling, Math.max(ceiling - MAX_CEILING, Math.round(d.margin))) : null,
    day: isDayKey(d.day) && d.day >= '2020-01-01' && d.day < '2199-01-01' ? d.day : null,
    booth: cleanBooth(d.booth),
  };
}

// ---------- bytes and text ----------

const packTag = (tag) => [...tag.padEnd(3)].reduce((n, ch) => n * TAG_CHARS.length + TAG_CHARS.indexOf(ch), 0);

function unpackTag(value) {
  const n = TAG_CHARS.length;
  return [Math.floor(value / n / n) % n, Math.floor(value / n) % n, value % n].map((i) => TAG_CHARS[i]).join('').trimEnd();
}

/** Two check bytes: they catch a link that was cut or mistyped. */
function checkBytes(bytes) {
  let h = 2166136261;
  for (const b of bytes) h = Math.imul(h ^ b, 16777619) >>> 0;
  h = (h ^ (h >>> 16)) & 0xffff;
  return [h >> 8, h & 255];
}

function toText(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const left = bytes.length - i;
    const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
    for (let k = 0; k < Math.min(4, left + 1); k++) out += BASE64[(n >> (18 - k * 6)) & 63];
  }
  return out;
}

function toBytes(text) {
  const bytes = [];
  let bits = 0;
  let held = 0;
  for (const ch of text) {
    held = ((held << 6) | BASE64.indexOf(ch)) & 0xffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((held >> bits) & 255);
    }
  }
  return bytes;
}

const u16 = (v) => [(v >> 8) & 255, v & 255];

/**
 * Packs a card into text that is safe in a URL hash.
 * @param {{tag: string, skills: number[], seed: number, rivalTag?: (string|null), margin?: (number|null), day?: (string|null), booth?: string}} data
 *   seed: the run's 32-bit seed; rivalTag: a tag, "HOUSE BOT" or null;
 *   margin: the player's ceiling minus the rival's, in meters; day: YYYY-MM-DD
 * @returns {string}
 */
export function encodeCard(data) {
  const c = cleanCard(data);
  const isHouse = c.rivalTag === HOUSE_TAG;
  const flags = (c.rivalTag ? HAS_RIVAL : 0) | (isHouse ? RIVAL_IS_HOUSE : 0) | (c.day ? HAS_DAY : 0);
  const bytes = [(FORMAT << 4) | flags, ...u16(packTag(c.tag)), ...c.skills, ...u16(c.seed >>> 16), ...u16(c.seed)];
  if (c.rivalTag) bytes.push(...(isHouse ? [] : u16(packTag(c.rivalTag))), ...u16(c.margin));
  if (c.day) bytes.push(...u16((Date.parse(c.day) - DAY_ZERO) / DAY_MS));
  bytes.push(...utf8(c.booth));
  return toText([...bytes, ...checkBytes(bytes)]);
}

/**
 * Reads a card back. Anything that encodeCard would not have written, such as
 * a cut link, a score of 200 or hidden characters, gives null.
 * @param {string} text with or without the leading "#"
 * @returns {(Card|null)}
 */
export function decodeCard(text) {
  if (typeof text !== 'string') return null;
  const code = text.startsWith('#') ? text.slice(1) : text;
  if (code.length > MAX_CARD_LENGTH || !/^[A-Za-z0-9_-]{18,}$/.test(code)) return null;
  const bytes = toBytes(code).slice(0, -2);
  if (bytes[0] >> 4 !== FORMAT) return null;
  let at = 0;
  const u8 = () => bytes[at++] ?? 0;
  const word = () => u8() * 256 + u8();
  const flags = u8();
  const card = { tag: unpackTag(word()), skills: [u8(), u8(), u8(), u8(), u8()], seed: word() * 65536 + word(), rivalTag: null, margin: null, day: null, booth: '' };
  if (flags & HAS_RIVAL) {
    card.rivalTag = flags & RIVAL_IS_HOUSE ? HOUSE_TAG : unpackTag(word());
    card.margin = (word() << 16) >> 16; // signed
  }
  if (flags & HAS_DAY) card.day = new Date(DAY_ZERO + word() * DAY_MS).toISOString().slice(0, 10);
  card.booth = new TextDecoder().decode(Uint8Array.from(bytes.slice(at)));
  return encodeCard(card) === code ? card : null;
}

// ---------- the "Beat my climb" link ----------

const LINK_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const FNV_PRIME = 16777619;
const FNV_INVERSE = 899433627; // FNV_PRIME * FNV_INVERSE = 1 modulo 2^32
let prefixes = null;

/**
 * A short text that the game's ?seed= turns into exactly this seed. The game
 * hashes that text (seedFromString), so the text has to be found: three letters
 * forward from the start of the hash, four backward from the wanted seed, until
 * both meet in the middle.
 * @param {number} seed a 32-bit seed
 * @returns {string}
 */
export function seedText(seed) {
  if (!prefixes) {
    prefixes = new Map();
    const add = (h, text) => {
      if (text.length === 3) prefixes.set(h, text);
      else for (const ch of LINK_CHARS) add(Math.imul(h ^ ch.charCodeAt(0), FNV_PRIME) >>> 0, text + ch);
    };
    add(2166136261, '');
  }
  const back = (h, text, depth) => {
    if (depth === 0) return prefixes.has(h) ? prefixes.get(h) + text : null;
    const before = Math.imul(h, FNV_INVERSE);
    for (const ch of LINK_CHARS) {
      const found = back((before ^ ch.charCodeAt(0)) >>> 0, ch + text, depth - 1);
      if (found) return found;
    }
    return null;
  };
  return back(seed >>> 0, '', 4) || back(seed >>> 0, '', 5) || '';
}

/** Query string that starts the same five drills against this card's scores. */
export function challengeQuery(card) {
  return `?seed=${seedText(card.seed)}&vs=${card.tag}-${card.skills.join('.')}`;
}

// ---------- words on the card ----------

/** Who they raced and how it went, as two full lines, or null without a rival. The name of the player comes first,
 *  so nobody reads "BEAT KAI" as an order. */
export function duelText(card) {
  if (!card.rivalTag) return null;
  const by = formatMeters(Math.abs(card.margin));
  if (card.margin > 0) return { head: `WON AGAINST ${card.rivalTag}`, by: `by ${by}`, win: true };
  if (card.margin === 0) return { head: `LEVEL WITH ${card.rivalTag}`, by: 'to the meter', win: false };
  return { head: `LOST TO ${card.rivalTag}`, by: `by ${by}`, win: false };
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** "2026-12-24" -> "DEC 24, 2026", without a locale or a time zone. */
export function dayText(day) {
  if (!isDayKey(day)) return '';
  const [y, m, d] = day.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}
