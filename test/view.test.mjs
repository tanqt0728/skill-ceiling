import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { esc, boardRows, boardRowsHTML, duelHTML, pipsHTML, placeText, importText, tallyHTML } from '../src/markup.js';
import { radarPoint, radarPolygon, radarSVG } from '../src/radar.js';
import { mergeEntries } from '../src/leaderboard.js';
import { createBot } from '../src/bot.js';
import { mulberry32 } from '../src/rng.js';
import { DRILLS } from '../src/run.js';
import { ARENA, DT } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const T0 = Date.UTC(2027, 0, 9, 10, 0, 0);
const rows = (n) =>
  mergeEntries([], Array.from({ length: n }, (_, i) => ({ id: `e${i}`, tag: `P${i}`, skills: [90 - i, 90 - i, 90 - i, 90 - i, 90 - i], archetype: 'The Flex', ts: T0 + i })));

// ---------- markup ----------

test('markup: text is escaped before it reaches the page', () => {
  assert.equal(esc('<img src=x onerror="a()">'), '&lt;img src=x onerror=&quot;a()&quot;&gt;');
  assert.equal(esc("O'Neil & co"), 'O&#39;Neil &amp; co');
  assert.equal(esc(null), '');
  assert.equal(esc(42), '42');
});

test('markup: the list shows the top rows, plus your own row when it is lower', () => {
  const list = rows(12);
  assert.deepEqual(boardRows(list, { limit: 5 }).map((r) => r.pos), [1, 2, 3, 4, 5]);
  const mine = boardRows(list, { limit: 5, highlightId: 'e8' });
  assert.deepEqual(mine.map((r) => r.pos), [1, 2, 3, 4, 5, 9]);
  assert.equal(mine[5].entry.id, 'e8');
  assert.equal(boardRows(list, { limit: 5, highlightId: 'e2' }).length, 5);
  assert.equal(boardRows(list, { limit: 5, highlightId: 'nope' }).length, 5);
  assert.deepEqual(boardRows([], { limit: 5 }), []);
});

test('markup: rows carry rank, tag, type and formatted score', () => {
  const html = boardRowsHTML(rows(3), { limit: 5, highlightId: 'e1' });
  assert.equal((html.match(/<li/g) || []).length, 3);
  assert.match(html, /<li><span class="pos">1<\/span><span class="tag">P0<\/span><span class="kind">The Flex<\/span><span class="score">9,000 m<\/span><\/li>/);
  assert.match(html, /<li class="me"><span class="pos">2<\/span>/);
  assert.equal(boardRowsHTML([]), '');
});

test('markup: place text uses the right ordinal', () => {
  assert.equal(placeText(1, 1), '1st of 1 today');
  assert.equal(placeText(2, 40), '2nd of 40 today');
  assert.equal(placeText(3, 40), '3rd of 40 today');
  assert.equal(placeText(4, 40), '4th of 40 today');
  assert.equal(placeText(11, 40), '11th of 40 today');
  assert.equal(placeText(12, 40), '12th of 40 today');
  assert.equal(placeText(13, 40), '13th of 40 today');
  assert.equal(placeText(21, 40), '21st of 40 today');
  assert.equal(placeText(112, 200), '112th of 200 today');
  assert.equal(placeText(0, 5), '');
  assert.equal(placeText(2, 9, "in today's daily"), "2nd of 9 in today's daily");
  assert.equal(placeText(0, 9, "in today's daily"), '');
});

test('markup: the import line says what was added and what did not fit', () => {
  assert.equal(importText({ read: 2, added: 1, leftOutFile: 0, leftOutBoard: 0 }, 500), 'Read 2 scores from the file: 1 added, 1 already on the board.');
  assert.equal(importText({ read: 1, added: 1 }, 500), 'Read 1 score from the file: 1 added, 0 already on the board.');
  assert.equal(
    importText({ read: 600, added: 489, leftOutFile: 111, leftOutBoard: 0 }, 500),
    "Read 600 scores from the file: 489 added, 0 already on the board. 111 scores left out to stay within 500 (111 from the file, 0 from the board), lowest from earlier days first; today's runs are kept.",
  );
  assert.match(importText({ read: 3, added: 3, leftOutFile: 0, leftOutBoard: 1 }, 500), / 1 score left out to stay within 500 \(0 from the file, 1 from the board\)/);
});

// ---------- radar chart ----------

test('markup: the duel shows both scores and marks who took each skill', () => {
  const taken = ['player', 'rival', 'tie', 'player', 'rival'];
  const html = duelHTML([81, 20, 50, 90, 1], [40, 60, 50, 10, 99], taken);
  assert.deepEqual([...html.matchAll(/<li class="(\w+)">/g)].map((m) => m[1]), taken);
  assert.match(html, /REACTION<\/span><b>81<\/b><i>40<\/i>/);
  assert.deepEqual([...tallyHTML(['player', 'tie']).matchAll(/class="(\w+)"/g)].map((m) => m[1]), ['player', 'tie', 'open', 'open', 'open']);
  for (const wins of [0, 1, 2, 3]) assert.equal(pipsHTML(wins).split('pip on').length - 1, wins);
  assert.equal(pipsHTML(1).split('class="pip').length - 1, 3);
});

test('radar: the first axis points up and a full score reaches the rim', () => {
  const [x, y] = radarPoint(0, 1);
  assert.ok(Math.abs(x - 120) < 1e-9);
  assert.ok(Math.abs(y - 38) < 1e-9);
  const [cx, cy] = radarPoint(3, 0);
  assert.ok(Math.abs(cx - 120) < 1e-9 && Math.abs(cy - 120) < 1e-9);
  for (let i = 0; i < 5; i++) {
    const [px, py] = radarPoint(i, 1);
    assert.ok(Math.abs(Math.hypot(px - 120, py - 120) - 82) < 1e-9);
  }
});

test('radar: the polygon has five points and grows with the scores', () => {
  const small = radarPolygon([10, 10, 10, 10, 10]).split(' ');
  const big = radarPolygon([100, 100, 100, 100, 100]).split(' ');
  assert.equal(small.length, 5);
  assert.equal(big.length, 5);
  const radius = (p) => { const [x, y] = p.split(',').map(Number); return Math.hypot(x - 120, y - 120); };
  assert.ok(small.every((p, i) => radius(p) < radius(big[i])));
  assert.ok(radarPolygon([0, 0, 0, 0, 0]).split(' ').every((p) => radius(p) > 0), 'a zero score still draws a point');
});

test('radar: a rival is a second, dashed outline', () => {
  const scores = [80, 70, 60, 50, 40];
  assert.ok(!radarSVG(scores).includes('stroke-dasharray'));
  const svg = radarSVG(scores, { rival: [10, 20, 30, 40, 50] });
  assert.match(svg, /stroke-dasharray/);
  assert.ok(svg.includes(radarPolygon([10, 20, 30, 40, 50])));
});

test('radar: the SVG is well formed and names every skill', () => {
  const svg = radarSVG([80, 100, 91, 100, 58]);
  assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'));
  for (const label of ['REACTION', 'AIM', 'TRACKING', 'AWARENESS', 'TIMING']) assert.ok(svg.includes(`>${label}<`), label);
  assert.match(svg, /aria-label="Skill chart: Reaction 80, Aim 100, Tracking 91, Awareness 100, Timing 58"/);
  assert.equal((svg.match(/<circle/g) || []).length, 5);
  assert.ok(!/NaN|undefined/.test(svg));
  assert.ok(!radarSVG(null).includes('NaN'));
  assert.ok(!radarSVG([1, 2, 3, 4, 5], { labels: false }).includes('<text'));
  assert.equal(radarSVG([50, 50, 50, 50, 50]), radarSVG([50, 50, 50, 50, 50]));
});

// ---------- bot ----------

test('bot: only ever sends move, down and up, inside the arena', () => {
  for (const def of DRILLS) {
    const bot = createBot(mulberry32(5), 0.6);
    const s = def.mod.create(mulberry32(5), ARENA);
    let steps = 0;
    while (!s.done && steps < 120 * 40) {
      for (const e of bot.act(s, DT)) {
        assert.ok(['move', 'down', 'up'].includes(e.type), `${def.id}: ${e.type}`);
        assert.ok(e.x >= -0.001 && e.x <= ARENA.w + 0.001 && e.y >= -0.001 && e.y <= ARENA.h + 0.001, `${def.id}: ${e.x},${e.y}`);
        def.mod.input(s, e);
      }
      def.mod.step(s, DT);
      steps += 1;
    }
    assert.equal(s.done, true, def.id);
  }
});

test('bot: does nothing without a drill or after it ends', () => {
  const bot = createBot(mulberry32(1), 0.5);
  assert.deepEqual(bot.act(null, DT), []);
  const s = DRILLS[1].mod.create(mulberry32(1), ARENA);
  s.done = true;
  assert.deepEqual(bot.act(s, DT), []);
});

// ---------- repository checks ----------

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === 'smoke-shots') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const files = walk(ROOT);
const rel = (f) => relative(ROOT, f).split('\\').join('/');

test('offline cache: the service worker lists every file the pages load', () => {
  const sw = readFileSync(join(ROOT, 'sw.js'), 'utf8');
  const listed = [...sw.matchAll(/^\s+'([^']+)',$/gm)].map((m) => m[1]).filter((p) => p !== './');
  assert.ok(listed.length > 20);
  for (const p of listed) assert.ok(existsSync(join(ROOT, p)), `sw.js lists a missing file: ${p}`);
  const needed = files.map(rel).filter((p) => p.startsWith('src/') || ['index.html', 'board.html', 'card.html', 'styles.css', 'board.css', 'card.css', 'icon.svg', 'manifest.webmanifest'].includes(p));
  for (const p of needed) assert.ok(listed.includes(p), `sw.js does not cache ${p}`);
  assert.equal(new Set(listed).size, listed.length, 'duplicate entries');
});

test('modules: every relative import points at a file that exists', () => {
  for (const f of files.filter((p) => /\.(js|mjs)$/.test(p))) {
    const text = readFileSync(f, 'utf8');
    for (const m of text.matchAll(/from\s+'(\.{1,2}\/[^']+)'/g)) {
      assert.ok(existsSync(join(f, '..', m[1])), `${rel(f)} imports missing ${m[1]}`);
    }
  }
});

test('game logic stays free of browser APIs', () => {
  const pure = files.map(rel).filter((p) => /^src\/(drills\/)?[a-z]+\.js$/.test(p) && !['src/main.js', 'src/board.js', 'src/card.js', 'src/audio.js'].includes(p));
  assert.ok(pure.length >= 13, `found ${pure.length}`);
  for (const p of pure) {
    const text = readFileSync(join(ROOT, p), 'utf8');
    assert.ok(!/\b(document|window|localStorage|navigator|requestAnimationFrame)\b/.test(text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), `${p} touches a browser API`);
  }
});

test('no personal data or machine paths in the repository', () => {
  const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/;
  const drivePath = /\b[A-Za-z]:(\\{1,2}|\/)(?!Program Files)[A-Za-z]/; // any folder on a drive
  const homePath = /\/(home|Users)\/[A-Za-z0-9._-]+\//;
  for (const f of files.filter((p) => /\.(js|mjs|html|css|md|json|svg|webmanifest|txt)$/i.test(p) || /LICENSE$/.test(p))) {
    // This file holds the patterns themselves; the plan is in .gitignore and never leaves this computer.
    if (['test/view.test.mjs', 'V2-SPEC.md'].includes(rel(f))) continue;
    const text = readFileSync(f, 'utf8');
    assert.ok(!email.test(text), `${rel(f)} contains an email address`);
    assert.ok(!drivePath.test(text), `${rel(f)} contains a Windows path of one computer`);
    assert.ok(!homePath.test(text), `${rel(f)} contains a home folder path`);
  }
});

test('license and readme are in place', () => {
  const license = readFileSync(join(ROOT, 'LICENSE'), 'utf8');
  assert.match(license, /^MIT License/);
  assert.match(license, /Copyright \(c\) 2026 David Tan/);
  assert.ok(existsSync(join(ROOT, 'README.md')));
  assert.ok(existsSync(join(ROOT, 'ASSETS.md')));
});

test('pages reference only local files (no CDN, no tracker)', () => {
  for (const page of ['index.html', 'board.html', 'card.html']) {
    const html = readFileSync(join(ROOT, page), 'utf8');
    const urls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(urls.length >= 3);
    for (const u of urls) {
      assert.ok(!/^(https?:)?\/\//.test(u), `${page} loads a remote file: ${u}`);
      assert.ok(existsSync(join(ROOT, u)), `${page} references a missing file: ${u}`);
    }
  }
  for (const f of files.filter((p) => /src[\\/].*\.js$/.test(p))) {
    const text = readFileSync(f, 'utf8');
    assert.ok(!/\bfetch\(|XMLHttpRequest|sendBeacon|new WebSocket/.test(text), `${rel(f)} talks to a network`);
  }
});

test('pages: the new tagline is in place, without the old one and without em dashes', () => {
  assert.match(readFileSync(join(ROOT, 'index.html'), 'utf8'), /Beat the player before you\./);
  for (const page of ['index.html', 'board.html', 'card.html', 'manifest.webmanifest', 'src/main.js', 'src/words.js', 'src/run.js']) {
    const text = readFileSync(join(ROOT, page), 'utf8');
    assert.ok(!/pro tryout/i.test(text), `${page} still says it`);
    assert.ok(!text.includes('\u2014'), `${page} has an em dash`);
  }
});
