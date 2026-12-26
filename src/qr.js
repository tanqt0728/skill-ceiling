// A small QR Code encoder, written for this game so that no library is needed.
// It covers what a link needs: byte mode, error level M, versions 1 to 10
// (up to 213 bytes). Pure logic, following ISO/IEC 18004.

/**
 * Error level M, versions 1 to 10 (index = version):
 * [error codewords per block, blocks in group 1, data codewords in each, blocks in group 2].
 * A block in group 2 holds one data codeword more than a block in group 1.
 */
const LEVEL_M = [
  null,
  [10, 1, 16, 0], [16, 1, 28, 0], [26, 1, 44, 0], [18, 2, 32, 0], [24, 2, 43, 0],
  [16, 4, 27, 0], [18, 4, 31, 0], [22, 2, 38, 2], [22, 3, 36, 2], [26, 4, 43, 1],
];

/** Centers of the alignment patterns on both axes, by version. */
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

export const MAX_VERSION = 10;

const dataCodewords = (version) => {
  const [, n1, k1, n2] = LEVEL_M[version];
  return n1 * k1 + n2 * (k1 + 1);
};

/** Longest text of a version, in bytes. The header takes 4 bits plus the length field. */
export const capacity = (version) => dataCodewords(version) - (version < 10 ? 2 : 3);

export const MAX_BYTES = capacity(MAX_VERSION);

// ---------- Reed-Solomon over GF(256), polynomial 0x11d ----------

const EXP = new Uint8Array(510);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  EXP[i + 255] = x;
  LOG[x] = i;
  x = (x << 1) ^ (x & 0x80 ? 0x11d : 0);
}
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

/**
 * The `count` error codewords of a data block.
 * @param {ArrayLike<number>} data
 * @param {number} count
 * @returns {number[]}
 */
export function errorCodewords(data, count) {
  // Generator polynomial (x - a^0)(x - a^1)..., leading 1 left out.
  let gen = [1];
  for (let i = 0; i < count; i++) {
    const next = new Array(gen.length + 1).fill(0);
    gen.forEach((c, j) => {
      next[j] ^= c;
      next[j + 1] ^= mul(c, EXP[i]);
    });
    gen = next;
  }
  const rest = new Array(count).fill(0);
  for (const byte of data) {
    const lead = byte ^ rest.shift();
    rest.push(0);
    for (let j = 0; j < count; j++) rest[j] ^= mul(gen[j + 1], lead);
  }
  return rest;
}

// ---------- format and version information ----------

/** Value followed by its BCH check bits. */
function withCheck(value, bits, poly) {
  const degree = 31 - Math.clz32(poly);
  let rest = value << degree;
  for (let i = bits - 1; i >= 0; i--) if ((rest >> (i + degree)) & 1) rest ^= poly << i;
  return (value << degree) | rest;
}

/** The 15 format bits for level M (00) and a mask, already masked. */
export const formatBits = (mask) => withCheck(mask, 5, 0x537) ^ 0x5412;

/** The 18 version bits (used from version 7 up). */
export const versionBits = (version) => withCheck(version, 6, 0x1f25);

// ---------- text to codewords ----------

function pickVersion(length) {
  for (let v = 1; v <= MAX_VERSION; v++) if (length <= capacity(v)) return v;
  throw new RangeError(`Text is too long for a QR code: ${length} bytes, ${MAX_BYTES} at most`);
}

/** Header, bytes, terminator and padding of one symbol. */
function dataBytes(bytes, version) {
  const bits = [];
  const push = (value, count) => { for (let i = count - 1; i >= 0; i--) bits.push((value >> i) & 1); };
  push(0b0100, 4); // byte mode
  push(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  const total = dataCodewords(version);
  push(0, Math.min(4, total * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const out = [];
  for (let i = 0; i < bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; out.length < total; pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

/** Splits the data into blocks, adds error codewords and interleaves both. */
function interleave(data, version) {
  const [ecc, n1, k1, n2] = LEVEL_M[version];
  const blocks = [];
  for (let i = 0, at = 0; i < n1 + n2; i++) {
    const size = i < n1 ? k1 : k1 + 1;
    blocks.push(data.slice(at, at + size));
    at += size;
  }
  const checks = blocks.map((b) => errorCodewords(b, ecc));
  const out = [];
  for (let i = 0; i <= k1; i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < ecc; i++) for (const c of checks) out.push(c[i]);
  return out;
}

// ---------- the matrix ----------

const MASKS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** Finder, timing, alignment and version patterns. `null` marks a free module. */
function fixedPatterns(version) {
  const size = 17 + 4 * version;
  const m = Array.from({ length: size }, () => new Array(size).fill(null));
  const square = (row, col, reach, isDark) => {
    for (let dr = -reach; dr <= reach; dr++) {
      for (let dc = -reach; dc <= reach; dc++) {
        const r = row + dr;
        const c = col + dc;
        if (r >= 0 && c >= 0 && r < size && c < size) m[r][c] = isDark(Math.max(Math.abs(dr), Math.abs(dc)));
      }
    }
  };
  // Finders with their light separator (distance 4 from the center).
  for (const [r, c] of [[3, 3], [3, size - 4], [size - 4, 3]]) square(r, c, 4, (d) => d !== 2 && d !== 4);
  for (let i = 8; i < size - 8; i++) {
    m[6][i] = i % 2 === 0;
    m[i][6] = i % 2 === 0;
  }
  const last = size - 7;
  for (const r of ALIGN[version]) {
    for (const c of ALIGN[version]) {
      const onFinder = (r === 6 && c === 6) || (r === 6 && c === last) || (r === last && c === 6);
      if (!onFinder) square(r, c, 2, (d) => d !== 1);
    }
  }
  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      m[a][b] = dark;
      m[b][a] = dark;
    }
  }
  drawFormat(m, 0); // reserves the format modules; the real mask is written later
  return m;
}

function drawFormat(m, mask) {
  const size = m.length;
  const bits = formatBits(mask);
  for (let i = 0; i < 15; i++) {
    const dark = ((bits >> i) & 1) === 1;
    // First copy, around the top left finder (it steps over the timing lines).
    if (i < 6) m[i][8] = dark;
    else if (i < 8) m[i + 1][8] = dark;
    else if (i === 8) m[8][7] = dark;
    else m[8][14 - i] = dark;
    // Second copy, split between the other two finders.
    if (i < 8) m[8][size - 1 - i] = dark;
    else m[size - 15 + i][8] = dark;
  }
  m[size - 8][8] = true; // always dark
}

/** Free modules in reading order: column pairs from the right, up and down in turn. */
function dataPath(m) {
  const size = m.length;
  const path = [];
  let up = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right = 5; // the vertical timing line is skipped
    for (let i = 0; i < size; i++) {
      const r = up ? size - 1 - i : i;
      for (const c of [right, right - 1]) if (m[r][c] === null) path.push([r, c]);
    }
    up = !up;
  }
  return path;
}

/** The four penalty rules of the standard; the mask with the lowest sum is used. */
export function penalty(m) {
  const size = m.length;
  let total = 0;
  let dark = 0;
  const line = (at) => {
    let run = 0;
    let history = 0; // the last 11 modules as bits
    for (let i = 0; i < size; i++) {
      run = i && at(i) === at(i - 1) ? run + 1 : 1;
      if (run === 5) total += 3;
      else if (run > 5) total += 1;
      history = ((history << 1) | (at(i) ? 1 : 0)) & 0x7ff;
      if (i >= 10 && (history === 0b10111010000 || history === 0b00001011101)) total += 40;
    }
  };
  for (let k = 0; k < size; k++) {
    line((i) => m[k][i]);
    line((i) => m[i][k]);
    for (let c = 0; c < size; c++) {
      if (m[k][c]) dark += 1;
      if (k && c && m[k][c] === m[k - 1][c] && m[k][c] === m[k][c - 1] && m[k][c] === m[k - 1][c - 1]) total += 3;
    }
  }
  return total + Math.floor(Math.abs((dark / (size * size)) * 100 - 50) / 5) * 10;
}

/**
 * The QR code of a text as rows of modules, true = dark, without a quiet zone.
 * The smallest version that fits is used.
 * @param {string} text at most MAX_BYTES bytes in UTF-8, else a RangeError
 * @returns {boolean[][]}
 */
export function qrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text));
  const version = pickVersion(bytes.length);
  const words = interleave(dataBytes(bytes, version), version);
  const base = fixedPatterns(version);
  const path = dataPath(base);
  let best = null;
  let bestPenalty = Infinity;
  MASKS.forEach((mask, id) => {
    const m = base.map((row) => row.slice());
    path.forEach(([r, c], i) => {
      const bit = i < words.length * 8 ? (words[i >> 3] >> (7 - (i & 7))) & 1 : 0; // a few spare modules stay 0
      m[r][c] = (bit === 1) !== mask(r, c);
    });
    drawFormat(m, id);
    const p = penalty(m);
    if (p < bestPenalty) {
      best = m;
      bestPenalty = p;
    }
  });
  return best;
}

const attr = (v) => String(v).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

/**
 * The QR code as an SVG string with sharp edges and its quiet zone.
 * @param {string} text
 * @param {{size?: number, quiet?: number, dark?: string, light?: string}} [opt]
 *   size: width and height in pixels (left out: the box decides);
 *   quiet: light border in modules, the standard asks for 4;
 *   light: background color, or '' for none
 */
export function qrSVG(text, { size, quiet = 4, dark = '#0a0f2a', light = '#ffffff' } = {}) {
  const m = qrMatrix(text);
  const full = m.length + quiet * 2;
  let d = '';
  m.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      if (!row[c]) continue;
      const from = c;
      while (row[c + 1]) c += 1;
      d += `M${from + quiet} ${r + quiet}h${c - from + 1}v1H${from + quiet}z`;
    }
  });
  const box = size ? ` width="${Number(size)}" height="${Number(size)}"` : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}"${box} shape-rendering="crispEdges" role="img" aria-label="QR code">` +
    (light ? `<rect width="${full}" height="${full}" fill="${attr(light)}"/>` : '') +
    `<path d="${d}" fill="${attr(dark)}"/></svg>`
  );
}
