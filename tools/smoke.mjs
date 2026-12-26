// End-to-end smoke test. Starts the static server, starts a headless Chrome
// (or Edge) with its own throw-away profile, then plays the game through the
// Chrome DevTools Protocol with real mouse, touch and keyboard events.
// It fails if the page logs any error, throws, or requests a missing file.
//
//   node tools/smoke.mjs                    everything, about eight minutes
//   node tools/smoke.mjs --only line,phone  only these parts: play, line, booth, link, phone, daily, soak, offline
//   node tools/smoke.mjs --shots out        also save screenshots into ./out
//   node tools/smoke.mjs --soak 20          play 20 fast bot runs back to back
//   CHROME_PATH=/path/to/chrome node tools/smoke.mjs
//
// Every part starts with an empty browser profile, so parts do not depend on
// each other. "play" and "daily" play a whole run in real time.
// No packages are needed: Node 22+ has a WebSocket client built in.

import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

import { decodeCard } from '../src/cardlink.js';
import { claimCode, dayKey } from '../src/leaderboard.js';
import { LINE_KEY } from '../src/line.js';
import { rivalFromScores } from '../src/rival.js';
import { RANKS, ceilingOf, formatMeters } from '../src/scoring.js';
import { PUBLIC_CARD_PAGE } from '../src/words.js';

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

  /** Every tab gets its own window: a hidden tab would stop drawing frames. */
  static async open(cdp, name, problems) {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', newWindow: true });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const tab = new Tab(cdp, sessionId, name, problems);
    for (const domain of ['Page', 'Runtime', 'Log', 'Network']) await tab.send(`${domain}.enable`);
    await tab.reducedMotion(false);
    return tab;
  }

  send(method, params) { return this.cdp.send(method, params, this.sessionId); }

  /** The test must not depend on the motion setting of the computer it runs on. */
  reducedMotion(on) { return this.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : 'no-preference' }] }); }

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

  /** Waits until the game's state fits and returns that state. */
  until(test, what, timeoutMs = 20000, everyMs = 15) {
    return waitFor(async () => {
      const s = await this.snap();
      return test(s) ? s : null;
    }, what, timeoutMs, everyMs);
  }

  /** The visible text of an element, on one line. */
  text(selector) { return this.eval(`document.querySelector(${JSON.stringify(selector)}).innerText.replace(/\\s+/g, ' ').trim()`); }
  visible(selector) { return this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const b = el.getBoundingClientRect(); return b.width > 0 && getComputedStyle(el).visibility === 'visible'; })()`); }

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

  /** Holds the mouse button, or a finger, on an element. */
  async hold(selector, ms, touch = false) {
    const { x, y } = await this.centerOf(selector);
    if (touch) await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    else {
      await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    }
    await sleep(ms);
    if (touch) await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    else await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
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

/** What a run must show while it is played, collected from many looks at it. */
function createWatch() {
  const w = { loudest: 0, counts: new Set(), climbs: [new Set(), new Set(), new Set(), new Set(), new Set()], broken: [], brokenTwice: false, gaps: new Set() };
  return {
    seen: w,
    look(s) {
      w.loudest = Math.max(w.loudest, s.audioPeak);
      if (s.phase === 'intro' && s.count) w.counts.add(s.count);
      if (s.phase === 'drill') w.climbs[s.drill].add(s.liveCeiling);
      if (s.phase) {
        w.broken = [...s.broken];
        if (new Set(s.broken).size !== s.broken.length) w.brokenTwice = true;
        w.gaps.add(Math.round(s.gap));
      }
    },
  };
}

/** Presses that are the same for the mouse and the keyboard: SNAP and SYNC only need the right moment. */
const inGate = (s) => Math.abs(angDiff(s.ring.theta, s.ring.phi)) < s.ring.hw * 0.6;

/**
 * Plays one run as a person would: it looks at the game state, then sends
 * real mouse clicks, mouse moves and Space presses through the browser.
 * With `keyboard` it only uses the arrow keys and Space.
 */
async function playWithRealInput(tab, shots, { keyboard = false } = {}) {
  const px = (s, p) => ({ x: s.view.ox + p.x * s.view.s, y: s.view.oy + p.y * s.view.s });
  const seenShots = new Set();
  const shootOnce = async (key, file) => {
    if (!shots || !file || seenShots.has(key)) return;
    seenShots.add(key);
    await tab.shot(file);
  };
  const ARROWS = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
  const held = new Set();
  /** Holds the arrow keys that lead to a point; true when the crosshair is there. */
  const steer = async (s, p, near) => {
    const want = new Set();
    if (p) {
      const dx = p.x - s.pointer.x;
      const dy = p.y - s.pointer.y;
      if (Math.abs(dx) > near) want.add(dx > 0 ? 'ArrowRight' : 'ArrowLeft');
      if (Math.abs(dy) > near) want.add(dy > 0 ? 'ArrowDown' : 'ArrowUp');
    }
    for (const k of [...held]) if (!want.has(k)) { held.delete(k); await tab.keyUp(k, k, ARROWS[k]); }
    for (const k of want) if (!held.has(k)) { held.add(k); await tab.keyDown(k, k, ARROWS[k]); }
    return !!p && want.size === 0;
  };
  const watch = createWatch();
  let lastTarget = '';
  let ringKey = '';
  let thought = false;
  const started = Date.now();
  for (;;) {
    const s = await tab.snap();
    watch.look(s);
    if (s.mode === 'result') return { ...s, ...watch.seen };
    assert.equal(s.mode, 'run', `unexpected mode ${s.mode}`);
    assert.equal(s.still, false, 'STILL THERE? must not come up while somebody plays');
    assert.ok(Date.now() - started < 150000, 'run took too long');
    if (s.phase === 'intro' && s.count === 2) await shootOnce(`intro${s.drill}`, shots[`intro${s.drill}`]);
    if (s.phase === 'outro') await shootOnce(`outro${s.drill}`, shots[`outro${s.drill}`]);
    if (s.phase !== 'drill') {
      if (keyboard) await steer(s, null, 0);
      await sleep(25);
      continue;
    }
    if (s.drillId === 'react') {
      if (s.drillPhase === 'go') {
        if (seenShots.has('react') || !shots.react) await sleep(140); // a press within 100 ms of GO is a guess, not a reaction
        await shootOnce('react', shots.react);
        const mid = px(s, { x: s.arena.w / 2, y: s.arena.h / 2 });
        if (keyboard) await tab.space(); else await tab.click(mid.x, mid.y);
        await sleep(120);
      }
    } else if (s.drillId === 'flick' && s.target) {
      const key = `${s.target.x},${s.target.y}`;
      if (key !== lastTarget) {
        if (!keyboard || await steer(s, s.target, 0.03)) {
          lastTarget = key;
          await shootOnce('flick', shots.flick);
          const p = px(s, s.target);
          if (keyboard) await tab.space(); else await tab.click(p.x, p.y);
        }
      }
    } else if (s.drillId === 'track' && s.orb) {
      const p = px(s, s.orb);
      if (keyboard) await steer(s, s.orb, 0.03); else await tab.mouseMove(p.x, p.y);
      if (s.drillT > 5) await shootOnce('track', shots.track);
      if (s.drillT > 10.4) await shootOnce('final', shots.final);
    } else if (s.drillId === 'aware' && s.dots) {
      if (s.drillPhase === 'mark') await shootOnce('awareMark', shots.awareMark);
      const next = s.drillPhase === 'pick' && s.dots.find((d) => d.marked && !d.picked);
      if (next && !keyboard && !thought && s.dots.filter((d) => d.marked).length === 3 && !s.dots.some((d) => d.picked)) {
        // A careful player: the hand rests from the last pick of round 1 until late in round 2.
        thought = true;
        await sleep(2300);
      } else if (next) {
        await shootOnce('awarePick', shots.awarePick);
        const p = px(s, next);
        if (!keyboard) await tab.click(p.x, p.y);
        else if (await steer(s, next, 0.03)) await tab.space();
      } else if (keyboard) await steer(s, null, 0);
    } else if (s.drillId === 'timing' && s.ring) {
      if (keyboard) await steer(s, null, 0);
      const k = `${s.ring.phi}`;
      if (inGate(s) && k !== ringKey) {
        ringKey = k;
        await tab.space();
        await shootOnce('timing', shots.timing);
      }
      await sleep(4);
      continue;
    }
    await sleep(keyboard ? 4 : 16);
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
  tab.eval(`[...document.querySelectorAll('${selector} *')].filter((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && getComputedStyle(el).visibility !== 'hidden' && (b.right > window.innerWidth + 1 || b.left < -1 || (${vertical} && (b.bottom > window.innerHeight + 1 || b.top < -1))); }).map((el) => el.tagName + (el.id ? '#' + el.id : '') + (el.className ? '.' + String(el.className).split(' ')[0] : '')).slice(0, 5)`);

const storedScores = (tab) => tab.eval("JSON.parse(localStorage.getItem('skill-ceiling.scores.v1') || '[]')");

const storedLine = (tab) => tab.eval(`JSON.parse(localStorage.getItem('${LINE_KEY}') || 'null')`);
const tagValue = (tab) => tab.eval("[...document.querySelectorAll('#tag-entry .letter')].map((el) => el.textContent.trim()).join('')");

/** Puts a line into the page's storage. With a fixed seed the scripted runs always end the same way. */
const setLine = (tab, seed, champion = null, defenses = 0) => tab.eval(`localStorage.setItem('${LINE_KEY}', ${JSON.stringify(JSON.stringify({ day: dayKey(Date.now()), seed, champion, defenses, runs: 0, history: [] }))})`);

/** Waits out the short time in which a new screen ignores presses, then starts the run. */
async function startWithSpace(tab) {
  await waitMode(tab, 'title');
  await sleep(650);
  await tab.space();
  return waitMode(tab, 'run');
}

/** Lets the result come in, types a tag and saves. */
async function saveAs(tab, tag) {
  await tab.until((s) => s.canSave, 'the result to be ready for a tag');
  for (const ch of tag) await tab.letter(ch);
  await tab.enter();
  return tab.until((s) => s.saved, `the score of ${tag} to be saved`);
}

// ---------- the parts ----------

/** A whole run in real time with a real mouse, from an empty title to the next challenger. */
async function partPlay({ open, check, base }) {
  const game = await open('game', 1920, 1080);
  await game.goto(`${base}/index.html?attract=0`);
  let s = await waitMode(game, 'title');
  await sleep(700);
  await game.shot('01-title-1080p.png');
  const title = { beat: await game.text('#hold-beat'), meters: await game.text('#hold-meters'), all: await game.text('#screen-title') };
  check('an empty title says to beat HOUSE BOT, and by how much', () => {
    assert.equal(s.entries, 0);
    assert.equal(title.beat, 'BEAT HOUSE BOT');
    assert.match(title.meters, /^\d,\d{3} m$/);
    assert.match(title.all, /Beat the player before you\./);
  });
  const wideOver = await overflowing(game, '#screen-title', true);
  check('the 1080p title screen fits the screen', () => { assert.deepEqual(wideOver, []); });

  await game.clickOn('#btn-start');
  s = await waitMode(game, 'run');
  check('START begins a race against the bot from the title', () => {
    assert.deepEqual([s.phase, s.drill, s.kind, s.rival.tag], ['intro', 0, 'line', 'HOUSE BOT']);
    assert.equal(formatMeters(ceilingOf(s.rival.skills)), title.meters);
  });
  s = await playWithRealInput(game, {
    intro0: '02-intro-card.png', react: '03-drill-snap.png', outro0: '04-score-card.png', flick: '05-drill-flick.png', track: '06-drill-track.png',
    final: '07-last-seconds.png', awareMark: '08-drill-radar-remember.png', awarePick: '09-drill-radar-pick.png', timing: '10-drill-sync.png',
  });
  await sleep(250);
  const first = { ...(await game.snap()), sees: await game.visible('#btn-save') };
  await game.shot('11-result-headline-1080p.png');
  check('a run played with real mouse and keyboard events reaches the result screen', () => {
    assert.equal(s.scores.length, 5);
    assert.ok(s.scores.every((v) => Number.isInteger(v) && v > 0 && v <= 100), `every drill should register input: ${s.scores}`);
    assert.equal(s.ceiling, ceilingOf(s.scores));
  });
  log('real-input scores:', s.scores.join('/'), 'ceiling', s.ceiling, 'against', s.rival.skills.join('/'));
  check('the altitude climbs during every drill, not only at its end', () => {
    s.climbs.forEach((heights, i) => assert.ok(heights.size >= 4, `drill ${i + 1}: ${heights.size} heights`));
    assert.ok(s.gaps.size > 50, 'the gap to the rival moves all the time');
  });
  check('every ceiling on the way up breaks once', () => {
    assert.equal(s.brokenTwice, false);
    assert.deepEqual(s.broken, RANKS.filter((r) => r.min > 0 && r.min <= s.ceiling).map((r) => r.name));
  });
  check('the intro cards count 3, 2, 1', () => { assert.deepEqual([...s.counts], [3, 2, 1]); });
  check('the synthesized sound produces a real signal during play', () => { assert.ok(s.loudest > 0.02, `peak level ${s.loudest}`); });
  check('the result opens with the headline alone', () => { assert.ok(first.stage < 3 && !first.sees && !first.canSave, JSON.stringify([first.stage, first.sees])); });

  await sleep(400);
  await game.enter();
  s = await game.until((v) => v.stage === 5, 'the reveal to be skipped', 1000);
  check('any press skips the reveal and saves nothing yet', () => { assert.equal(s.saved, false); });
  await sleep(500);
  await game.shot('12-result-1080p.png');
  const resultWide = await overflowing(game, '#screen-result', true);
  check('the 1080p result screen fits the screen', () => { assert.deepEqual(resultWide, []); });
  const headline = await game.text('#verdict-title');
  const won = s.ceiling > ceilingOf(s.rival.skills);
  check('the headline says who won', () => { assert.match(headline, won ? /^YOU TAKE THE LINE$/ : /HOUSE BOT WINS|SO CLOSE|DEAD EVEN/); });

  s = await saveAs(game, 'ACE');
  const [entry] = await storedScores(game);
  check('typing a tag and pressing Enter saves the score locally', () => { assert.deepEqual([entry.tag, entry.score], ['ACE', s.ceiling]); });
  await sleep(500);
  await game.shot('13-result-saved-1080p.png');
  const saved = { link: await game.eval("document.getElementById('card-qr').dataset.link"), code: await game.text('#claim-code'), next: await game.text('#btn-next'), modules: await game.eval("document.querySelectorAll('#card-qr svg path, #card-qr svg rect').length") };
  const savedOver = await overflowing(game, '#screen-result', true);
  check('the saved screen shows a claim code and a QR code for the card', () => {
    assert.equal(saved.code, claimCode(entry.id));
    assert.ok(saved.modules > 0, 'a QR code is drawn');
    assert.ok(saved.link.startsWith(`${PUBLIC_CARD_PAGE}#`), saved.link);
    const card = decodeCard(saved.link.split('#')[1]);
    assert.deepEqual([card.tag, card.skills, card.rivalTag], ['ACE', s.scores, 'HOUSE BOT']);
    assert.deepEqual(savedOver, []);
  });
  if (!won) return;

  await sleep(400);
  await game.enter();
  const next = await waitMode(game, 'run');
  check('Enter calls the next challenger: the same drills, against the champion', () => {
    assert.match(saved.next, new RegExp(`^NEXT CHALLENGER Beat ACE, ${formatMeters(s.ceiling)}$`));
    assert.deepEqual([next.seed, next.rival.tag, next.rival.skills, next.drill, next.liveCeiling], [s.seed, 'ACE', s.scores, 0, 0]);
  });

  // Keyboard aiming: hold the right arrow and watch the crosshair move.
  s = await game.until((v) => v.drillId === 'react', 'the first drill');
  await game.keyDown('ArrowRight', 'ArrowRight', 39);
  await sleep(350);
  await game.keyUp('ArrowRight', 'ArrowRight', 39);
  const moved = await game.snap();
  check('arrow keys move a visible crosshair', () => { assert.ok(moved.pointer.x > s.pointer.x + 0.05); assert.equal(moved.pointer.source, 'key'); });
  await game.escape();
  s = await waitMode(game, 'title');
  await sleep(500);
  const after = { beat: await game.text('#hold-beat'), rows: await game.eval("document.querySelectorAll('#title-board li').length") };
  check('Escape leaves the run without counting it, and the title says to beat the champion', () => {
    assert.deepEqual([s.line.champion, s.line.runs, s.line.defenses], ['ACE', 1, 0]);
    assert.deepEqual(after, { beat: 'BEAT ACE', rows: 1 });
  });
  await game.shot('14-title-champion-1080p.png');
}

/** Winner stays on: takeovers, defenses, a near miss, a retirement and a walk-off, with the board beside the game. */
async function partLine({ open, check, base }) {
  const SEED = 20261;
  const board = await open('board', 1920, 1080);
  await board.goto(`${base}/board.html`);
  const game = await open('game', 1920, 1080);
  const play = async (skill) => {
    await game.goto(`${base}/index.html?attract=0&bot=1&line=1&speed=14&skill=${skill}`);
    await startWithSpace(game);
    return waitMode(game, 'result', 40000);
  };
  const boardMode = () => board.eval('window.skillCeilingBoard.mode()');
  await game.goto(`${base}/index.html?attract=0`);
  await setLine(game, SEED);

  let s = await play(0.7);
  const kai = s.ceiling;
  const beforeSave = await storedLine(game);
  s = await saveAs(game, 'KAI');
  check('beating HOUSE BOT takes the line, once the player has saved a tag', () => {
    assert.equal(beforeSave.champion, null);
    assert.deepEqual([s.line.champion, s.line.defenses, s.line.runs, s.line.seed], ['KAI', 0, 1, SEED]);
  });

  // A second player beats the first, while the board shows the race.
  // Not faster: the result screen leaves after 40 game seconds, and the board is watched for 6.5 real ones.
  await game.goto(`${base}/index.html?attract=0&bot=1&line=1&speed=4&skill=0.95`);
  await startWithSpace(game);
  await game.until((v) => v.phase === 'drill' && v.drill === 2, 'TRACK', 20000);
  const live = { mode: await boardMode(), ...(await board.eval('window.skillCeilingBoard.live()')), text: await board.text('body') };
  await board.shot('20-board-live-1080p.png');
  s = await waitMode(game, 'result', 40000);
  const mia = s.ceiling;
  await waitFor(async () => (await boardMode()) === 'reveal', 'the result on the board', 3000);
  await sleep(6500);
  const waiting = { mode: await boardMode(), chip: await board.visible('#reveal-entering'), name: await board.text('#reveal-name') };
  await board.shot('21-board-result-1080p.png');
  s = await saveAs(game, 'MIA');
  const signed = await waitFor(async () => (await board.text('#reveal-name')) === 'MIA' && boardMode(), 'the name of the winner on the board', 3000);
  check('the board keeps the result while the winner types a tag, then shows the name', () => { assert.deepEqual(waiting, { mode: 'reveal', chip: true, name: 'CHALLENGER' }); assert.equal(signed, 'reveal'); });
  check('a second player beats the first and holds the line', () => {
    assert.ok(mia > kai, `${mia} against ${kai}`);
    assert.deepEqual([s.line.champion, s.line.runs], ['MIA', 2]);
  });
  check('the board shows the race live, and then who won', () => {
    assert.equal(live.mode, 'live');
    assert.ok(live.altitude > 0 && live.rival > 0, JSON.stringify([live.altitude, live.rival]));
    assert.match(live.text, /KAI/);
  });
  await waitFor(async () => (await boardMode()) === 'table', 'the board to go back to the table', 12000);
  const rows = await board.eval('window.skillCeilingBoard.rows()');
  check('the board goes back to the table with both scores, without a reload', () => { assert.equal(rows, 2); });
  await sleep(400);
  await board.shot('22-board-table-1080p.png');

  // Three challengers in a row lose. The second one is a rematch.
  s = await play(0.4);
  const one = { defenses: s.line.defenses, headline: await game.text('#verdict-title'), tag: await tagValue(game) };
  await sleep(200);
  await saveAs(game, 'ONE');
  await sleep(700);
  await game.letter('R');
  await waitMode(game, 'run');
  s = await waitMode(game, 'result', 40000);
  const two = { defenses: s.line.defenses, tag: await tagValue(game) };
  await game.until((v) => v.canSave, 'the result');
  await game.enter();
  await game.until((v) => v.saved, 'the rematch to be saved');
  await sleep(700);
  await game.clickOn('#btn-next');
  await waitMode(game, 'run');
  s = await waitMode(game, 'result', 40000);
  const three = { line: s.line, headline: await game.text('#verdict-title'), tag: await tagValue(game) };
  check('a loss counts as a win for the champion at once', () => { assert.equal(one.headline, 'MIA HOLDS THE LINE'); assert.deepEqual([one.defenses, two.defenses], [1, 2]); });
  check('only a rematch keeps the tag of the player', () => { assert.deepEqual([one.tag, two.tag, three.tag], ['BOT', 'ONE', 'BOT']); });
  check('after three wins in a row the champion retires undefeated and a new line opens', () => {
    assert.equal(three.headline, 'MIA RETIRES UNDEFEATED');
    assert.deepEqual([three.line.champion, three.line.runs, three.line.retired], [null, 0, ['MIA:undefeated']]);
    assert.notEqual(three.line.seed, SEED);
  });
  await sleep(1800);
  await game.shot('23-retires-1080p.png');
  await board.shot('24-board-retires-1080p.png');
  await saveAs(game, 'TRE');

  // A near miss: the champion is 220 m better than the run that is about to come.
  await setLine(game, SEED);
  s = await play(0.7);
  const skills = [...s.scores];
  for (let left = 11, i = 0; left > 0; i = (i + 1) % 5) if (skills[i] < 100) { skills[i] += 1; left -= 1; }
  await game.eval('localStorage.clear()');
  await setLine(game, SEED, { ...rivalFromScores({ tag: 'ZED', skills, seed: SEED, arena: s.arena }), ts: Date.now() });
  s = await play(0.7);
  const close = await game.text('#verdict');
  check('a loss by 220 m is announced as SO CLOSE', () => { assert.match(close, /^SO CLOSE: 220 m ZED HOLDS THE LINE/); });

  // A winner who leaves without a tag never becomes champion.
  s = await play(0.95);
  const wonAsGuest = await game.text('#verdict-title');
  await game.until((v) => v.canSave, 'the result');
  await sleep(300);
  await game.escape();
  s = await waitMode(game, 'title');
  const guest = (await storedScores(game)).at(-1);
  const guestRows = await game.eval("document.querySelectorAll('#title-board li').length");
  check('a winner who walks off is kept as a guest and does not take the line', () => {
    assert.equal(wonAsGuest, 'YOU TAKE THE LINE');
    assert.equal(guest.guest, true);
    assert.deepEqual([s.line.champion, s.line.runs, guestRows], ['ZED', 2, 0]);
  });
}

/** Everything around the runs: idle demo, STILL THERE?, hold to quit, staff panel, booth lock. */
async function partBooth({ open, check, base }) {
  const board = await open('board', 1920, 1080);
  await board.goto(`${base}/board.html`);
  const game = await open('game', 1920, 1080);
  await game.goto(`${base}/index.html`);
  await waitMode(game, 'title');
  let s = await waitMode(game, 'attract', 22000);
  check('after 15 idle seconds the demo starts by itself', () => { assert.equal(s.demo, true); });
  await game.until((v) => v.drillId === 'react' && v.drillT > 2, 'the demo to play', 20000);
  await game.shot('30-idle-demo-1080p.png');
  await game.click(700, 500);
  s = await waitMode(game, 'run', 1000);
  check('one press during the demo starts a real run', () => { assert.deepEqual([s.demo, s.phase, s.drill, s.kind], [false, 'intro', 0, 'line']); });

  // Nobody plays: the game asks, waits, and goes back to the title.
  await game.until((v) => v.still, 'STILL THERE?', 15000);
  await sleep(300);
  await game.shot('31-still-there-1080p.png');
  const asked = { t: (await game.snap()).drillT, seen: await game.visible('#still') };
  await sleep(500);
  const paused = (await game.snap()).drillT;
  await game.space();
  await sleep(150);
  s = await game.snap();
  check('a long time without input pauses the drill and asks STILL THERE?, and a press goes on', () => { assert.equal(asked.seen, true); assert.equal(paused, asked.t); assert.equal(s.still, false); assert.equal(s.mode, 'run'); });
  await game.hold('#btn-quit', 300);
  await sleep(150);
  const shortPress = (await game.snap()).mode;
  await game.hold('#btn-quit', 1100);
  await sleep(100);
  const longPress = (await game.snap()).mode;
  check('the quit button needs a hold', () => { assert.deepEqual([shortPress, longPress], ['run', 'title']); });
  await sleep(500);
  await game.space();
  await waitMode(game, 'run');
  await game.until((v) => v.still, 'STILL THERE? again', 15000);
  s = await waitMode(game, 'title', 12000);
  check('without an answer the game is back on the title after ten seconds', () => { assert.deepEqual([s.entries, s.line.runs], [0, 0]); });

  // Two scores of today, for the staff panel.
  await game.goto(`${base}/index.html?attract=0&bot=1&line=1&speed=14`);
  await startWithSpace(game);
  await waitMode(game, 'result', 30000);
  await saveAs(game, 'KAI');
  await game.escape();
  await waitMode(game, 'title');
  await game.size(1366, 768);
  await sleep(500);
  const laptopOver = await overflowing(game, '#screen-title', true);
  check('the title screen fits a 1366x768 laptop', () => { assert.deepEqual(laptopOver, []); });
  await game.shot('32-title-1366x768.png');
  await game.size(1920, 1080);
  await sleep(300);

  const isOpen = () => game.eval("document.getElementById('operator').open");
  await game.hold('#btn-operator', 600);
  const earlyOpen = await isOpen();
  await game.hold('#btn-operator', 2300);
  const heldOpen = await isOpen();
  check('the staff panel opens only after a two-second hold', () => { assert.deepEqual([earlyOpen, heldOpen], [false, true]); });
  await game.eval("document.getElementById('op-booth').focus()");
  await game.send('Input.insertText', { text: 'Main Stage Booth' });
  await sleep(300);
  await game.shot('33-staff-panel-1080p.png');
  await waitFor(() => board.eval("document.getElementById('booth-name').textContent === 'Main Stage Booth'"), 'the booth name on the board');
  const before = await storedScores(game);
  await game.clickOn('#op-line');
  const lineArmed = await storedLine(game);
  await game.clickOn('#op-line');
  await sleep(150);
  const lineAfter = await storedLine(game);
  check('staff can start a new line with two presses, and the scores stay', () => { assert.equal(lineArmed.champion.tag, before[0].tag); assert.equal(lineAfter.champion, null); });
  await game.clickOn('#op-clear-day');
  const armed = (await storedScores(game)).length;
  await game.clickOn('#op-clear-day');
  await sleep(200);
  const cleared = (await storedScores(game)).length;
  const boardAfterClear = await board.eval('window.skillCeilingBoard.rows()');
  check("clearing today's scores needs two presses and empties the board window too", () => { assert.deepEqual([before.length, armed, cleared, boardAfterClear], [1, 1, 0, 0]); });
  await game.clickOn('#op-lock');
  await game.clickOn('#op-close');
  await sleep(400);
  const switches = async () => [await game.visible('#btn-sound'), await game.visible('#btn-full'), await game.visible('#btn-daily'), await game.visible('#btn-operator')];
  const lockedView = await switches();
  const boothOnTitle = await game.text('#booth-name');
  for (const k of ['M', 'F', 'D']) await game.letter(k);
  await sleep(200);
  const lockedState = await game.eval("({ ...JSON.parse(localStorage.getItem('skill-ceiling.settings.v1')), full: !!document.fullscreenElement })");
  await game.shot('34-title-booth-lock-1080p.png');
  check('the booth lock hides the sound, full screen and daily switches and turns their keys off', () => {
    assert.match(boothOnTitle, /^main stage booth$/i);
    assert.deepEqual(lockedView, [false, false, false, true]);
    assert.deepEqual([lockedState.sound, lockedState.daily, lockedState.full, lockedState.boothLock], [true, false, false, true]);
  });
  await game.press('O', 'KeyO', 79, 8);
  const keyLocked = await isOpen();
  await game.hold('#btn-operator', 2300);
  await game.clickOn('#op-lock');
  await game.clickOn('#op-close');
  await sleep(200);
  const unlockedView = await switches();
  await game.press('O', 'KeyO', 79, 8);
  const keyOpen = await isOpen();
  await game.clickOn('#op-close');
  check('Shift+O opens the staff panel only without the lock, and staff can take the lock off with the hold', () => { assert.deepEqual([keyLocked, keyOpen], [false, true]); assert.deepEqual(unlockedView, [true, true, true, true]); });
  await game.goto(`${base}/index.html?attract=0&booth=1`);
  await waitMode(game, 'title');
  const byAddress = await switches();
  check('?booth=1 locks the station too', () => { assert.deepEqual(byAddress, [false, false, false, true]); });
}

/** A challenge link, the card behind the QR code, and the way back into a race. Also without motion. */
async function partLink({ open, check, base }) {
  const game = await open('game', 1920, 1080);
  await game.goto(`${base}/index.html?attract=0&seed=k3xq2ab&vs=KAI-81.74.90.62.77`);
  let s = await waitMode(game, 'title');
  await sleep(600);
  const title = { label: await game.text('#hold-label'), beat: await game.text('#hold-beat'), meters: await game.text('#hold-meters') };
  await game.shot('40-title-challenge-1080p.png');
  check('a challenge link names the challenger and the height to beat', () => { assert.deepEqual(title, { label: 'KAI CHALLENGES YOU', beat: 'BEAT KAI', meters: '7,680 m' }); });

  await game.reducedMotion(true);
  await game.goto(`${base}/index.html?attract=0&bot=1&line=1&speed=8&skill=0.6&seed=k3xq2ab&vs=KAI-81.74.90.62.77`);
  s = await startWithSpace(game);
  const { seed } = s;
  check('the link race has the skills of the challenger, and less motion when the system asks for it', () => {
    assert.deepEqual([s.kind, s.rival.tag, s.rival.skills, s.calm], ['link', 'KAI', [81, 74, 90, 62, 77], true]);
  });
  await waitMode(game, 'result', 40000);
  s = await saveAs(game, 'LEE');
  await sleep(300);
  await game.shot('41-result-reduced-motion-1080p.png');
  const line = await storedLine(game);
  check('a link race never changes the line', () => { assert.equal(line, null); });
  const link = await game.eval("document.getElementById('card-qr').dataset.link");

  const card = await open('card', 390, 844, true);
  await card.goto(`${base}/card.html#${link.split('#')[1]}`);
  await waitFor(() => card.eval("document.getElementById('card-image').complete && document.getElementById('card-image').naturalWidth > 0"), 'the card picture');
  await sleep(300);
  await card.shot('42-card-phone.png');
  const beat = await card.eval("document.getElementById('link-beat').href");
  const cardOver = await overflowing(card, '#card-page');
  check('the card page draws the card of the run', () => { assert.deepEqual(cardOver, []); assert.match(beat, /\?seed=\w+&vs=LEE-/); });
  await card.goto(beat);
  await waitMode(card, 'title');
  await sleep(500);
  const back = { beat: await card.text('#hold-beat'), meters: await card.text('#hold-meters') };
  await sleep(200);
  await card.tapOn('#btn-start');
  const race = await waitMode(card, 'run');
  check('BEAT MY CLIMB starts a race against that card on the same drills', () => {
    assert.deepEqual(back, { beat: 'BEAT LEE', meters: formatMeters(s.ceiling) });
    assert.deepEqual([race.seed, race.rival.skills], [seed, s.scores]);
  });
}

/** Portrait and touch. */
async function partPhone({ open, check, base }) {
  const phone = await open('phone', 390, 844, true);
  await phone.goto(`${base}/index.html?attract=0&bot=1&line=1&skill=0.8&speed=4`);
  await waitMode(phone, 'title');
  await setLine(phone, 20261);
  await phone.reload();
  await waitMode(phone, 'title');
  await sleep(700);
  await phone.shot('50-title-phone.png');
  const titleOver = await overflowing(phone, '#screen-title');
  check('the phone title screen fits the screen width', () => { assert.deepEqual(titleOver, []); });
  const cut = [];
  for (const width of [390, 360]) {
    await phone.size(width, 844, true);
    await sleep(200);
    cut.push(...await phone.eval(`import('./src/ui/dom.js').then(({ putFit, show }) => {
      show('card-outro', true);
      const el = document.getElementById('outro-verdict');
      const long = ['HOUSE BOT KEEPS AWARENESS', 'HOUSE BOT KEEPS REACTION', 'YOU TAKE AWARENESS', 'AWARENESS IS A TIE'].filter((text) => {
        putFit('outro-verdict', text);
        const range = document.createRange();
        range.selectNodeContents(el);
        const [t, c] = [range.getBoundingClientRect(), document.getElementById('card-outro').getBoundingClientRect()];
        return t.left < c.left + 4 || t.right > c.right - 4;
      });
      show('card-outro', false);
      return long;
    })`));
  }
  await phone.size(390, 844, true);
  check('the longest headlines of the score card fit on small phones', () => { assert.deepEqual(cut, []); });
  await phone.tapOn('#btn-start');
  let s = await waitMode(phone, 'run');
  check('a touch on START begins a run on a phone-sized screen', () => { assert.ok(s.arena.h > s.arena.w, 'portrait arena'); });
  await phone.until((v) => v.drillId === 'flick' && v.drillT > 4, 'FLICK on the phone', 40000);
  await phone.shot('51-drill-flick-phone.png');
  await phone.until((v) => v.phase === 'outro', 'the score card', 20000);
  await sleep(200);
  await phone.shot('52-score-card-phone.png');
  await phone.until((v) => v.drillId === 'timing' && v.drillT > 3, 'SYNC on the phone', 60000);
  await phone.shot('53-drill-sync-phone.png');
  await waitMode(phone, 'result', 60000);
  await sleep(150);
  await phone.shot('54-result-headline-phone.png');
  const headOver = await overflowing(phone, '#verdict');
  await phone.until((v) => v.canSave, 'the result');
  await phone.shot('55-result-phone.png');
  await phone.tapOn('#tag-entry .tag-slot:nth-child(2) button[data-d="1"]');
  await sleep(200);
  await phone.tapOn('#btn-save');
  await phone.until((v) => v.saved, 'the phone score to be saved');
  const stored = await storedScores(phone);
  check('touch tag entry and SAVE work on the phone', () => { assert.deepEqual(stored.map((e) => e.tag), ['BPT']); });
  await sleep(500);
  await phone.shot('56-result-saved-phone.png');
  const resultOver = await overflowing(phone, '#screen-result');
  check('the phone result screen fits the screen width', () => { assert.deepEqual([headOver, resultOver], [[], []]); });
  await phone.tapOn('#btn-rematch');
  s = await waitMode(phone, 'run');
  check('REMATCH works with a finger, and the winner races the own climb', () => { assert.equal(s.rival.tag, 'BPT'); });

  // Touch reaches a drill (not only the bot), and the quit button works with a finger.
  await phone.goto(`${base}/index.html?attract=0`);
  await waitMode(phone, 'title');
  await sleep(600);
  await phone.shot('57-title-champion-phone.png');
  await phone.tapOn('#btn-start');
  await phone.until((v) => v.drillPhase === 'go', 'GO on the phone', 20000, 10);
  await phone.tap(195, 500);
  s = await phone.until((v) => v.drillPhase === 'feedback', 'the tap to register', 3000, 10);
  check('a finger tap registers in the reaction drill', () => { assert.equal(s.pointer.source, 'touch'); });
  await phone.hold('#btn-quit', 1100, true);
  await sleep(100);
  s = await phone.snap();
  check('holding the quit button with a finger leaves the run', () => { assert.equal(s.mode, 'title'); });
}

/** The daily challenge, with one whole run in real time on the keyboard alone. */
async function partDaily({ open, check, base }) {
  const board = await open('board', 1920, 1080);
  await board.goto(`${base}/board.html`);
  const game = await open('game', 1920, 1080);
  await game.goto(`${base}/index.html?attract=0`);
  let s = await waitMode(game, 'title');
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
  const dailyTitle = await game.text('#title-board-title');
  check('the daily switch is still on after a reload, and the title shows the daily list', () => {
    assert.equal(afterReload.on, 'true');
    assert.equal(s.dailySwitch, true);
    assert.equal(dailyTitle, "TODAY'S DAILY TOP 5");
  });
  await game.size(1366, 768);
  await sleep(600);
  const dailyLaptopOver = await overflowing(game, '#screen-title', true);
  await game.shot('60-title-daily-1366x768.png');
  await game.size(1920, 1080);
  check('with the daily switch on, the title screen still fits a 1366x768 laptop', () => { assert.deepEqual(dailyLaptopOver, []); });

  await game.goto(`${base}/index.html?attract=0&seed=abc`);
  s = await startWithSpace(game);
  check('an explicit ?seed= wins over the daily switch', () => { assert.equal(s.daily, null); });
  await game.goto(`${base}/index.html?attract=0`);
  s = await startWithSpace(game);
  check("with the switch on, a run is the daily challenge of today's date", () => { assert.deepEqual([s.daily, s.kind, s.rival.tag], [today, 'daily', 'HOUSE BOT']); });
  s = await playWithRealInput(game, { flick: '61-keyboard-flick-1080p.png' }, { keyboard: true });
  log('keyboard scores:', s.scores.join('/'), 'ceiling', s.ceiling);
  check('a whole run can be played with the arrow keys and Space', () => { assert.ok(s.scores.every((v) => v > 0), `${s.scores}`); });
  await game.until((v) => v.canSave, 'the result');
  const badge = await game.text('#result-daily');
  await game.shot('62-result-daily-1080p.png');
  check('the result screen says it was the daily challenge and shows the date', () => { assert.equal(badge, `DAILY CHALLENGE · ${today}`); });
  await saveAs(game, 'DAY');
  const [mine] = await storedScores(game);
  const savedTexts = [await game.text('#saved-title'), await game.text('#saved-place')];
  const line = await storedLine(game);
  check('a daily score is saved with its date and its climb, ranked in the daily list, and leaves the line alone', () => {
    assert.deepEqual([mine.tag, mine.daily, mine.trace.length], ['DAY', today, 5]);
    assert.deepEqual(savedTexts, [`DAILY · ${today}`, "1st of 1 in today's daily"]);
    assert.equal(line, null);
  });
  await sleep(700);
  await game.enter();
  s = await waitMode(game, 'run');
  check('the next daily run races the best climb of the day', () => { assert.deepEqual([s.kind, s.rival.tag, s.rival.skills], ['daily', 'DAY', mine.skills]); });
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
  await sleep(600);
  await board.shot('63-board-daily-1080p.png');
}

/** Fast bot runs back to back in the same page, as on a booth day. */
async function partSoak({ open, check, base }) {
  const game = await open('game', 1920, 1080);
  await game.goto(`${base}/index.html?attract=0&bot=1&line=1&skill=0.7&speed=8`);
  await waitMode(game, 'title');
  await game.send('HeapProfiler.collectGarbage').catch(() => {});
  const heapStart = (await game.send('Runtime.getHeapUsage')).usedSize;
  const soakStart = Date.now();
  const ceilings = [];
  for (let i = 0; i < SOAK; i++) {
    await sleep(700);
    await game.enter();
    await waitMode(game, 'run', 10000);
    ceilings.push((await waitMode(game, 'result', 60000)).ceiling);
    await saveAs(game, 'BOT');
  }
  await game.send('HeapProfiler.collectGarbage').catch(() => {});
  const heapEnd = (await game.send('Runtime.getHeapUsage')).usedSize;
  const stored = await storedScores(game);
  const mb = (n) => (n / 1048576).toFixed(1);
  log(`soak: ${SOAK} runs in ${((Date.now() - soakStart) / 1000).toFixed(0)}s, ceilings ${ceilings.join(', ')}; JS heap ${mb(heapStart)} MB -> ${mb(heapEnd)} MB`);
  check(`${SOAK} runs back to back all finish and are all saved`, () => { assert.equal(stored.length, SOAK); assert.ok(ceilings.every((c) => c > 0)); });
  check('memory stays flat across the soak', () => { assert.ok(heapEnd - heapStart < 12 * 1048576, `heap grew by ${mb(heapEnd - heapStart)} MB`); });
}

/** After the first visit the game needs no server. */
async function partOffline({ open, check, base, stopServer }) {
  const game = await open('game', 1920, 1080);
  game.allowNetFail = true;
  await game.goto(`${base}/index.html?attract=0&sw=1&bot=1&line=1&speed=14`);
  await startWithSpace(game);
  await waitMode(game, 'result', 30000);
  await saveAs(game, 'KAI');
  await game.eval('navigator.serviceWorker.ready.then(() => true)');
  await waitFor(() => game.eval("caches.keys().then(async (names) => names.length === 1 && (await (await caches.open(names[0])).keys()).length >= 40)"), 'the offline cache to fill');
  stopServer();
  await sleep(500);
  const serverDown = await fetch(`${base}/index.html`).then(() => false).catch(() => true);
  await game.reload();
  let s = await waitMode(game, 'title');
  check('with the server stopped, the cached game still loads and shows the saved scores', () => { assert.equal(serverDown, true); assert.equal(s.entries, 1); });
  s = await startWithSpace(game);
  check('and a run can start while offline', () => { assert.equal(s.phase, 'intro'); });
  await game.goto(`${base}/board.html`);
  const rows = await waitFor(() => game.eval('window.skillCeilingBoard && window.skillCeilingBoard.rows()'), 'the board offline');
  await game.goto(`${base}/card.html#x`);
  const broken = await game.visible('#card-broken');
  check('the board and the card page load offline too', () => { assert.equal(rows, 1); assert.equal(broken, true); });
}

const PARTS = { play: partPlay, line: partLine, booth: partBooth, link: partLink, phone: partPhone, daily: partDaily, soak: partSoak, offline: partOffline };

// ---------- one browser per part ----------

/** Runs one part with its own server, browser and empty profile. Throws when a check fails. */
async function runPart(name, results) {
  const port = await freePort();
  const server = spawn(process.execPath, [join(ROOT, 'serve.mjs')], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: 'ignore' });
  const profile = mkdtempSync(join(tmpdir(), 'skill-ceiling-smoke-'));
  const chrome = spawn(findBrowser(), [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio',
    '--autoplay-policy=no-user-gesture-required', '--window-size=1920,1080',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const problems = [];
  const check = (what, fn) => { fn(); results.push(what); log(`ok: ${name}: ${what}`); };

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
    const open = async (tabName, width, height, mobile = false) => {
      const tab = await Tab.open(cdp, tabName, problems);
      await tab.size(width, height, mobile);
      return tab;
    };
    await PARTS[name]({ open, check, base, stopServer: () => server.kill() });
    await sleep(300);
    check('no console errors, exceptions or failed requests in any window', () => { assert.deepEqual(problems, []); });
  } finally {
    if (problems.length) log('page problems:\n  ' + problems.join('\n  '));
    const gone = new Promise((res) => (chrome.exitCode !== null ? res() : chrome.once('exit', res)));
    chrome.kill();
    server.kill();
    await Promise.race([gone, sleep(5000)]);
    await sleep(500);
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { log('could not remove the temporary browser profile:', profile); }
  }
}

async function main() {
  const names = argOf('--only') ? argOf('--only').split(',') : Object.keys(PARTS);
  for (const n of names) if (!PARTS[n]) throw new Error(`There is no part "${n}". Parts: ${Object.keys(PARTS).join(', ')}`);
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const results = [];
  for (const name of names) {
    const started = Date.now();
    try {
      await runPart(name, results);
    } catch (err) {
      console.error(`[smoke] FAILED in ${name}:`, err.message);
      process.exit(1);
    }
    log(`${name} done in ${((Date.now() - started) / 1000).toFixed(0)}s`);
  }
  log(`PASSED: ${results.length} checks`);
  process.exit(0);
}

main().catch((err) => {
  console.error('[smoke] crashed:', err);
  process.exit(1);
});
