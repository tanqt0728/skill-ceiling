import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

import { HOUSE_TAG, MAX_CARD_LENGTH, challengeQuery, dayText, decodeCard, duelText, encodeCard, seedText } from '../src/cardlink.js';
import { ceilingOf, MAX_CEILING } from '../src/scoring.js';
import { chooseSeed } from '../src/daily.js';
import { mulberry32, randInt, seedFromString } from '../src/rng.js';
import { qrMatrix } from '../src/qr.js';

const CARD = { tag: 'KAI', skills: [82, 74, 91, 60, 77], seed: 3735928559, rivalTag: 'LEO', margin: 420, day: '2026-12-24', booth: 'Main Stage Booth' };
const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

// ---------- packing ----------

test('card link: every field comes back as it went in', () => {
  assert.deepEqual(decodeCard(encodeCard(CARD)), CARD);
  assert.deepEqual(decodeCard(`#${encodeCard(CARD)}`), CARD, 'a location.hash works as it is');
  assert.match(encodeCard(CARD), /^[A-Za-z0-9_-]+$/, 'safe in a URL');
});

test('card link: optional parts may be missing', () => {
  const bare = decodeCard(encodeCard({ tag: 'A', skills: [0, 0, 0, 0, 0], seed: 0 }));
  assert.deepEqual(bare, { tag: 'A', skills: [0, 0, 0, 0, 0], seed: 0, rivalTag: null, margin: null, day: null, booth: '' });
  const noMargin = decodeCard(encodeCard({ ...CARD, margin: undefined }));
  assert.equal(noMargin.rivalTag, null, 'a rival without a margin says nothing');
});

test('card link: 400 random cards survive the round trip', () => {
  const rng = mulberry32(77);
  const tagChars = 'ABCDEFGHJKLMNPQRTUVWXYZ0123456789';
  const tag = () => Array.from({ length: randInt(rng, 1, 3) }, () => tagChars[randInt(rng, 0, tagChars.length - 1)]).join('');
  for (let i = 0; i < 400; i++) {
    const skills = Array.from({ length: 5 }, () => randInt(rng, 0, 100));
    const ceiling = ceilingOf(skills);
    const card = {
      tag: tag(), skills, seed: Math.floor(rng() * 4294967296),
      rivalTag: rng() < 0.3 ? HOUSE_TAG : tag(), margin: ceiling - randInt(rng, 0, 500) * 20,
      day: `20${randInt(rng, 20, 98)}-${String(randInt(rng, 1, 12)).padStart(2, '0')}-${String(randInt(rng, 1, 28)).padStart(2, '0')}`,
      booth: ['', 'Main Stage', 'Halle 7 \u00dcbersee', '\u5929\u7a7a\u30d6\u30fc\u30b9', 'Pad \ud83d\ude80 One'][i % 5],
    };
    const back = decodeCard(encodeCard(card));
    assert.ok(back, JSON.stringify(card));
    // A tag on the block list is replaced on the way in, so compare the rest.
    assert.deepEqual({ ...back, tag: 0, rivalTag: 0 }, { ...card, tag: 0, rivalTag: 0 });
  }
});

test('card link: the house bot is told apart from a player called BOT', () => {
  assert.equal(decodeCard(encodeCard({ ...CARD, rivalTag: 'HOUSE BOT' })).rivalTag, HOUSE_TAG);
  assert.equal(decodeCard(encodeCard({ ...CARD, rivalTag: 'House' })).rivalTag, HOUSE_TAG);
  assert.equal(decodeCard(encodeCard({ ...CARD, rivalTag: 'BOT' })).rivalTag, 'BOT');
  assert.equal(decodeCard(encodeCard({ ...CARD, rivalTag: 'HOU' })).rivalTag, 'HOU');
});

test('card link: the longest card still fits a QR code next to a long address', () => {
  const longest = encodeCard({ ...CARD, booth: '\u5929'.repeat(40) });
  assert.ok(longest.length <= MAX_CARD_LENGTH, `${longest.length}`);
  assert.equal(decodeCard(longest).booth, '\u5929'.repeat(16), 'cut between characters, never inside one');
  assert.doesNotThrow(() => qrMatrix(`https://${'x'.repeat(100)}/card.html#${longest}`));
  assert.ok(encodeCard(CARD).length <= 52, `${encodeCard(CARD).length}`);
});

// ---------- cleaning on the way in ----------

test('card link: values out of range are cleaned before they are packed', () => {
  const card = decodeCard(encodeCard({ tag: 'k<a>i!x', skills: [140, -3, NaN, 60.4], seed: -1, rivalTag: 'l e o', margin: 99999, day: '2026-02-30', booth: ' <b>Hi</b>\u0007\u202e there ' }));
  assert.deepEqual(card, { tag: 'KAI', skills: [100, 0, 0, 60, 0], seed: 4294967295, rivalTag: 'LEO', margin: 3200, day: null, booth: 'bHi/b there' });
  assert.equal(decodeCard(encodeCard({ ...CARD, tag: 'ass' })).tag, 'GG');
  for (const nothing of [null, undefined, 7, 'x', {}, []]) assert.ok(decodeCard(encodeCard(nothing)), String(nothing));
});

test('card link: the margin never puts the rival below the ground or above the top', () => {
  const low = decodeCard(encodeCard({ ...CARD, skills: [1, 0, 0, 0, 0], margin: 5000 }));
  assert.equal(low.margin, 20);
  const high = decodeCard(encodeCard({ ...CARD, skills: [100, 100, 100, 100, 100], margin: -5000 }));
  assert.equal(high.margin, 0);
  assert.equal(decodeCard(encodeCard({ ...CARD, skills: [0, 0, 0, 0, 0], margin: -MAX_CEILING })).margin, -MAX_CEILING);
});

// ---------- hostile links ----------

test('card link: broken and hostile text gives null, never an exception', () => {
  const good = encodeCard(CARD);
  const bad = [
    null, undefined, 42, {}, [], '', '#', 'x', '##' + good, good + 'A', good.slice(0, -1), good.slice(1), good + ' ', ` ${good}`,
    good.toLowerCase(), '<img src=x onerror=alert(1)>', '%3Cscript%3E', 'javascript:alert(1)', 'A'.repeat(40), '_'.repeat(91), 'A'.repeat(1e6),
    '\u0000'.repeat(30), '__proto__', 'constructor',
  ];
  for (const text of bad) assert.equal(decodeCard(text), null, String(text).slice(0, 60));
});

test('card link: any single changed character is noticed', () => {
  const good = encodeCard(CARD);
  for (let i = 0; i < good.length; i++) {
    for (const ch of ['A', 'z', '7', '_']) {
      if (good[i] === ch) continue;
      const got = decodeCard(good.slice(0, i) + ch + good.slice(i + 1));
      assert.equal(got, null, `position ${i} -> ${ch}`);
    }
  }
});

/** Builds a link with correct check bytes around any content, as an attacker could. */
function forge(bytes) {
  let h = 2166136261;
  for (const b of bytes) h = Math.imul(h ^ b, 16777619) >>> 0;
  h = (h ^ (h >>> 16)) & 0xffff;
  const bits = [...bytes, h >> 8, h & 255].map((b) => b.toString(2).padStart(8, '0')).join('');
  return (bits.match(/.{1,6}/g) || []).map((b) => CHARS[parseInt(b.padEnd(6, '0'), 2)]).join('');
}
const head = (flags, skills = [50, 50, 50, 50, 50]) => [0x10 | flags, 0x3c, 0x50, ...skills, 1, 2, 3, 4];

test('card link: a forged link with correct check bytes is still range-checked', () => {
  assert.ok(decodeCard(forge(head(0))), 'the forge itself works');
  const text = (s) => [...new TextEncoder().encode(s)];
  const cases = {
    'a score of 101': head(0, [101, 50, 50, 50, 50]),
    'a score of 255': head(0, [255, 255, 255, 255, 255]),
    'an unknown flag': head(8),
    'another format': [0x20, ...head(0).slice(1)],
    'house bot without a rival': head(2),
    'a tag that is no tag': [0x10, 0xff, 0xff, ...head(0).slice(3)],
    'an empty tag': [0x10, 0, 0, ...head(0).slice(3)],
    'a rival below the ground': [...head(1), 0x3c, 0x50, 0x27, 0x10],
    'a rival above the top': [...head(1), 0x3c, 0x50, 0x80, 0x00],
    'a day far away': [...head(4), 0xff, 0xff],
    'markup in the booth name': [...head(0), ...text('<script>alert(1)</script>')],
    'a direction override in the booth name': [...head(0), ...text('a\u202eb')],
    'a line break in the booth name': [...head(0), ...text('a\nb')],
    'broken UTF-8': [...head(0), 0xff, 0xfe, 0x41],
    'a booth name that is too long': [...head(0), ...text('x'.repeat(41))],
    'spaces around the booth name': [...head(0), ...text(' a ')],
  };
  for (const [name, bytes] of Object.entries(cases)) assert.equal(decodeCard(forge(bytes)), null, name);
});

test('card link: 3000 random texts never throw and never pass', () => {
  const rng = mulberry32(5);
  for (let i = 0; i < 3000; i++) {
    const text = Array.from({ length: randInt(rng, 0, 95) }, () => CHARS[randInt(rng, 0, 63)]).join('');
    assert.equal(decodeCard(text), null);
  }
});

// ---------- the challenge link ----------

test('challenge link: the seed text brings back exactly the same seed', () => {
  const rng = mulberry32(12);
  const seeds = [0, 1, 0x7fffffff, 0x80000000, 0xffffffff, 2166136261, ...Array.from({ length: 200 }, () => Math.floor(rng() * 4294967296))];
  for (const seed of seeds) {
    const text = seedText(seed);
    assert.match(text, /^[a-z0-9]{7,8}$/);
    assert.equal(seedFromString(text), seed);
  }
  assert.equal(seedText(99), seedText(99), 'the same seed gives the same link');
});

test('challenge link: the game reads it as the same drills and the same scores', () => {
  const query = new URLSearchParams(challengeQuery(CARD));
  const picked = chooseSeed({ demo: false, urlSeed: query.get('seed'), bot: false, daily: true, day: '2026-12-25', random: 1 });
  assert.deepEqual(picked, { seed: CARD.seed, daily: null });
  assert.equal(query.get('vs'), 'KAI-82.74.91.60.77');
});

const hasRival = existsSync(new URL('../src/rival.js', import.meta.url));
test('challenge link: the game parses the rival part', { skip: !hasRival && 'src/rival.js is not there yet' }, async () => {
  const { parseVs, formatVs, HOUSE_TAG: houseTag } = await import('../src/rival.js');
  assert.equal(HOUSE_TAG, houseTag);
  const vs = new URLSearchParams(challengeQuery(CARD)).get('vs');
  assert.equal(vs, formatVs(CARD.tag, CARD.skills));
  assert.deepEqual(parseVs(vs), { tag: CARD.tag, skills: CARD.skills });
});

// ---------- words ----------

test('card text: the duel line fits a win, a tie and a loss', () => {
  assert.deepEqual(duelText(CARD), { head: 'WON AGAINST LEO', by: 'by 420 m', win: true });
  assert.deepEqual(duelText({ ...CARD, margin: -1240, rivalTag: HOUSE_TAG }), { head: 'LOST TO HOUSE BOT', by: 'by 1,240 m', win: false });
  assert.deepEqual(duelText({ ...CARD, margin: 0 }), { head: 'LEVEL WITH LEO', by: 'to the meter', win: false });
  assert.equal(duelText({ ...CARD, rivalTag: null, margin: null }), null);
});

test('card text: the date is written the same way everywhere', () => {
  assert.equal(dayText('2026-12-24'), 'DEC 24, 2026');
  assert.equal(dayText('2027-01-02'), 'JAN 2, 2027');
  assert.equal(dayText('2026-02-30'), '');
  assert.equal(dayText(null), '');
});
