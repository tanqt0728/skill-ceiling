// End-to-end smoke test. Starts the static server, starts a headless Chrome
// (or Edge) with its own throw-away profile, then plays the game through the
// Chrome DevTools Protocol with real mouse, touch and keyboard events.
// It fails if the page logs any error, throws, or requests a missing file.
//
//   node tools/smoke.mjs                 quick pass
//   node tools/smoke.mjs --shots out     also save screenshots into ./out
//   node tools/smoke.mjs --soak 20       play 20 fast bot runs back to back
//   CHROME_PATH=/path/to/chrome node tools/smoke.mjs
//
// No packages are needed: Node 22+ has a WebSocket client built in.

import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const argOf = (name, fallback = null) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const SHOTS = argOf('--shots') ? resolve(argOf('--shots')) : null;
const SOAK = Number(argOf('--soak', '3'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('[smoke]', ...a);

function findBrowser() {
  const env = process.env;
  const list = [
    env.CHROME_PATH,
    env.PROGRAMFILES && join(env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'),
    env['PROGRAMFILES(X86)'] && join(env['PROGRAMFILES(X86)'], 'Google/Chrome/Application/chrome.exe'),
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
    env['PROGRAMFILES(X86)'] && join(env['PROGRAMFILES(X86)'], 'Microsoft/Edge/Application/msedge.exe'),
    env.PROGRAMFILES && join(env.PROGRAMFILES, 'Microsoft/Edge/Application/msedge.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  const found = list.find((p) => existsSync(p));
  if (!found) throw new Error('No Chrome or Edge found. Set CHROME_PATH to the browser executable.');
  return found;
}

const freePort = () =>
  new Promise((res, rej) => {
    const s = createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
  });

async function waitFor(fn, what, timeoutMs = 15000, everyMs = 50) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(everyMs);
  }
}

// ---------- minimal DevTools Protocol client ----------

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.handlers = [];
    ws.addEventListener('message', (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(`${msg.error.message} ${msg.error.data || ''}`));
        else res(msg.result);
      } else if (msg.method) {
        for (const h of this.handlers) h(msg);
      }
    });
  }

  static connect(url) {
    return new Promise((res, rej) => {
      const ws = new WebSocket(url);
      ws.addEventListener('open', () => res(new CDP(ws)));
      ws.addEventListener('error', () => rej(new Error('Could not connect to the browser')));
    });
  }

  send(method, params = {}, sessionId) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }

  on(handler) { this.handlers.push(handler); }
}

class Tab {
  constructor(cdp, sessionId, name, problems) {
    this.cdp = cdp;
    this.sessionId = sessionId;
    this.name = name;
    cdp.on((msg) => {
      if (msg.sessionId !== sessionId) return;
      const p = msg.params;
      if (msg.method === 'Runtime.exceptionThrown') {
        problems.push(`${name}: exception: ${p.exceptionDetails.exception?.description || p.exceptionDetails.text}`);
      } else if (msg.method === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'warning' || p.type === 'assert')) {
        problems.push(`${name}: console.${p.type}: ${p.args.map((a) => a.value ?? a.description).join(' ')}`);
      } else if (msg.method === 'Log.entryAdded' && (p.entry.level === 'error' || p.entry.level === 'warning')) {
        problems.push(`${name}: log ${p.entry.level}: ${p.entry.text} ${p.entry.url || ''}`);
      } else if (msg.method === 'Network.responseReceived' && p.response.status >= 400) {
        problems.push(`${name}: HTTP ${p.response.status} ${p.response.url}`);
      } else if (msg.method === 'Network.loadingFailed' && !p.canceled && !this.allowNetFail) {
        problems.push(`${name}: request failed: ${p.errorText}`);
      } else if (msg.method === 'Page.loadEventFired') {
        this.loaded = true;
      }
    });
  }

  static async open(cdp, name, problems) {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const tab = new Tab(cdp, sessionId, name, problems);
    for (const domain of ['Page', 'Runtime', 'Log', 'Network']) await tab.send(`${domain}.enable`);
    return tab;
  }

  send(method, params) { return this.cdp.send(method, params, this.sessionId); }

  /** A hidden tab stops drawing frames, so bring the tab in use to the front. */
  front() { return this.send('Page.bringToFront'); }

  async goto(url) {
    this.loaded = false;
    await this.send('Page.navigate', { url });
    await waitFor(() => this.loaded, `load of ${url}`);
  }

  async reload() {
    this.loaded = false;
    await this.send('Page.reload', {});
    await waitFor(() => this.loaded, 'reload');
  }

  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`${this.name}: eval failed: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    return r.result.value;
  }

  snap() { return this.eval('window.skillCeiling.snapshot()'); }

  async size(width, height, mobile = false) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
    await this.send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
  }

  async shot(file) {
    if (!SHOTS) return;
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(SHOTS, file), Buffer.from(data, 'base64'));
    log('screenshot', file);
  }

  async mouseMove(x, y) { await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); }

  async click(x, y) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }

  async tap(x, y) {
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  async keyDown(key, code, vk, modifiers = 0) { await this.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers }); }
  async keyUp(key, code, vk, modifiers = 0) { await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers }); }
  async press(key, code, vk, modifiers = 0) { await this.keyDown(key, code, vk, modifiers); await this.keyUp(key, code, vk, modifiers); }
  space() { return this.press(' ', 'Space', 32); }
  enter() { return this.press('Enter', 'Enter', 13); }
  escape() { return this.press('Escape', 'Escape', 27); }
  letter(ch) { return this.press(ch.toLowerCase(), `Key${ch.toUpperCase()}`, ch.toUpperCase().charCodeAt(0)); }

  async centerOf(selector) {
    const r = await this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height }; })()`);
    assert.ok(r.w > 0 && r.h > 0, `${selector} is not visible`);
    return r;
  }

  async clickOn(selector) { const c = await this.centerOf(selector); await this.click(c.x, c.y); }
  async tapOn(selector) { const c = await this.centerOf(selector); await this.tap(c.x, c.y); }
}

const angDiff = (a, b) => {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d <= -Math.PI) d += Math.PI * 2;
  return d;
};

/**
 * Plays one run as a person would: it looks at the game state, then sends
 * real mouse clicks, mouse moves and Space presses through the browser.
 */
async function playWithRealInput(tab, shots) {
  const px = (s, p) => ({ x: s.view.ox + p.x * s.view.s, y: s.view.oy + p.y * s.view.s });
  const seenShots = new Set();
  const shootOnce = async (key, file) => {
    if (!shots || !file || seenShots.has(key)) return;
    seenShots.add(key);
    await tab.shot(file);
  };
  let lastTarget = '';
  let ringKey = '';
  const started = Date.now();
  let loudest = 0;
  for (;;) {
    const s = await tab.snap();
    loudest = Math.max(loudest, s.audioPeak);
    if (s.mode === 'result') return { ...s, loudest };
    assert.equal(s.mode, 'run', `unexpected mode ${s.mode}`);
    assert.ok(Date.now() - started < 150000, 'run took too long');
    if (s.phase === 'intro' && s.time % 3 > 0) await shootOnce(`intro${s.drill}`, shots[`intro${s.drill}`] || '');
    if (s.phase === 'outro') await shootOnce(`outro${s.drill}`, shots[`outro${s.drill}`] || '');
    if (s.phase !== 'drill') {
      await sleep(40);
      continue;
    }
    const mid = px(s, { x: s.arena.w / 2, y: s.arena.h / 2 });
    if (s.drillId === 'react') {
      if (s.drillPhase === 'go') {
        await shootOnce('react', shots.react || '');
        await tab.click(mid.x, mid.y);
        await sleep(120);
      }
    } else if (s.drillId === 'flick' && s.target) {
      const key = `${s.target.x},${s.target.y}`;
      if (key !== lastTarget) {
        lastTarget = key;
        await shootOnce('flick', shots.flick || '');
        const p = px(s, s.target);
        await tab.click(p.x, p.y);
      }
    } else if (s.drillId === 'track' && s.orb) {
      const p = px(s, s.orb);
      await tab.mouseMove(p.x, p.y);
      if (s.time % 1 > 0.5) await shootOnce('track', shots.track || '');
    } else if (s.drillId === 'aware' && s.dots) {
      if (s.drillPhase === 'mark') await shootOnce('awareMark', shots.awareMark || '');
      if (s.drillPhase === 'pick') {
        await shootOnce('awarePick', shots.awarePick || '');
        const next = s.dots.find((d) => d.marked && !d.picked);
        if (next) {
          const p = px(s, next);
          await tab.click(p.x, p.y);
        }
      }
    } else if (s.drillId === 'timing' && s.ring) {
      const k = `${s.ring.phi}`;
      const off = Math.abs(angDiff(s.ring.theta, s.ring.phi));
      if (off < s.ring.hw * 0.6 && k !== ringKey) {
        ringKey = k;
        await tab.space();
        await shootOnce('timing', shots.timing || '');
      }
      await sleep(4);
      continue;
    }
    await sleep(16);
  }
}

async function waitMode(tab, mode, timeoutMs = 20000) {
  return waitFor(async () => {
    const s = await tab.snap();
    return s.mode === mode ? s : null;
  }, `mode ${mode}`, timeoutMs);
}

/** Names of visible elements inside a screen that stick out past the right or left edge. */
const overflowing = (tab, selector, vertical = false) =>
  tab.eval(`[...document.querySelectorAll('${selector} *')].filter((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && (b.right > window.innerWidth + 1 || b.left < -1 || (${vertical} && (b.bottom > window.innerHeight + 1 || b.top < -1))); }).map((el) => el.tagName + (el.id ? '#' + el.id : '') + (el.className ? '.' + String(el.className).split(' ')[0] : '')).slice(0, 5)`);

const storedScores = (tab) => tab.eval("JSON.parse(localStorage.getItem('skill-ceiling.scores.v1') || '[]')");

// ---------- the test ----------

async function main() {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const port = await freePort();
  const server = spawn(process.execPath, [join(ROOT, 'serve.mjs')], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: 'ignore' });
  const profile = mkdtempSync(join(tmpdir(), 'skill-ceiling-smoke-'));
  const browserPath = findBrowser();
  const chrome = spawn(browserPath, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio',
    '--autoplay-policy=no-user-gesture-required', '--window-size=1920,1080',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  const problems = [];
  const results = [];
  const check = (name, fn) => { fn(); results.push(name); log('ok:', name); };
  let failed = null;

  try {
    const wsUrl = await new Promise((res, rej) => {
      let buf = '';
      const timer = setTimeout(() => rej(new Error('The browser did not start')), 20000);
      chrome.stderr.on('data', (d) => {
        buf += d.toString();
        const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
        if (m) { clearTimeout(timer); res(m[1]); }
      });
      chrome.once('exit', () => rej(new Error('The browser exited early')));
    });
    const cdp = await CDP.connect(wsUrl);
    const base = `http://127.0.0.1:${port}`;
    await waitFor(() => fetch(`${base}/index.html`).then((r) => r.ok).catch(() => false), 'the static server');
    log(`browser ${browserPath.split(/[\\/]/).pop()}, server ${base}`);

    // ---- 1. desktop, 1920x1080, real mouse and keyboard ----
    const game = await Tab.open(cdp, 'game', problems);
    await game.size(1920, 1080);
    await game.goto(`${base}/index.html?attract=0`);
    let s = await waitMode(game, 'title');
    check('title screen loads with an empty board', () => { assert.equal(s.entries, 0); });
    await sleep(700);
    await game.shot('01-title-1080p.png');
    const wideOver = await overflowing(game, '#screen-title', true);
    check('the 1080p title screen fits the screen', () => { assert.deepEqual(wideOver, []); });

    await game.clickOn('#btn-start');
    s = await waitMode(game, 'run');
    check('START begins a run with the first intro card', () => { assert.equal(s.phase, 'intro'); assert.equal(s.drill, 0); });
    s = await playWithRealInput(game, {
      intro0: '02-intro-card.png', react: '03-drill-snap.png', outro0: '04-score-card.png', flick: '05-drill-flick.png',
      track: '06-drill-track.png', awareMark: '07-drill-radar-remember.png', awarePick: '08-drill-radar-pick.png', timing: '09-drill-sync.png',
    });
    check('a run played with real mouse and keyboard events reaches the result screen', () => {
      assert.equal(s.scores.length, 5);
      assert.ok(s.scores.every((v) => Number.isInteger(v) && v >= 0 && v <= 100), `scores ${s.scores}`);
      assert.ok(s.scores.every((v) => v > 0), `every drill should register input: ${s.scores}`);
      assert.equal(s.ceiling, s.scores.reduce((a, b) => a + b, 0) * 20);
    });
    log('real-input scores:', s.scores.join('/'), 'ceiling', s.ceiling);
    check('the synthesized sound produces a real signal during play', () => { assert.ok(s.loudest > 0.02, `peak level ${s.loudest}`); });
    log('loudest audio sample seen during the run:', s.loudest.toFixed(3));
    await sleep(1600);
    await game.shot('10-result-1080p.png');
    const resultWide = await overflowing(game, '#screen-result', true);
    check('the 1080p result screen fits the screen', () => { assert.deepEqual(resultWide, []); });

    for (const ch of 'ACE') await game.letter(ch);
    await game.enter();
    s = await waitFor(async () => { const v = await game.snap(); return v.saved ? v : null; }, 'the score to be saved');
    let stored = await storedScores(game);
    check('typing a tag and pressing Enter saves the score locally', () => {
      assert.equal(stored.length, 1);
      assert.equal(stored[0].tag, 'ACE');
      assert.equal(stored[0].score, s.ceiling);
    });
    await sleep(400);
    await game.shot('11-result-saved-1080p.png');

    // ---- 2. board window on the "second monitor" updates live ----
    const board = await Tab.open(cdp, 'board', problems);
    await board.size(1920, 1080);
    await board.goto(`${base}/board.html`);
    const firstRows = await board.eval('window.skillCeilingBoard.rows()');
    await game.front();
    check('the board window shows the saved score', () => { assert.equal(firstRows, 1); });

    // ---- 3. play again from the result screen, then leave with Escape ----
    await sleep(600);
    await game.enter();
    s = await waitMode(game, 'run');
    check('Enter on the result screen starts a new run at altitude zero', () => { assert.equal(s.drill, 0); assert.deepEqual(s.scores, []); });

    // Keyboard-only aiming: hold the right arrow during FLICK and watch the crosshair move.
    s = await waitFor(async () => { const v = await game.snap(); return v.drillId === 'react' ? v : null; }, 'the first drill');
    await game.keyDown('ArrowRight', 'ArrowRight', 39);
    await sleep(350);
    await game.keyUp('ArrowRight', 'ArrowRight', 39);
    const moved = await game.snap();
    const keyClass = await game.eval("document.body.classList.contains('input-key')");
    check('arrow keys move a visible crosshair', () => {
      assert.ok(moved.pointer.x > s.pointer.x + 0.05, `pointer ${s.pointer.x} -> ${moved.pointer.x}`);
      assert.equal(moved.pointer.source, 'key');
      assert.equal(keyClass, true);
    });
    await game.escape();
    s = await waitMode(game, 'title');
    const titleRows = await game.eval("document.querySelectorAll('#title-board li').length");
    check('Escape abandons the run and the title lists the saved score', () => { assert.equal(titleRows, 1); });
    await sleep(500);
    await game.shot('12-title-with-board-1080p.png');

    // ---- 4. soak: fast bot runs back to back in the same page (booth use) ----
    await game.goto(`${base}/index.html?attract=0&bot=1&skill=0.7&speed=8`);
    await waitMode(game, 'title');
    await game.send('HeapProfiler.collectGarbage').catch(() => {});
    const heapStart = (await game.send('Runtime.getHeapUsage')).usedSize;
    const soakStart = Date.now();
    const ceilings = [];
    for (let i = 0; i < SOAK; i++) {
      if (i === 0) { await sleep(500); await game.space(); } else { await sleep(650); await game.enter(); }
      await waitMode(game, 'run', 10000);
      s = await waitMode(game, 'result', 60000);
      ceilings.push(s.ceiling);
      await sleep(1300);
      await game.enter();
      await waitFor(async () => (await game.snap()).saved, 'soak save');
    }
    await game.send('HeapProfiler.collectGarbage').catch(() => {});
    const heapEnd = (await game.send('Runtime.getHeapUsage')).usedSize;
    stored = await storedScores(game);
    const mb = (n) => (n / 1048576).toFixed(1);
    log(`soak: ${SOAK} runs in ${((Date.now() - soakStart) / 1000).toFixed(0)}s, ceilings ${ceilings.join(', ')}; JS heap ${mb(heapStart)} MB -> ${mb(heapEnd)} MB`);
    check(`${SOAK} runs back to back all finish and are all saved`, () => {
      assert.equal(stored.length, 1 + SOAK);
      assert.ok(ceilings.every((c) => c > 0));
    });
    check('memory stays flat across the soak', () => { assert.ok(heapEnd - heapStart < 12 * 1048576, `heap grew by ${mb(heapEnd - heapStart)} MB`); });
    const boardRows = await board.eval('window.skillCeilingBoard.rows()');
    check('the board window picked up the new scores without a reload', () => { assert.equal(boardRows, Math.min(10, 1 + SOAK)); });
    await board.front();
    await sleep(600);
    await board.shot('13-live-board-1080p.png');
    await game.front();

    // ---- 5. idle screen: the demo starts by itself and any key returns to the title ----
    await game.goto(`${base}/index.html`);
    await waitMode(game, 'title');
    s = await waitMode(game, 'attract', 22000);
    check('after 15 idle seconds the demo starts by itself', () => { assert.equal(s.demo, true); });
    await waitFor(async () => (await game.snap()).drillId === 'flick', 'the demo to reach FLICK', 40000);
    await sleep(900);
    await game.shot('14-idle-demo-1080p.png');
    const before = (await storedScores(game)).length;
    await game.space();
    s = await waitMode(game, 'title');
    const afterDemo = (await storedScores(game)).length;
    check('a key press during the demo returns to the title and saves nothing', () => { assert.equal(afterDemo, before); });

    // ---- 5b. a smaller laptop screen ----
    await game.size(1366, 768);
    await sleep(600);
    const laptopOver = await overflowing(game, '#screen-title', true);
    check('the title screen fits a 1366x768 laptop', () => { assert.deepEqual(laptopOver, []); });
    await game.shot('20-title-1366x768.png');
    await game.size(1920, 1080);
    await sleep(300);

    // ---- 5c. staff panel: hold to open, booth name, clear today's scores ----
    const staff = await game.centerOf('#btn-operator');
    await game.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: staff.x, y: staff.y });
    await game.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: staff.x, y: staff.y, button: 'left', clickCount: 1 });
    await sleep(600);
    const earlyOpen = await game.eval("document.getElementById('operator').open");
    await sleep(1700);
    await game.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: staff.x, y: staff.y, button: 'left', clickCount: 1 });
    const heldOpen = await game.eval("document.getElementById('operator').open");
    check('the staff panel opens only after a two-second hold', () => { assert.equal(earlyOpen, false); assert.equal(heldOpen, true); });
    await game.eval("document.getElementById('op-booth').focus()");
    await game.send('Input.insertText', { text: 'Main Stage Booth' });
    await sleep(300);
    await game.shot('21-staff-panel-1080p.png');
    const boothOnBoard = await waitFor(() => board.eval("document.getElementById('booth-name').textContent === 'Main Stage Booth'"), 'the booth name on the board');
    await game.clickOn('#op-clear-day');
    const armed = (await storedScores(game)).length;
    await game.clickOn('#op-clear-day');
    await sleep(200);
    const cleared = (await storedScores(game)).length;
    await game.clickOn('#op-close');
    await sleep(300);
    const boothOnTitle = await game.eval("document.getElementById('booth-name').textContent");
    const boardAfterClear = await board.eval('window.skillCeilingBoard.rows()');
    check('the booth name appears on the title and on the board window', () => { assert.equal(boothOnTitle, 'Main Stage Booth'); assert.equal(boothOnBoard, true); });
    check("clearing today's scores needs two presses and empties the board window too", () => {
      assert.equal(armed, before);
      assert.equal(cleared, 0);
      assert.equal(boardAfterClear, 0);
    });
    await sleep(500);
    await game.press('O', 'KeyO', 79, 8);
    const keyOpen = await game.eval("document.getElementById('operator').open");
    check('Shift+O also opens the staff panel', () => { assert.equal(keyOpen, true); });
    await game.clickOn('#op-close');

    // ---- 6. phone, portrait, touch ----
    const phone = await Tab.open(cdp, 'phone', problems);
    await phone.front();
    await phone.size(390, 844, true);
    await phone.goto(`${base}/index.html?attract=0&bot=1&skill=0.6&speed=2`);
    await waitMode(phone, 'title');
    await sleep(700);
    await phone.shot('15-title-phone.png');
    const titleOver = await overflowing(phone, '#screen-title');
    check('the phone title screen fits the screen width', () => { assert.deepEqual(titleOver, []); });
    await phone.tapOn('#btn-start');
    s = await waitMode(phone, 'run');
    check('a touch on START begins a run on a phone-sized screen', () => { assert.ok(s.arena.h > s.arena.w, 'portrait arena'); });
    await waitFor(async () => (await phone.snap()).drillId === 'flick', 'FLICK on the phone', 40000);
    await sleep(600);
    await phone.shot('16-drill-flick-phone.png');
    await waitFor(async () => (await phone.snap()).drillId === 'timing', 'SYNC on the phone', 60000);
    await sleep(900);
    await phone.shot('17-drill-sync-phone.png');
    s = await waitMode(phone, 'result', 60000);
    await sleep(1700);
    await phone.shot('18-result-phone.png');
    await phone.tapOn('#tag-entry .tag-slot:nth-child(2) button[data-d="1"]');
    await sleep(1300);
    await phone.tapOn('#btn-save');
    s = await waitFor(async () => { const v = await phone.snap(); return v.saved ? v : null; }, 'the phone score to be saved');
    stored = await storedScores(phone);
    check('touch tag entry and SAVE work on the phone', () => { assert.ok(stored.some((e) => e.tag === 'BPT'), stored.map((e) => e.tag).join(',')); });
    await sleep(500);
    await phone.shot('19-result-saved-phone.png');
    const resultOver = await overflowing(phone, '#screen-result');
    check('the phone result screen fits the screen width', () => { assert.deepEqual(resultOver, []); });

    // ---- 7. touch input reaches a drill (not only the bot) ----
    await phone.goto(`${base}/index.html?attract=0`);
    await waitMode(phone, 'title');
    await sleep(500);
    await phone.tapOn('#btn-start');
    await waitFor(async () => (await phone.snap()).drillPhase === 'go', 'GO on the phone', 20000, 10);
    await phone.tap(195, 500);
    const touched = await waitFor(async () => { const v = await phone.snap(); return v.drillPhase === 'feedback' ? v : null; }, 'the tap to register', 3000, 10);
    check('a finger tap registers in the reaction drill', () => { assert.equal(touched.pointer.source, 'touch'); });
    await phone.goto('about:blank');
    await game.front();

    // ---- 7b. daily challenge: the switch, its keys, a daily run, its own lists ----
    await game.size(1920, 1080);
    await game.goto(`${base}/index.html?attract=0`);
    s = await waitMode(game, 'title');
    const today = await game.eval('(() => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); })()');
    const dailyState = () => game.eval("({ on: document.getElementById('btn-daily').getAttribute('aria-checked'), focused: document.activeElement && document.activeElement.id })");
    const offAtStart = await dailyState();
    await sleep(500);
    await game.eval("document.getElementById('btn-daily').focus()");
    await game.space();
    await sleep(200);
    const afterSpace = { ...(await dailyState()), mode: (await game.snap()).mode };
    await game.eval('document.activeElement.blur()');
    await game.letter('D');
    await sleep(200);
    const afterD = await dailyState();
    await game.clickOn('#btn-daily');
    await sleep(200);
    const afterClick = await dailyState();
    check('the daily switch starts off and works with Space on focus, the D key and a mouse click', () => {
      assert.equal(offAtStart.on, 'false');
      assert.deepEqual(afterSpace, { on: 'true', focused: 'btn-daily', mode: 'title' }, 'Space on the focused switch flips it and starts nothing');
      assert.equal(afterD.on, 'false');
      assert.equal(afterClick.on, 'true');
      assert.notEqual(afterClick.focused, 'btn-daily', 'a mouse click leaves no focus behind');
    });
    await game.reload();
    s = await waitMode(game, 'title');
    const afterReload = await dailyState();
    const dailyTitle = await game.eval("document.getElementById('title-board-title').textContent");
    check('the daily switch is still on after a reload, and the title shows the daily list', () => {
      assert.equal(afterReload.on, 'true');
      assert.equal(s.dailySwitch, true);
      assert.equal(dailyTitle, "TODAY'S DAILY TOP 5");
    });
    await game.size(1366, 768);
    await sleep(600);
    const dailyLaptopOver = await overflowing(game, '#screen-title', true);
    await game.shot('22-title-daily-1366x768.png');
    await game.size(1920, 1080);
    await sleep(300);
    check('with the daily switch on, the title screen still fits a 1366x768 laptop', () => { assert.deepEqual(dailyLaptopOver, []); });

    await game.goto(`${base}/index.html?attract=0&seed=abc`);
    await waitMode(game, 'title');
    await sleep(600);
    await game.space();
    s = await waitMode(game, 'run');
    check('an explicit ?seed= wins over the daily switch', () => { assert.equal(s.daily, null); });
    await game.escape();

    await game.goto(`${base}/index.html?attract=0`);
    await waitMode(game, 'title');
    await sleep(600);
    await game.space();
    s = await waitMode(game, 'run');
    check("with the switch on, a run is the daily challenge of today's date", () => { assert.equal(s.daily, today); });
    s = await playWithRealInput(game, {});
    await sleep(1600);
    const badge = await game.eval("(() => { const b = document.getElementById('result-daily'); return { text: b.textContent, hidden: b.classList.contains('hidden') }; })()");
    await game.shot('23-result-daily-1080p.png');
    check('the result screen says it was the daily challenge and shows the date', () => {
      assert.deepEqual(badge, { text: `DAILY CHALLENGE · ${today}`, hidden: false });
    });
    for (const ch of 'DAY') await game.letter(ch);
    await game.enter();
    await waitFor(async () => (await game.snap()).saved, 'the daily score to be saved');
    stored = await storedScores(game);
    const savedTexts = await game.eval("[document.getElementById('saved-title').textContent, document.getElementById('saved-place').textContent]");
    check('a daily score is saved with its date and ranked in the daily list', () => {
      const mine = stored.find((e) => e.tag === 'DAY');
      assert.ok(mine, stored.map((e) => e.tag).join(','));
      assert.equal(mine.daily, today);
      assert.equal(stored.filter((e) => !e.daily).length, 1, 'the normal phone run is still there, without a date');
      assert.deepEqual(savedTexts, [`DAILY · ${today}`, "1st of 1 in today's daily"]);
    });
    await sleep(600);
    await game.escape();
    await waitMode(game, 'title');
    const dailyTitleRows = await game.eval("document.querySelectorAll('#title-board li').length");
    const boardDaily = await waitFor(async () => {
      const v = await board.eval('({ view: window.skillCeilingBoard.view(), rows: window.skillCeilingBoard.rows(), mode: document.getElementById("board-mode").textContent })');
      return v.view === 'daily' ? v : null;
    }, 'the board to rotate to the daily list', 30000);
    check('the daily score shows on the title and in the DAILY page of the board window', () => {
      assert.equal(dailyTitleRows, 1);
      assert.deepEqual(boardDaily, { view: 'daily', rows: 1, mode: 'DAILY' });
    });
    await board.front();
    await sleep(600);
    await board.shot('24-live-board-daily-1080p.png');
    await game.front();

    // ---- 8. offline: with the files cached, the game loads with the server stopped ----
    game.allowNetFail = true;
    await game.goto(`${base}/index.html?attract=0&sw=1`);
    await game.eval('navigator.serviceWorker.ready.then(() => true)');
    await waitFor(() => game.eval("caches.open('skill-ceiling-v2').then((c) => c.keys()).then((k) => k.length >= 28)"), 'the offline cache to fill');
    server.kill();
    await sleep(500);
    const serverDown = await fetch(`${base}/index.html`).then(() => false).catch(() => true);
    await game.reload();
    s = await waitMode(game, 'title');
    check('with the server stopped, the cached game still loads and shows the saved scores', () => {
      assert.equal(serverDown, true);
      assert.equal(s.entries, 2); // the phone run saved after the board was cleared, and the daily run
    });
    await sleep(700); // a new screen ignores presses for a moment
    await game.space();
    s = await waitMode(game, 'run');
    check('and a run can start while offline', () => { assert.equal(s.phase, 'intro'); });

    await sleep(300);
    check('no console errors, exceptions or failed requests in any window', () => {
      assert.deepEqual(problems, []);
    });
  } catch (err) {
    failed = err;
  } finally {
    const gone = new Promise((res) => (chrome.exitCode !== null ? res() : chrome.once('exit', res)));
    chrome.kill();
    server.kill();
    await Promise.race([gone, sleep(5000)]);
    await sleep(500);
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { log('could not remove the temporary browser profile:', profile); }
  }

  if (problems.length) log('page problems:\n  ' + problems.join('\n  '));
  if (failed) {
    console.error('[smoke] FAILED:', failed.message);
    process.exit(1);
  }
  log(`PASSED: ${results.length} checks`);
}

main().catch((err) => {
  console.error('[smoke] crashed:', err);
  process.exit(1);
});
