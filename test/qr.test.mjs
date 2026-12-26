// The QR encoder is checked in three ways: against published numbers, against
// the tables of the standard, and by a decoder written here on its own. The
// decoder shares no code and no tables with src/qr.js: it multiplies in GF(256)
// bit by bit, finds the function modules from distances, and corrects errors.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MAX_BYTES, MAX_VERSION, capacity, errorCodewords, formatBits, penalty, qrMatrix, qrSVG, versionBits } from '../src/qr.js';
import { mulberry32, randInt } from '../src/rng.js';

// ---------- numbers from the standard (error level M) ----------

const TOTAL_CODEWORDS = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
const BYTE_CAPACITY_M = [0, 14, 26, 42, 62, 84, 106, 122, 152, 180, 213];
// Block layout as "blocks x (total, data)".
const BLOCKS_M = [
  [], [[1, 26, 16]], [[1, 44, 28]], [[1, 70, 44]], [[2, 50, 32]], [[2, 67, 43]],
  [[4, 43, 27]], [[4, 49, 31]], [[2, 60, 38], [2, 61, 39]], [[3, 58, 36], [2, 59, 37]], [[4, 69, 43], [1, 70, 44]],
];
const FORMAT_M = ['101010000010010', '101000100100101', '101111001111100', '101101101001011', '100010111111001', '100000011001110', '100111110010111', '100101010100000'];
const VERSION_INFO = { 7: '000111110010010100', 8: '001000010110111100', 9: '001001101010011001', 10: '001010010011010011' };
const ALIGNMENT = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };

// ---------- an independent decoder ----------

/** GF(256) product by shift and add. */
function gmul(a, b) {
  let out = 0;
  for (let x = a, y = b; y; y >>= 1) {
    if (y & 1) out ^= x;
    x <<= 1;
    if (x > 255) x ^= 0x11d;
  }
  return out;
}
const gpow = (n) => { let v = 1; for (let i = 0; i < n; i++) v = gmul(v, 2); return v; };
const ginv = (a) => { for (let b = 1; b < 256; b++) if (gmul(a, b) === 1) return b; throw new Error('no inverse of 0'); };

/** One value per error codeword; all zero means the block is a valid codeword. */
function syndromes(block, eccCount) {
  return Array.from({ length: eccCount }, (_, i) => {
    const x = gpow(i);
    return block.reduce((acc, byte) => gmul(acc, x) ^ byte, 0);
  });
}

/** Repairs one wrong byte from the first syndromes, as a reader would. */
function repairOne(block, eccCount) {
  const s = syndromes(block, eccCount);
  if (s.every((v) => v === 0)) return block;
  const ratio = gmul(s[1], ginv(s[0]));
  for (let power = 0; power < block.length; power++) {
    if (gpow(power) !== ratio) continue;
    const fixed = [...block];
    fixed[block.length - 1 - power] ^= s[0];
    assert.ok(syndromes(fixed, eccCount).every((v) => v === 0), 'not a single wrong byte');
    return fixed;
  }
  throw new Error('no such position');
}

const maskFormula = (id, i, j) => [
  (i + j) % 2, i % 2, j % 3, (i + j) % 3, (Math.trunc(i / 2) + Math.trunc(j / 3)) % 2,
  (i * j) % 2 + (i * j) % 3, ((i * j) % 2 + (i * j) % 3) % 2, ((i + j) % 2 + (i * j) % 3) % 2,
][id] === 0;

/** True when a module carries no data: finders, separators, timing, alignment, format and version areas. */
function isFunction(version, r, c) {
  const n = 17 + 4 * version;
  if (r === 6 || c === 6) return true;
  if ((r < 9 && c < 9) || (r < 9 && c >= n - 8) || (r >= n - 8 && c < 9)) return true;
  if (version >= 7 && ((r < 6 && c >= n - 11) || (c < 6 && r >= n - 11))) return true;
  for (const a of ALIGNMENT[version]) {
    for (const b of ALIGNMENT[version]) {
      const corner = (a === 6 && b === 6) || (a === 6 && b === n - 7) || (a === n - 7 && b === 6);
      if (!corner && Math.abs(r - a) < 3 && Math.abs(c - b) < 3) return true;
    }
  }
  return false;
}

const bitText = (list) => list.map((v) => (v ? '1' : '0')).join('');

/** Reads a matrix back. Returns the text and what was found on the way. */
function decode(m, { repair = false } = {}) {
  const n = m.length;
  const version = (n - 17) / 4;
  assert.ok(Number.isInteger(version) && version >= 1 && version <= 10, `size ${n}`);
  assert.ok(m.every((row) => row.length === n && row.every((v) => typeof v === 'boolean')), 'a square of booleans');

  // Format information, most significant bit first, both copies.
  const first = [];
  for (let c = 0; c <= 8; c++) if (c !== 6) first.push(m[8][c]);
  for (let r = 7; r >= 0; r--) if (r !== 6) first.push(m[r][8]);
  const second = [];
  for (let r = n - 1; r >= n - 7; r--) second.push(m[r][8]);
  for (let c = n - 8; c < n; c++) second.push(m[8][c]);
  assert.equal(bitText(first), bitText(second), 'both format copies agree');
  const mask = FORMAT_M.indexOf(bitText(first));
  assert.ok(mask >= 0, `format bits ${bitText(first)} are not in the level M table`);
  assert.equal(m[n - 8][8], true, 'the module that is always dark');

  // Version information, both copies.
  if (version >= 7) {
    const a = [];
    const b = [];
    for (let i = 17; i >= 0; i--) {
      a.push(m[Math.trunc(i / 3)][n - 11 + (i % 3)]);
      b.push(m[n - 11 + (i % 3)][Math.trunc(i / 3)]);
    }
    assert.equal(bitText(a), VERSION_INFO[version]);
    assert.equal(bitText(b), VERSION_INFO[version]);
  }

  // Data modules in zigzag order.
  const bits = [];
  let col = n - 1;
  let dir = -1;
  while (col > 0) {
    if (col === 6) col -= 1;
    for (let r = dir < 0 ? n - 1 : 0; r >= 0 && r < n; r += dir) {
      for (const c of [col, col - 1]) if (!isFunction(version, r, c)) bits.push(m[r][c] !== maskFormula(mask, r, c) ? 1 : 0);
    }
    dir = -dir;
    col -= 2;
  }
  const spare = bits.length - TOTAL_CODEWORDS[version] * 8;
  assert.equal(spare, version === 1 || version >= 7 ? 0 : 7, 'remainder bits');
  assert.ok(bits.slice(bits.length - spare).every((b) => b === 0));
  const words = [];
  for (let i = 0; i < TOTAL_CODEWORDS[version]; i++) words.push(parseInt(bits.slice(i * 8, i * 8 + 8).join(''), 2));

  // Back into blocks, then the Reed-Solomon check.
  const blocks = BLOCKS_M[version].flatMap(([count, total, data]) => Array.from({ length: count }, () => ({ total, data, bytes: [] })));
  const longest = Math.max(...blocks.map((b) => b.data));
  let at = 0;
  for (let i = 0; i < longest; i++) for (const b of blocks) if (i < b.data) b.bytes.push(words[at++]);
  const ecc = blocks[0].total - blocks[0].data;
  for (let i = 0; i < ecc; i++) for (const b of blocks) b.bytes.push(words[at++]);
  assert.equal(at, words.length);
  const clean = blocks.map((b) => {
    if (repair) return repairOne(b.bytes, ecc);
    assert.ok(syndromes(b.bytes, ecc).every((v) => v === 0), 'Reed-Solomon syndromes are zero');
    return b.bytes;
  });

  // The segment: mode, length, bytes, terminator, padding.
  const data = clean.flatMap((bytes, i) => bytes.slice(0, blocks[i].data));
  const stream = data.map((v) => v.toString(2).padStart(8, '0')).join('');
  assert.equal(stream.slice(0, 4), '0100', 'byte mode');
  const lengthBits = version < 10 ? 8 : 16;
  const length = parseInt(stream.slice(4, 4 + lengthBits), 2);
  const start = 4 + lengthBits;
  const bytes = Array.from({ length }, (_, i) => parseInt(stream.slice(start + i * 8, start + i * 8 + 8), 2));
  const rest = stream.slice(start + length * 8);
  assert.match(rest, /^0{0,4}/);
  if (rest.length >= 8) {
    assert.ok(rest.startsWith('0000'), 'terminator');
    const padding = rest.slice(4).match(/.{8}/g) || [];
    padding.forEach((p, i) => assert.equal(p, i % 2 ? '00010001' : '11101100', 'padding'));
  }
  return { text: new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes)), version, mask, length };
}

const ascii = (rng, length) => Array.from({ length }, () => String.fromCharCode(randInt(rng, 32, 126))).join('');

// ---------- published numbers ----------

test('qr: error codewords match two published examples', () => {
  // ISO/IEC 18004 annex, symbol 1-M for "01234567".
  assert.deepEqual(
    errorCodewords([0x10, 0x20, 0x0c, 0x56, 0x61, 0x80, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11], 10),
    [0xa5, 0x24, 0xd4, 0xc1, 0xed, 0x36, 0xc7, 0x87, 0x2c, 0x55],
  );
  // The widely used teaching example, symbol 1-M for "HELLO WORLD".
  assert.deepEqual(
    errorCodewords([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17], 10),
    [196, 35, 39, 119, 235, 215, 231, 226, 93, 23],
  );
});

test('qr: format bits match the table of the standard for level M', () => {
  FORMAT_M.forEach((bits, mask) => assert.equal(formatBits(mask).toString(2).padStart(15, '0'), bits, `mask ${mask}`));
});

test('qr: version bits match the table of the standard', () => {
  for (const [version, bits] of Object.entries(VERSION_INFO)) assert.equal(versionBits(Number(version)).toString(2).padStart(18, '0'), bits, `version ${version}`);
});

test('qr: byte capacities match the table of the standard for level M', () => {
  assert.equal(MAX_VERSION, 10);
  assert.equal(MAX_BYTES, 213);
  for (let v = 1; v <= 10; v++) assert.equal(capacity(v), BYTE_CAPACITY_M[v], `version ${v}`);
  for (let v = 1; v <= 10; v++) {
    const sum = BLOCKS_M[v].reduce((n, [count, total]) => n + count * total, 0);
    assert.equal(sum, TOTAL_CODEWORDS[v], `the test's own table, version ${v}`);
  }
});

// ---------- structure ----------

test('qr: finders, separators, timing lines and alignment patterns are in place in every version', () => {
  const FINDER = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];
  const ALIGNED = ['11111', '10001', '10101', '10001', '11111'];
  for (let v = 1; v <= 10; v++) {
    const m = qrMatrix('x'.repeat(BYTE_CAPACITY_M[v]));
    const n = m.length;
    assert.equal(n, 17 + 4 * v);
    const patch = (r, c, h, w) => Array.from({ length: h }, (_, i) => bitText(m[r + i].slice(c, c + w)));
    assert.deepEqual(patch(0, 0, 7, 7), FINDER);
    assert.deepEqual(patch(0, n - 7, 7, 7), FINDER);
    assert.deepEqual(patch(n - 7, 0, 7, 7), FINDER);
    for (let i = 0; i < 8; i++) {
      for (const [r, c] of [[7, i], [i, 7], [7, n - 1 - i], [i, n - 8], [n - 8, i], [n - 1 - i, 7]]) assert.equal(m[r][c], false, `separator ${r},${c} in version ${v}`);
    }
    for (let i = 8; i < n - 8; i++) {
      assert.equal(m[6][i], i % 2 === 0);
      assert.equal(m[i][6], i % 2 === 0);
    }
    for (const r of ALIGNMENT[v]) {
      for (const c of ALIGNMENT[v]) {
        if ((r === 6 && c === 6) || (r === 6 && c === n - 7) || (r === n - 7 && c === 6)) continue;
        assert.deepEqual(patch(r - 2, c - 2, 5, 5), ALIGNED, `alignment ${r},${c} in version ${v}`);
      }
    }
  }
});

// ---------- reading codes back ----------

test('qr: the smallest version that fits is used, and every edge length reads back', () => {
  const rng = mulberry32(41);
  for (let v = 1; v <= 10; v++) {
    for (const length of [BYTE_CAPACITY_M[v - 1] + 1, BYTE_CAPACITY_M[v] - 1, BYTE_CAPACITY_M[v]]) {
      const text = ascii(rng, length);
      const got = decode(qrMatrix(text));
      assert.equal(got.version, v, `${length} bytes`);
      assert.equal(got.text, text);
    }
  }
  assert.equal(decode(qrMatrix('')).text, '');
});

test('qr: 300 random texts read back, with every version and every mask', () => {
  const rng = mulberry32(2026);
  const versions = new Set();
  const masks = new Set();
  for (let i = 0; i < 300; i++) {
    const text = ascii(rng, 1 + (i % MAX_BYTES));
    const got = decode(qrMatrix(text));
    assert.equal(got.text, text);
    versions.add(got.version);
    masks.add(got.mask);
  }
  assert.equal(versions.size, 10);
  assert.equal(masks.size, 8);
});

test('qr: a real link and text outside ASCII read back as UTF-8', () => {
  for (const text of ['https://example.test/skill-ceiling/card.html#AXyz_-019', 'Caf\u00e9 \u5929\u7a7a \u2601', '\ud83d\ude80'.repeat(53)]) {
    const got = decode(qrMatrix(text));
    assert.equal(got.text, text);
    assert.equal(got.length, new TextEncoder().encode(text).length);
  }
});

test('qr: a wrong module breaks the check, and a reader can still repair it', () => {
  const rng = mulberry32(8);
  for (let v = 1; v <= 10; v++) {
    const text = ascii(rng, BYTE_CAPACITY_M[v]);
    const m = qrMatrix(text);
    const n = m.length;
    m[n - 1][n - 1] = !m[n - 1][n - 1]; // the first bit of the first codeword
    assert.throws(() => decode(m), /syndromes/);
    assert.equal(decode(m, { repair: true }).text, text, `version ${v}`);
  }
});

test('qr: too much text is refused with a clear message', () => {
  assert.throws(() => qrMatrix('x'.repeat(214)), RangeError);
  assert.throws(() => qrMatrix('\u00e9'.repeat(107)), /214 bytes, 213 at most/);
});

test('qr: the same text always gives the same code', () => {
  assert.deepEqual(qrMatrix('same'), qrMatrix('same'));
});

test('qr: the penalty follows the four rules of the standard', () => {
  const grid = (n, f) => Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => f(r, c)));
  // A checkerboard has no runs, no blocks and an even balance.
  assert.equal(penalty(grid(20, (r, c) => (r + c) % 2 === 0)), 0);
  // All dark, 10 x 10: 20 lines of ten (3 + 5), 81 blocks of 2 x 2, balance 50 points off.
  assert.equal(penalty(grid(10, () => true)), 20 * 8 + 81 * 3 + 100);
  // One row with the finder look-alike 1011101 0000, on a checkerboard-like background.
  const plain = grid(21, (r, c) => (r + c) % 2 === 0);
  const marked = plain.map((row) => [...row]);
  '10111010000'.split('').forEach((b, i) => { marked[10][i] = b === '1'; });
  assert.ok(penalty(marked) >= penalty(plain) + 40);
});

// ---------- the picture ----------

/** Paints the SVG path back into a grid. */
function fromSVG(svg) {
  const full = Number(/viewBox="0 0 (\d+) \1"/.exec(svg)[1]);
  const grid = Array.from({ length: full }, () => new Array(full).fill(false));
  for (const [, x, y, w, back] of svg.matchAll(/M(\d+) (\d+)h(\d+)v1H(\d+)z/g)) {
    assert.equal(x, back);
    for (let i = 0; i < Number(w); i++) grid[Number(y)][Number(x) + i] = true;
  }
  return grid;
}

test('qr: the SVG shows the same modules inside a light border of four', () => {
  const text = 'https://example.test/skill-ceiling/';
  const m = qrMatrix(text);
  const svg = qrSVG(text, { size: 240 });
  const grid = fromSVG(svg);
  assert.equal(grid.length, m.length + 8);
  grid.forEach((row, r) => row.forEach((dark, c) => {
    const inside = r >= 4 && c >= 4 && r < m.length + 4 && c < m.length + 4;
    assert.equal(dark, inside ? m[r - 4][c - 4] : false);
  }));
  assert.match(svg, / width="240" height="240"/);
  assert.match(svg, /<rect width="37" height="37" fill="#ffffff"\/>/);
  assert.equal(fromSVG(qrSVG(text, { quiet: 2 })).length, m.length + 4);
  assert.ok(!qrSVG(text, { light: '' }).includes('<rect'));
  assert.ok(!qrSVG(text).includes('width="NaN"'));
  assert.ok(!qrSVG(text, { dark: '"><script>' }).includes('<script>'));
});
