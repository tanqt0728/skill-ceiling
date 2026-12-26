// Listens to the game with numbers instead of ears. Every sound and 20 seconds
// of every piece of music are rendered with OfflineAudioContext in a headless
// Chrome (or Edge), then checked: no clipping, no constant offset, no hole in the
// music, hits at the right pitch and all drills about equally loud.
//
//   node test/audio-render.mjs              everything, about half a minute
//   node test/audio-render.mjs music        only the music (or: sounds, pitch)
//   node test/audio-render.mjs --wav out    also save WAV files into ./out
//
// Not part of `npm test`, because it needs a browser.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const WAV = args.includes('--wav') ? resolve(args[args.indexOf('--wav') + 1]) : null;
const PARTS = ['sounds', 'music', 'pitch'].filter((p) => args.includes(p));
const wants = (part) => !PARTS.length || PARTS.includes(part);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LIMIT_DB = -1; // no sample may be louder than this, in dBFS
const DRILL_NAMES = ['SNAP', 'FLICK', 'TRACK', 'RADAR', 'SYNC'];

// ---------- this part runs inside the page ----------

/* global OfflineAudioContext, Blob, FileReader */
function pageTools() {
  const RATE = 48000;
  const db = (v) => (v > 0 ? 20 * Math.log10(v) : -120);

  /** Renders a job as the game would play it: one update() per frame at 60 frames a second. */
  async function render({ seconds, drill = null, title = false, intensity = 0.4, events = [] }) {
    const { createAudio } = await import('/src/audio.js');
    const ctx = new OfflineAudioContext(2, Math.round(seconds * RATE), RATE);
    const audio = createAudio({ context: ctx });
    const todo = events.map((e) => ({ ...e })).sort((a, b) => a.t - b.t);
    let cost = 0;
    let frames = 0;
    const frame = (t) => {
      const began = performance.now();
      while (todo.length && todo[0].t <= t + 1e-9) {
        const e = todo.shift();
        if (e.call) audio[e.call](...(e.args || []));
        else audio.play(e.name, e.opts);
      }
      audio.update();
      cost += performance.now() - began;
      frames += 1;
    };
    audio.unlock();
    audio.setIntensity(intensity);
    if (drill != null) audio.musicStart(drill);
    if (title) audio.titleMusic(true);
    frame(0);
    for (let i = 1; i < seconds * 60 - 1; i++) {
      ctx.suspend(i / 60).then(() => { frame(i / 60); ctx.resume(); });
    }
    const buffer = await ctx.startRendering();
    return { left: buffer.getChannelData(0), right: buffer.getChannelData(1), msPerFrame: cost / frames };
  }

  function biquad(x, b, a) {
    const y = new Float64Array(x.length);
    let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
    }
    return y;
  }

  /** Loudness as the ear weighs it: ITU-R BS.1770 for 48 kHz, 0.4 s blocks, gated. In LUFS. */
  function loudness(left, right) {
    const weigh = (x) => biquad(
      biquad(x, [1.53512485958697, -2.69169618940638, 1.19839281085285], [-1.69065929318241, 0.73248077421585]),
      [1, -2, 1], [-1.99004745483398, 0.99007225036621],
    );
    const l = weigh(left);
    const r = weigh(right);
    const size = Math.min(l.length, RATE * 0.4);
    const blocks = [];
    for (let at = 0; at + size <= l.length; at += size / 4) {
      let sum = 0;
      for (let i = at; i < at + size; i++) sum += l[i] * l[i] + r[i] * r[i];
      blocks.push(sum / size);
    }
    const lufs = (list) => -0.691 + 10 * Math.log10(list.reduce((a, b) => a + b, 0) / list.length || 1e-12);
    const loud = blocks.filter((b) => lufs([b]) > -70);
    if (!loud.length) return -120;
    const gate = lufs(loud) - 10;
    return lufs(loud.filter((b) => lufs([b]) > gate));
  }

  function measure({ left, right, msPerFrame }) {
    const n = left.length;
    let peak = 0; let sumL = 0; let sumR = 0; let sq = 0; let side = 0; let click = 0; let bad = 0;
    for (let i = 0; i < n; i++) {
      const l = left[i]; const r = right[i];
      if (!Number.isFinite(l) || !Number.isFinite(r)) bad += 1;
      peak = Math.max(peak, Math.abs(l), Math.abs(r));
      sumL += l; sumR += r; sq += (l * l + r * r) / 2; side += ((l - r) / 2) ** 2;
      // A click: one sample that sticks out from both of its neighbors in the same direction.
      const a = l - left[i - 1]; const b = l - left[i + 1];
      if (a * b > 0) click = Math.max(click, Math.min(Math.abs(a), Math.abs(b)));
    }
    // Quiet stretches: windows of 50 ms below -60 dBFS.
    const win = RATE * 0.05;
    let run = 0; let gap = 0; let gapAt = 0; let end = 0; let begin = -1; let top = 0;
    for (let at = 0; at + win <= n; at += win) {
      let s = 0;
      for (let i = at; i < at + win; i++) s += (left[i] ** 2 + right[i] ** 2) / 2;
      const level = Math.sqrt(s / win);
      top = Math.max(top, level);
      if (level < 0.001) {
        run += 1;
      } else {
        if (begin >= 0 && run > gap) { gap = run; gapAt = at / RATE; }
        begin = begin < 0 ? at / RATE : begin;
        run = 0;
        end = (at + win) / RATE;
      }
    }
    let onset = 0;
    while (onset < n && Math.abs(left[onset]) < 0.01 && Math.abs(right[onset]) < 0.01) onset += 1;
    return {
      peak, peakDb: db(peak), dc: Math.max(Math.abs(sumL), Math.abs(sumR)) / n, rmsDb: db(Math.sqrt(sq / n)), topDb: db(top),
      lufs: loudness(left, right), gap: gap * 0.05, gapAt, end, onsetMs: (onset / RATE) * 1000, sideDb: db(Math.sqrt(side / n)), click, bad, msPerFrame,
    };
  }

  /** Energy at one frequency in part of a signal (Goertzel with a Hann window). */
  function energyAt(x, from, size, freq) {
    const c = 2 * Math.cos((2 * Math.PI * freq) / RATE);
    let s1 = 0; let s2 = 0;
    for (let i = 0; i < size; i++) {
      const s = x[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size)) + c * s1 - s2;
      s2 = s1; s1 = s;
    }
    return s1 * s1 + s2 * s2 - c * s1 * s2;
  }

  const hz = (note) => 440 * 2 ** ((note - 69) / 12);

  /** The strongest frequency between two notes, as a note number with cents. */
  function pitch({ left }, from, seconds, lo, hi) {
    let best = 0; let bestNote = 0;
    for (let note = lo; note <= hi; note += 0.05) {
      const e = energyAt(left, Math.round(from * RATE), Math.round(seconds * RATE), hz(note));
      if (e > best) { best = e; bestNote = note; }
    }
    return bestNote;
  }

  /** Energy per pitch class (C = 0) from 196 Hz (above the drums) to 2 kHz, as shares of the whole. */
  function chroma({ left }) {
    const size = RATE / 2;
    const sums = Array(12).fill(0);
    for (let at = 0; at + size <= left.length; at += size) {
      for (let note = 55; note < 96; note++) sums[note % 12] += energyAt(left, at, size, hz(note));
    }
    const all = sums.reduce((a, b) => a + b, 0);
    return sums.map((v) => v / all);
  }

  async function wav({ left, right }) {
    const out = new DataView(new ArrayBuffer(44 + left.length * 4));
    const text = (at, s) => [...s].forEach((ch, i) => out.setUint8(at + i, ch.charCodeAt(0)));
    text(0, 'RIFF'); out.setUint32(4, 36 + left.length * 4, true); text(8, 'WAVEfmt ');
    out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 2, true); out.setUint32(24, RATE, true);
    out.setUint32(28, RATE * 4, true); out.setUint16(32, 4, true); out.setUint16(34, 16, true);
    text(36, 'data'); out.setUint32(40, left.length * 4, true);
    for (let i = 0; i < left.length; i++) {
      out.setInt16(44 + i * 4, Math.round(left[i] * 32767), true);
      out.setInt16(46 + i * 4, Math.round(right[i] * 32767), true);
    }
    return new Promise((res) => {
      const reader = new FileReader();
      reader.onload = () => res(reader.result.split(',')[1]);
      reader.readAsDataURL(new Blob([out]));
    });
  }

  window.listen = async (job, { withWav = false } = {}) => {
    const sound = await render(job);
    const out = measure(sound);
    if (job.pitch) out.pitch = pitch(sound, ...job.pitch);
    if (job.chroma) out.chroma = chroma(sound);
    if (withWav) out.wav = await wav(sound);
    return out;
  };
}

// ---------- browser ----------

const freePort = () => new Promise((res, rej) => {
  const s = createServer();
  s.once('error', rej);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
});

function findBrowser() {
  const { env } = process;
  const list = [
    env.CHROME_PATH,
    env.PROGRAMFILES && join(env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'),
    env['PROGRAMFILES(X86)'] && join(env['PROGRAMFILES(X86)'], 'Microsoft/Edge/Application/msedge.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
  ].filter(Boolean);
  const found = list.find((p) => existsSync(p));
  if (!found) throw new Error('No Chrome or Edge found. Set CHROME_PATH to the browser executable.');
  return found;
}

/** Opens one page on the local server and returns { call(fn, ...args), close() }. */
export async function openPage() {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [join(ROOT, 'serve.mjs')], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: 'ignore' });
  const profile = mkdtempSync(join(tmpdir(), 'skill-ceiling-audio-'));
  const chrome = spawn(findBrowser(), [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let ws = null;
  const close = async () => {
    try { ws?.send(JSON.stringify({ id: 0, method: 'Browser.close' })); } catch { /* already gone */ }
    server.kill();
    for (let i = 0; i < 40 && chrome.exitCode === null; i++) await sleep(100);
    if (chrome.exitCode === null) chrome.kill();
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* the system clears its temp folder */ }
  };
  try {
    const url = await new Promise((res, rej) => {
      let text = '';
      const timer = setTimeout(() => rej(new Error('The browser did not start')), 20000);
      chrome.stderr.on('data', (d) => {
        text += d;
        const m = text.match(/DevTools listening on (ws:\/\/\S+)/);
        if (m) { clearTimeout(timer); res(m[1]); }
      });
      chrome.once('exit', () => { clearTimeout(timer); rej(new Error('The browser exited early')); });
    });
    ws = new WebSocket(url);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('Could not connect to the browser')); });
    const waiting = new Map();
    let id = 0;
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      const w = waiting.get(msg.id);
      if (!w) return;
      waiting.delete(msg.id);
      if (msg.error) w.rej(new Error(msg.error.message));
      else w.res(msg.result);
    };
    const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
      waiting.set(++id, { res, rej });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
    for (let i = 0; i < 100 && !(await fetch(`${base}/icon.svg`).then((r) => r.ok).catch(() => false)); i++) await sleep(50);
    // A plain source file as the page: same origin, but the game itself does not start.
    const { targetId } = await send('Target.createTarget', { url: `${base}/src/rng.js` });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    for (let i = 0; i < 100 && (await evaluate('location.pathname + document.readyState')) !== '/src/rng.jscomplete'; i++) await sleep(50);
    await evaluate(`(${pageTools})()`);
    return { evaluate, listen: (job, opt) => evaluate(`window.listen(${JSON.stringify(job)}, ${JSON.stringify(opt || {})})`), close };
  } catch (err) {
    await close();
    throw err;
  }
}

// ---------- the report ----------

// Each sound is played one second into the recording, when the compressor has settled.
const LEAD = 1;
const one = (name, opts, seconds) => ({ label: name + (opts ? ` ${Object.values(opts).join(' ')}` : ''), seconds: LEAD + seconds, events: [{ t: LEAD, name, opts }] });

const SOUND_JOBS = [
  one('ui', null, 1), one('start', null, 2), one('whoosh', null, 2), one('go', null, 1.5), one('decoy', null, 1), one('miss', null, 1),
  one('expire', null, 1), one('lock', null, 1), one('unlock', null, 1), one('tick', null, 1),
  ...DRILL_NAMES.map((n, drill) => ({ ...one('hit', { streak: 4, drill }, 2), label: `hit in ${n}` })),
  { ...one('hit', { streak: 11, drill: 4, perfect: true }, 2), label: 'hit perfect' },
  one('score', { score: 80 }, 2), one('fanfare', { tier: 6 }, 4),
  one('count', { n: 3 }, 1), one('count', { n: 2 }, 1), one('count', { n: 1 }, 1), one('count', { n: 0 }, 1.5),
  one('final', null, 4), ...[1, 2, 3, 4, 5, 6].map((tier) => one('ceiling', { tier }, 4)),
  one('overtake', null, 2), one('overtaken', null, 2), one('win', null, 5), one('lose', null, 5), one('retire', null, 7),
];

// Far more at once than the game can produce: the limiter has to hold.
const PILE_UP = {
  label: 'everything at once', seconds: 6, drill: 4, intensity: 1,
  events: [
    { t: 1, name: 'final' },
    ...Array.from({ length: 30 }, (_, i) => ({ t: 1 + i * 0.1, name: 'hit', opts: { streak: i + 1, perfect: true } })),
    ...[1.5, 2, 2.5, 3].flatMap((t) => [{ t, name: 'ceiling', opts: { tier: 6 } }, { t, name: 'overtake' }, { t, name: 'win' }, { t, name: 'retire' }, { t, name: 'go' }]),
  ],
};

const pad = (v, n) => String(v).padStart(n);
const f1 = (v) => v.toFixed(1);

async function main() {
  const problems = [];
  const need = (ok, text) => { if (!ok) problems.push(text); };
  if (WAV) mkdirSync(WAV, { recursive: true });
  const page = await openPage();
  const listen = async (job, file) => {
    const m = await page.listen(job, { withWav: !!WAV });
    if (WAV) writeFileSync(join(WAV, `${file || job.label.toLowerCase().replace(/\W+/g, '-')}.wav`), Buffer.from(m.wav, 'base64'));
    need(m.bad === 0, `${job.label}: broken samples`);
    need(m.peakDb <= LIMIT_DB, `${job.label}: peak ${f1(m.peakDb)} dBFS`);
    need(m.dc < 0.001, `${job.label}: constant offset ${m.dc}`);
    return m;
  };
  let softestHit = Infinity;
  try {
    if (wants('sounds')) {
      console.log('\nSOUND                 peak dBFS  loudest 50 ms  offset    starts after  lasts');
      for (const job of [...SOUND_JOBS, PILE_UP]) {
        const m = await listen(job);
        console.log(`${job.label.padEnd(22)}${pad(f1(m.peakDb), 8)}${pad(f1(m.topDb), 14)}${pad(m.dc.toFixed(5), 12)}${pad(job === PILE_UP ? '-' : f1(m.onsetMs - LEAD * 1000), 10)} ms${pad((m.end - LEAD).toFixed(2), 7)} s`);
        if (job === PILE_UP) continue;
        if (job.label.startsWith('hit in')) softestHit = Math.min(softestHit, m.topDb);
        need(m.topDb > -45, `${job.label}: too quiet, ${f1(m.topDb)} dBFS`);
        need(m.gap < 0.12, `${job.label}: a hole of ${m.gap.toFixed(2)} s`);
      }
    }
    if (wants('music')) {
      console.log('\nMUSIC, 20 s each      peak dBFS   RMS dBFS   LUFS   side dBFS  longest hole  in key  JS per frame');
      const table = {};
      const song = async (label, job) => {
        const m = await listen({ label, seconds: 20, chroma: true, ...job }, label.toLowerCase().replace(/\W+/g, '-'));
        const inKey = [0, 2, 4, 5, 7, 9, 11].reduce((s, c) => s + m.chroma[c], 0);
        console.log(`${label.padEnd(22)}${pad(f1(m.peakDb), 8)}${pad(f1(m.rmsDb), 11)}${pad(f1(m.lufs), 8)}${pad(f1(m.sideDb), 11)}${pad(m.gap.toFixed(2), 12)} s${pad(`${(100 * inKey).toFixed(1)}%`, 9)}${pad(m.msPerFrame.toFixed(3), 9)} ms`);
        need(m.gap === 0, `${label}: a hole of ${m.gap.toFixed(2)} s before ${m.gapAt.toFixed(2)} s`);
        need(m.click < 0.35, `${label}: a click of ${m.click.toFixed(2)}`);
        need(m.end > 19.8, `${label}: stops after ${m.end} s`);
        need(inKey > 0.95, `${label}: only ${(100 * inKey).toFixed(1)}% of the tone energy is in the key`);
        return m;
      };
      const title = await song('title theme', { title: true });
      for (const x of [0, 0.5, 1]) {
        table[x] = [];
        for (let drill = 0; drill < 5; drill++) table[x].push(await song(`${DRILL_NAMES[drill]} at ${x}`, { drill, intensity: x }));
        const spread = (key) => Math.max(...table[x].map((m) => m[key])) - Math.min(...table[x].map((m) => m[key]));
        console.log(`  spread between drills at ${x}: RMS ${f1(spread('rmsDb'))} dB, LUFS ${f1(spread('lufs'))}`);
        need(spread('lufs') <= 2, `music at intensity ${x}: drills differ by ${f1(spread('lufs'))} LU`);
        need(spread('rmsDb') <= 3, `music at intensity ${x}: drills differ by ${f1(spread('rmsDb'))} dB RMS`);
      }
      need(table[0].every((m, i) => m.lufs < table[0.5][i].lufs && table[0.5][i].lufs < table[1][i].lufs), 'music does not get louder with intensity');
      need(softestHit > Math.max(...table[1].map((m) => m.rmsDb)) + 6, 'hits do not stand out from the music');
      need(title.lufs < Math.min(...table[0.5].map((m) => m.lufs)), 'the title theme is not quiet');
    }
    if (wants('pitch')) {
      const { hitNote, hz } = await import('../src/audio.js');
      console.log('\nHITS: streak, expected and measured pitch');
      for (const drill of [0, 1, 2, 3, 4]) {
        const row = [];
        for (let streak = 1; streak <= 11; streak++) {
          const expected = hitNote(streak);
          const job = { label: `hit pitch ${DRILL_NAMES[drill]} ${streak}`, seconds: LEAD + 0.3, events: [{ t: LEAD, name: 'hit', opts: { streak, drill } }], pitch: [LEAD + 0.02, 0.1, expected - 6, expected + 6] };
          const m = await page.listen(job);
          const cents = Math.round((m.pitch - expected) * 100);
          row.push(`${Math.round(hz(expected))} Hz ${cents >= 0 ? '+' : ''}${cents}`);
          need(Math.abs(cents) <= 45, `${job.label}: ${cents} cents off`); // nearer to this note than to any other
        }
        console.log(`${DRILL_NAMES[drill].padEnd(7)}${row.join(', ')} cents`);
      }
    }
  } finally {
    await page.close();
  }
  console.log(problems.length ? `\n${problems.length} PROBLEMS\n- ${problems.join('\n- ')}` : '\nAll sound checks passed.');
  process.exitCode = problems.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
