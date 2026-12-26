// Sound tests that need no browser: the notes and songs are pure functions, and
// a small stand-in for the Web Audio API writes down every voice that is started.
// The real sound is measured by test/audio-render.mjs in headless Chrome.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ceilingNotes, countNote, createAudio, DRILL_SONGS, gridDelay, hitNote, hz, inKey,
  layerMix, limiterCurve, musicStep, penta, tickTimes, TITLE_SONG,
} from '../src/audio.js';
import { DRILLS } from '../src/run.js';

const SONGS = [...DRILL_SONGS, TITLE_SONG];
const LAYERS = ['pad', 'bass', 'kick', 'lead', 'hat', 'clap', 'arp', 'shine'];
const steps = (song) => Array.from({ length: song.chords.length * 16 }, (_, i) => i);

// ---------- a stand-in AudioContext ----------

function fakeContext() {
  const voices = []; // { kind, freqs: [start, end], start, stop }
  const gains = []; // { targets }: what each gain node was later faded to
  const param = (log, targets) => {
    const p = { value: 0 };
    for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime']) {
      p[m] = (v, t) => {
        assert.ok(Number.isFinite(v) && Number.isFinite(t) && t >= 0, `${m}(${v}, ${t})`);
        if (m === 'exponentialRampToValueAtTime') assert.ok(v > 0, 'an exponential ramp cannot reach 0');
        log?.push(v);
        if (m === 'setTargetAtTime') targets?.push(v);
        return p;
      };
    }
    p.cancelScheduledValues = () => p;
    return p;
  };
  const node = (extra = {}) => ({ connect() {}, disconnect() {}, ...extra });
  const source = (kind) => {
    const v = { kind, freqs: [], start: null, stop: null };
    return node({
      frequency: param(v.freqs), detune: param(),
      start(t) { v.start = t; voices.push(v); },
      stop(t) { assert.ok(t > v.start); v.stop = t; },
    });
  };
  const ctx = {
    voices,
    gains,
    currentTime: 0,
    sampleRate: 48000,
    state: 'running',
    destination: node(),
    createGain: () => { const g = { targets: [] }; gains.push(g); return node({ gain: param(null, g.targets) }); },
    createBiquadFilter: () => node({ frequency: param(), Q: param() }),
    createStereoPanner: () => node({ pan: param() }),
    createDelay: () => node({ delayTime: param() }),
    createWaveShaper: () => node(),
    createDynamicsCompressor: () => node({ threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }),
    createAnalyser: () => node({ getFloatTimeDomainData: (a) => a.fill(0.25) }),
    createBuffer: (_, n) => ({ getChannelData: () => new Float32Array(n) }),
    createBufferSource: () => source('noise'),
    createOscillator: () => source('osc'),
  };
  return ctx;
}

/** Oscillators that hold or slide between notes; drums and thuds slide below 200 Hz and have no note. */
const pitched = (voices) => voices.filter((v) => v.kind === 'osc' && !(v.freqs.length === 2 && v.freqs[0] < 200 && v.freqs[1] < 70));
const noteOf = (f) => 69 + 12 * Math.log2(f / 440);
const assertInKey = (voices, what) => {
  for (const v of pitched(voices)) {
    for (const f of v.freqs) {
      const n = noteOf(f);
      assert.ok(Math.abs(n - Math.round(n)) < 1e-6 && inKey(Math.round(n)), `${what}: ${f.toFixed(1)} Hz is not in the key`);
    }
  }
};

/** Moves the clock in 60 Hz frames, as the game does. */
function run(audio, ctx, seconds) {
  const end = ctx.currentTime + seconds;
  while (ctx.currentTime < end) {
    audio.update();
    ctx.currentTime += 1 / 60;
  }
}

// ---------- notes ----------

test('audio: note numbers turn into the right frequencies', () => {
  assert.equal(hz(69), 440);
  assert.equal(hz(81), 880);
  assert.ok(Math.abs(hz(60) - 261.6256) < 0.001);
  assert.deepEqual([57, 59, 60, 62, 64, 65, 67].map(inKey), Array(7).fill(true));
  assert.deepEqual([58, 61, 63, 66, 68].map(inKey), Array(5).fill(false));
  assert.equal(inKey(60.5), false);
  for (let d = -10; d < 25; d++) assert.ok(inKey(penta(d)), `degree ${d}`);
});

test('audio: hits climb with every step of the streak and never leave the key', () => {
  for (let s = 1; s < 11; s++) assert.ok(hitNote(s + 1) > hitNote(s), `streak ${s + 1} is not higher than ${s}`);
  assert.equal(hitNote(1), 69);
  assert.equal(hitNote(11), 93);
  for (let s = 1; s <= 60; s++) {
    assert.ok(inKey(hitNote(s)));
    assert.ok(hitNote(s) <= 93, 'too shrill');
    if (s > 11) {
      assert.ok(hitNote(s) >= 88, 'a long streak stays at the top');
      assert.notEqual(hitNote(s), hitNote(s - 1), 'and keeps moving');
    }
  }
  for (const bad of [0, -3, NaN, undefined, null, 'x']) assert.equal(hitNote(bad), 69);
});

test('audio: the count-in steps up and a higher ceiling gets more notes', () => {
  assert.ok(countNote(3) < countNote(2) && countNote(2) < countNote(1));
  for (const n of [1, 2, 3, 9]) assert.ok(inKey(countNote(n)));
  for (let t = 1; t < 6; t++) assert.equal(ceilingNotes(t + 1).length, ceilingNotes(t).length + 1);
  assert.ok(ceilingNotes(6).every(inKey));
  assert.deepEqual(ceilingNotes(99), ceilingNotes(6));
  assert.deepEqual(ceilingNotes(undefined), ceilingNotes(1));
});

test('audio: the last three seconds tick faster and faster', () => {
  assert.deepEqual(tickTimes(3), [[0, true], [0.5, false], [1, true], [1.5, false], [2, true], [2.25, false], [2.5, false], [2.75, false]]);
  assert.ok(tickTimes(1.2).every(([at]) => at >= 0 && at < 1.2));
  assert.equal(gridDelay(10, 0.03, 0.25).toFixed(3), '0.030');
  assert.equal(gridDelay(10.1, 0.03, 0.25), 0); // the next line is too far away
  assert.equal(gridDelay(0, 0.03, 0.25).toFixed(3), '0.030');
});

// ---------- songs ----------

test('audio: there is one song per drill, all in one key, none shares a bass or lead line', () => {
  assert.deepEqual(DRILL_SONGS.map((s) => s.name), DRILLS.map((d) => d.name));
  for (const part of ['bass', 'lead', 'arp']) assert.equal(new Set(SONGS.map((s) => s[part])).size, SONGS.length, part);
  for (const s of SONGS) {
    assert.equal(s.bass.length, 16, s.name);
    assert.equal(s.arp.length, 16, s.name);
    assert.equal(s.lead.length, s.chords.length * 16, s.name);
    for (const d of ['kick', 'hat', 'clap']) assert.ok(s === TITLE_SONG ? s[d] === '' : s[d].length === 16, `${s.name} ${d}`);
    for (const x of [0, 0.3, 0.5, 0.8, 1]) {
      for (const i of steps(s)) {
        for (const e of musicStep(s, i, x)) {
          assert.ok(LAYERS.includes(e.layer));
          assert.ok(e.vel > 0 && e.vel <= 1);
          if (['kick', 'hat', 'clap'].includes(e.layer)) assert.equal(e.note, undefined);
          else assert.ok(inKey(e.note), `${s.name} step ${i} ${e.layer} ${e.note}`);
        }
      }
    }
  }
});

test('audio: a lead note never clashes with the chord under it', () => {
  // On a strong beat the lead must not sit a semitone away from a chord note.
  for (const s of SONGS) {
    for (const i of steps(s).filter((n) => n % 4 === 0)) {
      const ev = musicStep(s, i, 1);
      const lead = ev.find((e) => e.layer === 'lead');
      if (!lead) continue;
      const chord = musicStep(s, i - (i % 16), 1).filter((e) => e.layer === 'pad').map((e) => e.note);
      for (const c of chord) assert.notEqual((((lead.note - c) % 12) + 12) % 12, 1, `${s.name} step ${i}`);
    }
  }
});

test('audio: intensity only ever adds layers', () => {
  const on = (x) => LAYERS.filter((l) => layerMix(x)[l] > 0.02);
  assert.deepEqual(on(0), ['pad', 'bass']);
  assert.deepEqual(on(1), LAYERS);
  let before = layerMix(0);
  for (let x = 0.05; x <= 1.0001; x += 0.05) {
    const now = layerMix(x);
    for (const l of LAYERS) assert.ok(now[l] >= before[l] - 1e-9 && now[l] <= 1, `${l} at ${x}`);
    before = now;
  }
  assert.deepEqual(layerMix(NaN), layerMix(0));
  for (const s of DRILL_SONGS) {
    const count = (x) => steps(s).reduce((n, i) => n + musicStep(s, i, x).length, 0);
    assert.ok(count(0) < count(0.5) && count(0.5) < count(1), s.name);
    assert.ok(count(1) >= 3 * count(0), `${s.name}: ${count(0)} notes at 0, ${count(1)} at 1`);
  }
});

test('audio: the limiter curve is smooth, symmetric and can never clip', () => {
  const c = limiterCurve();
  const mid = (c.length - 1) / 2;
  assert.equal(c[mid], 0);
  for (let i = 1; i < c.length; i++) {
    assert.ok(c[i] >= c[i - 1]);
    assert.ok(Math.abs(c[i] + c[c.length - 1 - i]) < 1e-6);
    assert.ok(Math.abs(c[i]) <= 0.841); // -1.5 dBFS
  }
  const at = (v) => c[Math.round(((v + 2) / 4) * (c.length - 1))];
  assert.ok(Math.abs(at(0.5) - 0.5) < 1e-3, 'quiet sound passes unchanged');
});

// ---------- the player ----------

const CALLS = [
  ['ui'], ['start'], ['whoosh'], ['go'], ['decoy'], ['miss'], ['expire'], ['lock'], ['unlock'], ['tick'],
  ['hit', { streak: 1 }], ['hit', { streak: 10, perfect: true }], ['hit', { streak: 40, pan: -1, drill: 3 }],
  ['score', { score: 0 }], ['score', { score: 100 }], ['fanfare', { tier: 0 }], ['fanfare', { tier: 6 }],
  ['count', { n: 3 }], ['count', { n: 2 }], ['count', { n: 1 }], ['count', { n: 0 }], ['final'],
  ['ceiling', { tier: 1 }], ['ceiling', { tier: 6 }], ['overtake'], ['overtaken'], ['win'], ['lose'], ['retire'],
];

test('audio: every sound starts voices, in key, and survives missing or bad options', () => {
  for (const [name, opts] of CALLS) {
    for (const o of [opts, undefined, null, { streak: NaN, score: NaN, tier: NaN, n: NaN, seconds: NaN, pan: NaN, drill: 9 }]) {
      const ctx = fakeContext();
      const audio = createAudio({ context: ctx });
      audio.unlock();
      ctx.voices.length = 0; // without the silent start-up sound
      audio.play(name, o);
      assert.ok(ctx.voices.length > 0, `${name} is silent with ${JSON.stringify(o)}`);
      assertInKey(ctx.voices, name);
      for (const v of ctx.voices) assert.ok(v.start >= 0 && v.stop > v.start, name);
    }
  }
  const ctx = fakeContext();
  const audio = createAudio({ context: ctx });
  for (const name of ['nope', 'toString', '__proto__', undefined]) audio.play(name);
  assert.equal(ctx.voices.length, 0);
});

test('audio: the ceiling break grows with the tier', () => {
  const size = (tier) => {
    const ctx = fakeContext();
    createAudio({ context: ctx }).play('ceiling', { tier });
    return { voices: ctx.voices.length, end: Math.max(...ctx.voices.map((v) => v.stop)) };
  };
  for (let t = 1; t < 6; t++) {
    assert.ok(size(t + 1).voices > size(t).voices, `tier ${t + 1}`);
    assert.ok(size(t + 1).end > size(t).end, `tier ${t + 1}`);
  }
});

test('audio: the last-seconds sound ends on time, also when it joins the beat of the music', () => {
  const ctx = fakeContext();
  const audio = createAudio({ context: ctx });
  audio.musicStart(1);
  run(audio, ctx, 10);
  ctx.voices.length = 0;
  const now = ctx.currentTime;
  audio.play('final', { seconds: 3 });
  const end = Math.max(...ctx.voices.map((v) => v.stop));
  assert.ok(end >= now + 2.95 && end <= now + 3.13, `ends ${end - now} s later`);
  // The music began at 0.03 s with a line every quarter second. Eight ticks, all on a line.
  const ticks = ctx.voices.filter((v) => v.kind === 'osc' && v.freqs.length === 1 && v.start >= now);
  assert.equal(ticks.length, 8);
  for (const t of ticks) assert.ok(Math.abs(((t.start - 0.03 + 0.125) % 0.25) - 0.125) < 1e-6, `tick at ${t.start}`);
});

test('audio: the last-seconds sound is cut when the drill or the sound ends early', () => {
  for (const stop of ['musicStop', 'setEnabled']) {
    const ctx = fakeContext();
    const audio = createAudio({ context: ctx });
    audio.unlock();
    ctx.gains.length = 0;
    audio.play('final');
    const bus = ctx.gains[0]; // the riser's own output is made first
    assert.deepEqual(bus.targets, []);
    audio[stop](false);
    assert.deepEqual(bus.targets, [0], stop);
  }
});

test('audio: in SNAP the music stays below the GO signal', () => {
  const ctx = fakeContext();
  const audio = createAudio({ context: ctx });
  audio.unlock();
  ctx.voices.length = 0;
  audio.play('go');
  const signal = Math.min(...pitched(ctx.voices).map((v) => v.freqs[0]));
  assert.equal(signal, 880);
  for (const i of steps(DRILL_SONGS[0])) {
    for (const e of musicStep(DRILL_SONGS[0], i, 1)) if (e.note) assert.ok(hz(e.note) < signal, `step ${i} ${e.layer}`);
  }
});

test('audio: each drill song keeps playing without a hole, and musicStop ends it', () => {
  for (let d = 0; d < 5; d++) {
    const ctx = fakeContext();
    const audio = createAudio({ context: ctx });
    audio.setIntensity(1);
    audio.musicStart(d);
    run(audio, ctx, 20);
    assertInKey(ctx.voices, DRILL_SONGS[d].name);
    let covered = 0.05; // the sound reaches at least this far without a break
    for (const v of [...ctx.voices].sort((a, b) => a.start - b.start)) {
      assert.ok(v.start <= covered, `drill ${d}: silence at ${covered}`);
      covered = Math.max(covered, v.stop);
    }
    assert.ok(covered > 20);
    audio.musicStop();
    ctx.voices.length = 0;
    run(audio, ctx, 1);
    assert.equal(ctx.voices.length, 0);
  }
});

test('audio: setIntensity takes effect while the music plays', () => {
  const ctx = fakeContext();
  const audio = createAudio({ context: ctx });
  const density = (x) => {
    audio.setIntensity(x);
    run(audio, ctx, 2); // let the change arrive
    ctx.voices.length = 0;
    run(audio, ctx, 8);
    return ctx.voices.length;
  };
  audio.musicStart(1);
  const low = density(0);
  const high = density(1);
  assert.ok(high > low * 3, `${low} -> ${high}`);
  audio.setIntensity(NaN); // ignored
  audio.setIntensity(7); // clamped
  assert.ok(Math.abs(density(1) - high) <= high * 0.1);
  assert.ok(density(0) < high / 3);
});

test('audio: the title theme starts, survives repeated calls and gives way to the drill music', () => {
  const ctx = fakeContext();
  const audio = createAudio({ context: ctx });
  audio.titleMusic(true);
  audio.update();
  assert.equal(ctx.voices.length, 0, 'nothing before the first gesture');
  audio.unlock();
  run(audio, ctx, 3);
  const first = ctx.voices.length;
  assert.ok(first > 3);
  audio.titleMusic(true); // must not start again from the top
  audio.musicStop(); // ends drill music only
  run(audio, ctx, 3);
  assert.ok(ctx.voices.length > first);
  audio.musicStart(0);
  audio.titleMusic(false); // late call: must not stop the drill music
  ctx.voices.length = 0;
  run(audio, ctx, 3);
  assert.ok(ctx.voices.length > 3);
  audio.musicStop();
  ctx.voices.length = 0;
  run(audio, ctx, 1);
  assert.equal(ctx.voices.length, 0);
});

test('audio: switching sound off silences everything and brings the music back later', () => {
  const ctx = fakeContext();
  const audio = createAudio({ context: ctx });
  audio.musicStart(2);
  run(audio, ctx, 1);
  audio.setEnabled(false);
  assert.equal(audio.enabled, false);
  ctx.voices.length = 0;
  audio.play('hit', { streak: 3 });
  run(audio, ctx, 1);
  assert.equal(ctx.voices.length, 0);
  audio.setEnabled(true);
  run(audio, ctx, 1);
  assert.ok(ctx.voices.length > 0);
});

test('audio: a flickering lead does not spam the overtake sound', () => {
  const ctx = fakeContext();
  const audio = createAudio({ context: ctx });
  audio.unlock();
  ctx.voices.length = 0;
  audio.play('overtake');
  const n = ctx.voices.length;
  for (let i = 0; i < 20; i++) audio.play('overtake');
  assert.equal(ctx.voices.length, n);
  ctx.currentTime += 1;
  audio.play('overtake');
  assert.equal(ctx.voices.length, 2 * n);
});

test('audio: hundreds of sounds at once are capped', () => {
  const ctx = fakeContext();
  const audio = createAudio({ context: ctx });
  for (let i = 0; i < 300; i++) audio.play('hit', { streak: i });
  const capped = ctx.voices.length;
  assert.ok(capped >= 60 && capped <= 120, `${capped} voices`);
  ctx.currentTime += 5;
  audio.play('hit');
  assert.ok(ctx.voices.length > capped, 'and sound comes back when they have ended');
});

test('audio: without Web Audio every call is a quiet no-op', () => {
  assert.equal(globalThis.AudioContext, undefined);
  const audio = createAudio();
  audio.unlock();
  for (const [name, opts] of CALLS) audio.play(name, opts);
  audio.musicStart(1);
  audio.titleMusic(true);
  audio.setIntensity(0.7);
  audio.update();
  audio.titleMusic(false);
  audio.musicStop();
  audio.setEnabled(false);
  audio.setEnabled(true);
  assert.equal(audio.peak(), 0);
});

test('audio: a sound asked for in the same press that unlocks the browser is not lost', async () => {
  const ctx = fakeContext();
  ctx.state = 'suspended';
  ctx.resume = () => Promise.resolve().then(() => { ctx.state = 'running'; });
  globalThis.AudioContext = function AudioContext() { return ctx; };
  try {
    const audio = createAudio();
    audio.unlock();
    ctx.voices.length = 0;
    audio.play('start');
    assert.equal(ctx.voices.length, 0);
    await new Promise((r) => setTimeout(r, 5));
    assert.ok(ctx.voices.length > 3);
  } finally {
    delete globalThis.AudioContext;
  }
});
