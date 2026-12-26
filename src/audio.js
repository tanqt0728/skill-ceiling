// All sound is synthesized with the Web Audio API. There are no audio files.
// Browsers only allow sound after a user gesture, so nothing plays before
// unlock() has been called from a click, touch or key press.
//
// The first half of this file is pure (notes, songs, layers) and is tested in
// Node. The second half, createAudio(), turns those notes into sound.
//
// Signal path: effects and music -> reverb (six short feedback delays) ->
// compressor -> soft limiter that cannot pass 0.84 -> volume -> speakers.

import { clamp, lerp } from './util.js';
import { mulberry32 } from './rng.js';

// ---------- notes (pure) ----------
// Everything is in one key: A minor, the same seven notes as C major. Hits and
// melodies use only A C D E G, which fit over every chord in the game, so a hit
// is never out of tune with the music under it. Notes are MIDI numbers, 69 = A4.

export const SCALE = Object.freeze([0, 2, 4, 5, 7, 9, 11]); // the key, as steps above C
const PENTA = [0, 3, 5, 7, 10]; // A C D E G, as steps above A

export const hz = (note) => 440 * 2 ** ((note - 69) / 12);

export const inKey = (note) => Number.isInteger(note) && SCALE.includes(((note % 12) + 12) % 12);

/** Note number `degree` of the five-note scale, counted up from the A in `base`. */
export const penta = (degree, base = 69) => base + 12 * Math.floor(degree / 5) + PENTA[((degree % 5) + 5) % 5];

/** Hits climb two octaves with the streak, then circle around the top. */
export function hitNote(streak) {
  const n = Math.max(1, Math.floor(Number(streak) || 1)) - 1;
  return penta(n <= 10 ? n : 8 + ((n - 10) % 3));
}

/** Count-in: 3, 2, 1 step up. */
export const countNote = (n) => ({ 3: 69, 2: 72, 1: 76 })[n] ?? 69;

/** The more ranks a player has broken through, the more notes the break gets. */
export function ceilingNotes(tier) {
  return [69, 72, 76, 81, 84, 88, 93, 96].slice(0, 2 + clamp(Math.round(Number(tier) || 1), 1, 6));
}

/** Seconds from now at which the last-seconds clock ticks: [time, strong]. */
export function tickTimes(seconds = 3) {
  return [5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1, 0.75, 0.5, 0.25]
    .filter((left) => left <= seconds)
    .map((left) => [seconds - left, Number.isInteger(left)]);
}

/** Wait this long and `t` lands on the grid; 0 when the next line is further than `max`. */
export function gridDelay(t, start, step, max = 0.08) {
  const wait = (step - ((((t - start) % step) + step) % step)) % step;
  return wait <= max ? wait : 0;
}

// ---------- songs (pure) ----------
// 16 steps make a bar. In the bass and drum lines a capital always plays and a
// small letter joins at medium intensity. Bass: r root, f fifth, o octave.
// Lead digits count up the five-note scale from A4 (0 = A4, 5 = A5). Arp digits
// walk up the notes of the chord. A dot is a rest.

const CHORDS = {
  Am: { root: 45, notes: [57, 60, 64] },
  C: { root: 48, notes: [55, 60, 64] },
  Dm: { root: 50, notes: [57, 62, 65] },
  Em: { root: 40, notes: [55, 59, 64] },
  F: { root: 41, notes: [53, 57, 60] },
  G: { root: 43, notes: [55, 59, 62] },
};

/** One song per drill, in run order. All share the key, none shares a line. */
export const DRILL_SONGS = Object.freeze([
  { // SNAP: a standoff. A heartbeat, long gaps, and every note stays below the GO signal (A5).
    name: 'SNAP', bpm: 108, level: 1, chords: ['Am', 'Am', 'F', 'G'], bassLen: 2.4,
    bass: 'R..R......r.f.r.', kick: 'X..x......X.....', hat: '....x.......x.x.', clap: '............x...',
    lead: '0.....3.....2...1.....3.....0...1.....3.....1...2.....4...2.4...', arp: '..0...1...2...1.',
    voice: { type: 'triangle', len: 3, send: 0.3 }, double: -5,
  },
  { // FLICK: quick and bouncy.
    name: 'FLICK', bpm: 120, level: 1, chords: ['Am', 'F', 'C', 'G'], bassLen: 1.4,
    bass: 'R..r..O.R.rr..o.', kick: 'X...X...X...X.x.', hat: 'x.X.x.X.x.X.x.X.', clap: '....X.......X..x',
    lead: '5..3..5.4...3...5..3..6.5...3...4..3..1.3...4...2..3..4.2.4.3...', arp: '0.1.2.3.2.1.0.1.',
    voice: { type: 'square', len: 1.6, cut: 2600, send: 0.15 },
  },
  { // TRACK: one long unbroken line, like the movement it asks for.
    name: 'TRACK', bpm: 120, level: 0.76, chords: ['C', 'G', 'Am', 'F'], bassLen: 7,
    bass: 'R.......O...f...', kick: 'X.......X.....x.', hat: '..x...x...x...x.', clap: '........x.......',
    lead: '3.4.6.4.3.4.1.3.2.4.7.4.2.4.0.2.0.1.3.5.3.1.0.1.1.3.5.6.5.3.1.0.', arp: '0.2.1.3.2.4.3.1.',
    voice: { type: 'sine', len: 2.6, send: 0.35 },
  },
  { // RADAR: slow and deep, with single pings that ring out.
    name: 'RADAR', bpm: 96, level: 0.88, chords: ['Am', 'Dm', 'Am', 'Em'], bassLen: 4,
    bass: 'R.....R..r....f.', kick: 'X.....x...X.....', hat: '......x.......x.', clap: '........x.......',
    lead: '5.......3.......7.......5.......6.......5.......8.......4.......', arp: '..0...1...2...3.',
    voice: { type: 'sine', len: 6, send: 0.8 },
  },
  { // SYNC: clockwork in straight sixteenths, with a lead that counts in threes.
    name: 'SYNC', bpm: 120, level: 1.04, chords: ['F', 'G', 'Am', 'Am'], bassLen: 1,
    bass: 'R.r.R.r.R.r.R.o.', kick: 'X...X...X...X...', hat: 'X.xxX.xxX.xxX.xx', clap: '....X.......X...',
    lead: '1..3..5..1..3.5.2..4..7..2..4.7.3..5..6..3..5.6.5..6..8..6..5.3.', arp: '0.1.2.0.1.2.0.1.',
    voice: { type: 'square', len: 1.1, cut: 3400, send: 0.12 },
  },
].map(Object.freeze));

/** The title theme: slow chords, a few bells, no drums. */
export const TITLE_SONG = Object.freeze({
  name: 'TITLE', bpm: 72, level: 0.75, chords: ['Am', 'F', 'C', 'G', 'Am', 'F', 'G', 'C'], bassLen: 14,
  bass: 'R...............', kick: '', hat: '', clap: '',
  lead: '3.......5...6...5...........3...4.......3...1...2...............'
    + '3.......5...6...8.......6...5...7.......4.......6...............',
  arp: '....0...1...2...',
  voice: { type: 'sine', len: 9, send: 0.7 },
  mix: Object.freeze({ pad: 1, bass: 0.6, lead: 1, arp: 0.6, kick: 0, hat: 0, clap: 0, shine: 0 }),
});

/** How loud each music layer is at intensity x. Every layer only grows with x. */
export function layerMix(x) {
  const k = clamp(Number(x) || 0);
  const rise = (from, to) => clamp((k - from) / (to - from));
  return {
    pad: 1, // always there
    bass: lerp(0.75, 1, k), // always there
    kick: rise(0.05, 0.4),
    lead: rise(0.15, 0.55),
    hat: rise(0.3, 0.7),
    clap: rise(0.45, 0.8),
    arp: rise(0.55, 0.9),
    shine: rise(0.75, 1), // the lead again, one octave up (down in SNAP)
  };
}

/**
 * Everything that starts on one sixteenth of a song.
 * @returns {{layer:string, vel:number, note?:number, len?:number, side?:number}[]} len is in steps, side is -1 left to 1 right
 */
export function musicStep(song, step, x) {
  const mix = song.mix || layerMix(x);
  const i = step % 16;
  const chord = CHORDS[song.chords[Math.floor(step / 16) % song.chords.length]];
  const out = [];
  const add = (layer, vel, extra) => { if (vel > 0.02) out.push({ layer, vel, ...extra }); };
  const plays = (line) => {
    const ch = line[i] || '.';
    return ch !== '.' && (ch === ch.toUpperCase() || x >= 0.4) ? ch.toLowerCase() : '';
  };

  if (i === 0) chord.notes.forEach((note, n) => add('pad', mix.pad, { note, len: 16, side: n - 1 }));
  const b = plays(song.bass);
  if (b) add('bass', mix.bass, { note: chord.root + { r: 0, f: 7, o: 12 }[b], len: song.bassLen });
  for (const drum of ['kick', 'hat', 'clap']) if (plays(song[drum])) add(drum, mix[drum]);
  const lead = song.lead[step % song.lead.length];
  if (lead !== '.') {
    add('lead', mix.lead, { note: penta(Number(lead)), len: song.voice.len });
    add('shine', mix.shine, { note: penta(Number(lead) + (song.double ?? 5)), len: song.voice.len });
  }
  const a = song.arp[i];
  if (a !== '.') add('arp', mix.arp, { note: chord.notes[a % 3] + 12 * (1 + Math.floor(a / 3)), len: 1.6 });
  return out;
}

// ---------- the player ----------

const CEILING = 0.84; // no sample can be larger than this (-1.5 dBFS)
const AHEAD = 0.18; // seconds of music scheduled in advance
const MAX_VOICES = 120; // a safety net for sped-up test runs; a real run stays far below
const MIX = { sfx: 1.15, music: 0.5 };
// Balance between the effects, set from the measured levels (test/audio-render.mjs). 1 when not listed.
const TRIM = {
  ui: 0.8, start: 0.75, whoosh: 0.65, count: 0.95, go: 1.7, decoy: 1.2, hit: 1.35, miss: 1.1, expire: 0.85, lock: 0.95, unlock: 0.9,
  tick: 1.2, score: 1.2, ceiling: 0.8, win: 0.72, lose: 0.75, retire: 0.72,
};
// The same sound twice within this many seconds plays once.
const MIN_GAP = { overtake: 0.6, overtaken: 0.6, lock: 0.09, unlock: 0.09, tick: 0.03, ui: 0.03, miss: 0.04 };

// What a hit sounds like in each drill: a snap, breaking glass, a chime, a sonar ping, a machined click.
const HITS = [
  { type: 'square', gain: 0.1, dur: 0.3, cut: 3600, thump: 0.2, click: 0.24, clickHz: 2200, send: 0.2 },
  { type: 'triangle', gain: 0.17, dur: 0.32, thump: 0.17, click: 0.2, clickHz: 5200, glass: 0.14, send: 0.25 },
  { type: 'sine', gain: 0.18, dur: 0.36, thump: 0.12, click: 0.08, clickHz: 3000, send: 0.4 },
  { type: 'sine', gain: 0.11, dur: 0.6, thump: 0.14, click: 0.08, clickHz: 1600, send: 0.8 },
  { type: 'triangle', gain: 0.17, dur: 0.26, thump: 0.2, click: 0.26, clickHz: 3400, ring: 0.08, send: 0.15 },
];

/** Straight up to 0.6, then bends so that even a huge input stays below CEILING. */
export function limiterCurve(size = 4097) {
  const curve = new Float32Array(size);
  const knee = 0.6;
  for (let i = 0; i < size; i++) {
    const v = (i / (size - 1)) * 4 - 2; // the shaper is fed at half level, so it covers -2 to 2
    const a = Math.abs(v);
    curve[i] = Math.sign(v) * (a <= knee ? a : knee + (CEILING - knee) * Math.tanh((a - knee) / (CEILING - knee)));
  }
  return curve;
}

/**
 * @param {{context?: BaseAudioContext}} options context: a ready-made context, used to render
 *   sound offline in the automated check. The game passes nothing.
 */
export function createAudio({ context = null } = {}) {
  let ctx = null;
  let enabled = true;
  let analyser = null;
  let scope = null;
  let noiseBuf = null;
  let volume = null; // last gain, 0 when sound is off
  let sfx = null; // a bus is { dry, wet }: the straight sound and the way into the reverb
  let musicBus = null; // turned down for a moment by the big sounds
  let musicWet = null;
  let riser = null; // the bus of the last-seconds riser while it runs
  let trim = 1; // the TRIM of the effect that is being started
  let ends = []; // end times of the voices that are still playing
  let late = []; // sounds asked for while the browser was still starting the context
  const lastAt = {};
  const rng = mulberry32(0x5ce1); // only for noise and small variations, never for the game
  let want = null; // the song that should be playing
  let session = null; // the song that is playing: { song, bus, step, start, next, x }
  let intensity = 0.4;

  const ready = () => !!ctx && (!!context || ctx.state === 'running');

  // ----- set-up -----

  function gainNode(value, to) {
    const g = ctx.createGain();
    g.gain.value = value;
    if (to) g.connect(to);
    return g;
  }

  function filterNode(type, freq, q) {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  function panned(pan, to) {
    if (!pan || !ctx.createStereoPanner) return to;
    const p = ctx.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    p.connect(to);
    return p;
  }

  /**
   * Six short delay lines that feed each other: a small bright room that rings
   * for about 0.9 s. The lengths share no common rhythm, so no pitch stands out.
   */
  function makeReverb(to) {
    const input = gainNode(1);
    const wet = gainNode(0.4, to);
    const lines = [0.0311, 0.0413, 0.0539, 0.0671, 0.0793, 0.0977];
    const mixBack = gainNode(-2 / lines.length); // with this value the mixing itself adds no energy
    lines.forEach((time, i) => {
      const line = ctx.createDelay(0.1);
      line.delayTime.value = time;
      const damp = filterNode('lowpass', 4200, -3);
      const back = gainNode(10 ** ((-3 * time) / 0.9));
      input.connect(line);
      line.connect(damp);
      damp.connect(back);
      back.connect(line);
      back.connect(mixBack);
      mixBack.connect(line);
      damp.connect(panned(i % 2 ? 0.75 : -0.75, wet));
    });
    return input;
  }

  function build() {
    volume = gainNode(enabled ? 1 : 0, ctx.destination);
    analyser = ctx.createAnalyser(); // lets the automated check confirm that sound is produced
    analyser.fftSize = 2048;
    scope = new Float32Array(analyser.fftSize);
    volume.connect(analyser);
    const shaper = ctx.createWaveShaper();
    shaper.curve = limiterCurve();
    shaper.connect(volume);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.knee.value = 8;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.14;
    comp.connect(gainNode(0.5, shaper));
    const clean = filterNode('highpass', 28, -3); // removes any constant offset and useless rumble
    clean.connect(comp);
    const room = makeReverb(clean);
    sfx = { dry: gainNode(MIX.sfx, clean), wet: gainNode(MIX.sfx, room) };
    musicBus = gainNode(MIX.music, clean);
    musicWet = gainNode(MIX.music, room);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = rng() * 2 - 1;
    // Chrome's compressor holds back the very first sound by about 10 dB. Let that be one nobody can hear.
    noise({ dur: 0.2, gain: 0.0001 });
  }

  function ensure() {
    if (!ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!context && !AC) return null;
      ctx = context || new AC();
      build();
    }
    if (!context && ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().then(playLate).catch(() => {});
    return ctx;
  }

  // ----- voices -----

  function claim(until) {
    const now = ctx.currentTime;
    ends = ends.filter((t) => t > now);
    if (ends.length >= MAX_VOICES) return false;
    ends.push(until);
    return true;
  }

  /** Volume shape. swell: grows until the very end and then stops dead. */
  function shape(param, t0, { gain, dur, attack, hold = 0, swell = false }) {
    if (swell) {
      param.setValueAtTime(gain * 0.04, t0);
      param.exponentialRampToValueAtTime(gain, t0 + dur - 0.03);
    } else {
      param.setValueAtTime(0, t0);
      param.linearRampToValueAtTime(gain, t0 + attack);
      if (hold) param.setValueAtTime(gain, t0 + attack + hold);
    }
    param.exponentialRampToValueAtTime(0.0001, t0 + dur);
  }

  /** source -> (filter) -> volume shape -> (pan) -> bus, with an optional share to the reverb. */
  function wire(source, t0, o) {
    const g = gainNode(0); // not the default 1: the first sample can fall just before t0 and would click
    shape(g.gain, t0, { ...o, gain: o.gain * trim });
    if (o.cut) {
      const f = filterNode(o.filter || 'lowpass', o.cut, o.q ?? 0);
      if (o.cutTo) {
        f.frequency.setValueAtTime(o.cut, t0);
        f.frequency.exponentialRampToValueAtTime(o.cutTo, t0 + o.dur);
      }
      source.connect(f);
      f.connect(g);
    } else {
      source.connect(g);
    }
    const bus = o.bus || sfx;
    g.connect(panned(o.pan, bus.dry));
    if (o.send) g.connect(gainNode(o.send, bus.wet));
  }

  /** One oscillator. `note` is a note of the key; `freq` is for drums and thuds, which have no pitch. */
  function tone(o) {
    const { note, toNote, type = 'triangle', dur = 0.12, at = 0, attack = 0.003, detune = 0 } = o;
    const t0 = ctx.currentTime + at;
    if (!claim(t0 + dur)) return;
    const from = note != null ? hz(note) : o.freq;
    const to = toNote != null ? hz(toNote) : o.to;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t0);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    if (detune) osc.detune.value = detune;
    wire(osc, t0, { ...o, dur, attack });
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  /** A burst of filtered noise: freq (and to, when it sweeps) set the color. */
  function noise(o) {
    const { dur = 0.1, at = 0, attack = 0.001, freq = 4000, to = 0, type = 'bandpass', q = type === 'bandpass' ? 0.9 : 0 } = o;
    const t0 = ctx.currentTime + at;
    if (!claim(t0 + dur)) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    wire(src, t0, { ...o, dur, attack, filter: type, cut: freq, cutTo: to, q });
    src.start(t0, rng() * 1.9);
    src.stop(t0 + dur + 0.02);
  }

  /** Turns the music down at once and lets it come back after `hold` seconds. */
  function duck(depth, hold) {
    const g = musicBus.gain;
    const now = ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(depth * MIX.music, now, 0.012);
    g.setTargetAtTime(MIX.music, now + hold, 0.18);
  }

  /** A bus of its own, so that a song or the riser can be faded out while its notes still ring. */
  const makeBus = (level, to, wetTo) => ({ dry: gainNode(level, to), wet: gainNode(level, wetTo) });

  function fadeBus(bus, tau) {
    for (const { gain } of [bus.dry, bus.wet]) {
      gain.cancelScheduledValues(ctx.currentTime);
      gain.setTargetAtTime(0, ctx.currentTime, tau);
    }
  }

  const kick = (gain, at = 0, bus = sfx) => tone({ freq: 140, to: 44, type: 'sine', dur: 0.2, gain, at, bus });

  /** Plays [time, note, length] rows with one voice. */
  function phrase(rows, voice) {
    for (const [at, note, dur] of rows) tone({ ...voice, note, dur, at });
  }

  function cutRiser() {
    if (riser) fadeBus(riser, 0.015);
    riser = null;
  }

  // ----- effects -----

  const sounds = {
    ui() { tone({ note: 76, dur: 0.06, gain: 0.12 }); },
    start() {
      phrase([[0, 72, 0.16], [0.07, 76, 0.16], [0.14, 79, 0.16], [0.21, 84, 0.34]], { gain: 0.2, send: 0.3 });
      kick(0.3);
    },
    whoosh() { noise({ dur: 0.45, attack: 0.12, gain: 0.55, freq: 300, to: 3200, send: 0.2 }); },

    /** 3, 2, 1 step up. n = 0 is an optional low "begin" hit; leave it out before SNAP. */
    count({ n = 3 }) {
      if (n <= 0) {
        for (const note of [57, 64, 69]) tone({ note, type: 'sawtooth', cut: 1500, cutTo: 300, dur: 0.4, gain: 0.09, send: 0.3 });
        kick(0.3);
        return;
      }
      const note = countNote(n);
      tone({ note, dur: 0.2, gain: 0.26, send: 0.25 });
      tone({ note: note + 12, type: 'sine', dur: 0.09, gain: 0.09 });
      noise({ dur: 0.02, gain: 0.12, freq: 3000 });
    },

    // The signal has to be instant and unlike anything else in SNAP.
    go() {
      duck(0.3, 0.2);
      tone({ note: 81, type: 'square', dur: 0.16, gain: 0.26, attack: 0.001, cut: 6500 });
      tone({ note: 88, dur: 0.26, gain: 0.13, attack: 0.001, send: 0.25 });
      noise({ dur: 0.03, gain: 0.3, freq: 3200 });
    },
    /** The fake: F and B together, the one sour pair in the key. */
    decoy() {
      tone({ note: 53, type: 'sawtooth', dur: 0.2, gain: 0.16, cut: 1300 });
      tone({ note: 59, type: 'sawtooth', dur: 0.2, gain: 0.13, cut: 1300 });
    },

    hit({ streak = 1, perfect = false, pan = 0, drill = null }) {
      const note = hitNote(streak);
      const h = HITS[drill ?? (session && session.song !== TITLE_SONG ? DRILL_SONGS.indexOf(session.song) : 1)] || HITS[1];
      const p = clamp(Number(pan) || 0, -1, 1) * 0.6;
      tone({ note, type: h.type, dur: h.dur, gain: h.gain, cut: h.cut, pan: p, send: h.send });
      tone({ note: note + 12, type: 'sine', dur: h.dur * 0.6, gain: 0.07, pan: p });
      tone({ freq: 190, to: 62, type: 'sine', dur: 0.09, gain: h.thump, pan: p });
      noise({ dur: 0.025, gain: h.click, freq: h.clickHz, pan: p });
      if (h.ring) phrase([[0, note + 19, 0.12], [0, note + 24, 0.08]], { type: 'square', gain: h.ring, pan: p });
      if (h.glass) for (const at of [0.02, 0.05, 0.09]) noise({ dur: 0.05, gain: h.glass, freq: 6000 + 20000 * at, at, pan: p + (rng() - 0.5) * 0.6, send: 0.3 });
      if (streak >= 5 && streak % 5 === 0) phrase([[0.04, note + 12, 0.2], [0.08, note + 12, 0.3]], { gain: 0.07, send: 0.5, pan: p });
      if (perfect) phrase([[0.05, 91, 0.2], [0.1, 96, 0.3]], { type: 'sine', gain: 0.1, send: 0.5, pan: p });
    },
    miss() {
      tone({ freq: 160, to: 62, type: 'sawtooth', dur: 0.22, gain: 0.26, cut: 900 });
      noise({ dur: 0.12, gain: 0.3, freq: 480 });
    },
    expire() { tone({ note: 64, toNote: 57, type: 'sine', dur: 0.14, gain: 0.13 }); },
    lock() { tone({ note: 79, type: 'sine', dur: 0.1, gain: 0.12, send: 0.2 }); },
    unlock() { tone({ note: 74, type: 'sine', dur: 0.08, gain: 0.07 }); },
    tick() { tone({ note: 83, type: 'square', dur: 0.03, gain: 0.08, cut: 5000 }); },

    /** Last seconds of a timed drill: a riser and a clock that both end on time. */
    final({ seconds = 3 }) {
      cutRiser();
      const total = clamp(Number(seconds) || 3, 0.5, 5);
      // Songs at 120 beats a minute have a line every quarter second: join it when it is close.
      const wait = session ? gridDelay(ctx.currentTime, session.start, stepLen(session.song) * 2) : 0;
      const dur = total - wait;
      const bus = makeBus(1, sfx.dry, sfx.wet);
      riser = bus;
      tone({ note: 45, toNote: 57, type: 'sawtooth', dur, at: wait, gain: 0.08, swell: true, cut: 260, cutTo: 4200, pan: -0.4, bus });
      tone({ note: 52, toNote: 64, type: 'sawtooth', detune: 7, dur, at: wait, gain: 0.065, swell: true, cut: 260, cutTo: 4200, pan: 0.4, bus });
      noise({ dur, at: wait, gain: 0.15, swell: true, freq: 500, to: 7000, q: 1, bus });
      for (const [at, strong] of tickTimes(total)) {
        const left = total - at;
        const note = left > 2 ? 81 : left > 1 ? 84 : 88;
        tone({ note, type: 'square', cut: 5200, dur: strong ? 0.09 : 0.06, gain: strong ? 0.26 : 0.17, at: at + wait, bus });
        noise({ dur: 0.02, gain: strong ? 0.28 : 0.2, freq: 4200, at: at + wait, bus });
      }
    },

    score({ score = 50 }) {
      const steps = 2 + Math.round(clamp((Number(score) || 0) / 100) * 6);
      for (let i = 0; i < steps; i++) tone({ note: penta(i + 1, 57), dur: i === steps - 1 ? 0.3 : 0.12, gain: 0.19, at: i * 0.055, send: 0.25 });
    },

    /** A rank line breaks: cracks, a boom and a chord. Each tier adds notes, length and weight. */
    ceiling({ tier = 1 }) {
      const k = (clamp(Math.round(Number(tier) || 1), 1, 6) - 1) / 5;
      duck(0.35, 0.35 + 0.4 * k);
      const cracks = 4 + Math.round(6 * k);
      for (let i = 0; i < cracks; i++) {
        noise({ dur: 0.03 + 0.05 * rng(), gain: 0.34 - 0.02 * i, freq: 2400 + 4200 * rng(), at: i * 0.024 * (0.7 + 0.6 * rng()), pan: i % 2 ? 0.55 : -0.55, send: 0.3 });
      }
      tone({ freq: 130, to: 36, type: 'sine', dur: lerp(0.35, 0.7, k), gain: lerp(0.4, 0.6, k) });
      noise({ dur: lerp(0.25, 0.7, k), gain: lerp(0.1, 0.18, k), freq: 700, to: 160, type: 'lowpass' });
      const dur = lerp(0.35, 1, k);
      ceilingNotes(tier).forEach((note, i) => {
        tone({ note, dur, gain: 0.14, at: 0.03 + i * 0.045, pan: i % 2 ? 0.25 : -0.25, send: 0.45 });
      });
      if (k >= 0.6) for (const note of [57, 64, 69]) tone({ note, type: 'sawtooth', cut: 2200, cutTo: 400, dur: dur * 1.3, gain: 0.07 * k, at: 0.03, send: 0.4 });
      if (k >= 0.8) noise({ dur: 1.2 * k, attack: 0.2, gain: 0.07, freq: 7000, type: 'highpass', send: 0.3, at: 0.1 });
    },

    /** The player passes the rival: the game's three-note motif, up. */
    overtake() {
      duck(0.55, 0.25);
      const rows = [[0, 76, 0.13], [0.07, 81, 0.13], [0.14, 84, 0.3]];
      phrase(rows, { gain: 0.2, send: 0.35 });
      phrase(rows, { type: 'square', cut: 3000, gain: 0.06 });
      noise({ dur: 0.28, attack: 0.1, gain: 0.3, freq: 700, to: 5000, send: 0.2 });
    },
    /** The rival passes the player: the same motif, down and dull. */
    overtaken() {
      duck(0.55, 0.25);
      const rows = [[0, 72, 0.15], [0.09, 69, 0.15], [0.18, 64, 0.32]];
      phrase(rows, { type: 'sawtooth', cut: 1100, gain: 0.17, send: 0.2 });
      phrase(rows, { type: 'sine', gain: 0.13 });
      noise({ dur: 0.32, attack: 0.05, gain: 0.3, freq: 3000, to: 350 });
    },

    // ----- endings -----
    win() {
      duck(0.2, 1.5);
      phrase([[0, 76, 0.16], [0.14, 79, 0.16], [0.28, 84, 0.3], [0.56, 86, 0.3], [0.84, 88, 1.3]], { gain: 0.2, send: 0.4 });
      phrase([[0, 64, 0.16], [0.14, 67, 0.16], [0.28, 72, 0.3], [0.56, 74, 0.3], [0.84, 76, 1.2]], { type: 'square', cut: 2400, gain: 0.07 });
      const stabs = [[0.28, 'C', 0.32], [0.56, 'G', 0.32], [0.84, 'C', 1.4]];
      for (const [at, name, dur] of stabs) {
        CHORDS[name].notes.forEach((note, i) => tone({ note, type: 'sawtooth', cut: 2600, cutTo: 500, dur, gain: 0.08, at, pan: (i - 1) * 0.4, send: 0.3 }));
        tone({ note: CHORDS[name].root - 12, dur, gain: 0.24, at });
        kick(0.4, at);
      }
      [9, 11, 13, 15].forEach((d, i) => tone({ note: penta(d), type: 'sine', dur: 0.5, gain: 0.05, at: 1 + i * 0.08, pan: i % 2 ? 0.5 : -0.5, send: 0.6 }));
      noise({ dur: 1.1, gain: 0.09, freq: 6500, type: 'highpass', at: 0.84, send: 0.3 });
    },
    /** Soft, and it ends on an open chord: the answer is another try. */
    lose() {
      duck(0.2, 1.5);
      phrase([[0, 72, 0.4], [0.3, 69, 0.4], [0.6, 67, 0.4], [0.95, 64, 1.2]], { gain: 0.2, send: 0.45 });
      for (const [at, name, dur] of [[0, 'Am', 0.6], [0.6, 'F', 0.4], [0.95, 'Em', 1.4]]) {
        CHORDS[name].notes.forEach((note, i) => tone({ note, type: 'sawtooth', cut: 700, dur, attack: 0.03, gain: 0.08, at, pan: (i - 1) * 0.4, send: 0.3 }));
        tone({ note: CHORDS[name].root, type: 'sine', dur, attack: 0.01, gain: 0.22, at });
      }
    },
    /** Three defenses in a row: the longest and biggest sound in the game. */
    retire() {
      duck(0.1, 3.6);
      noise({ dur: 0.75, gain: 0.36, swell: true, freq: 900, to: 5000 });
      for (let i = 0; i < 6; i++) kick(0.16 + 0.04 * i, i * 0.12);
      const at0 = 0.75;
      const melody = [[0, 72, 0.3], [0.25, 76, 0.3], [0.5, 81, 0.5], [1, 79, 0.3], [1.25, 83, 0.3], [1.5, 86, 0.5], [2, 88, 2]];
      phrase(melody.map(([t, n, d]) => [t + at0, n, d]), { gain: 0.19, send: 0.45 });
      phrase(melody.map(([t, n, d]) => [t + at0, n - 12, d]), { type: 'square', cut: 2600, gain: 0.07 });
      for (const [t, name, dur] of [[0, 'F', 1], [1, 'G', 1], [2, 'C', 2.2]]) {
        const at = t + at0;
        CHORDS[name].notes.forEach((note, i) => tone({ note, type: 'sawtooth', cut: 3000, cutTo: 600, dur, gain: 0.09, at, pan: (i - 1) * 0.5, send: 0.35 }));
        tone({ note: CHORDS[name].root - 12, dur, gain: 0.26, at });
        kick(0.45, at);
        noise({ dur: 0.9, gain: 0.08, freq: 6000, type: 'highpass', at, send: 0.3 });
      }
      for (let i = 0; i < 12; i++) tone({ note: penta(16 - i), type: 'sine', dur: 0.6, gain: 0.05, at: at0 + 2.1 + i * 0.09, pan: i % 2 ? 0.6 : -0.6, send: 0.6 });
    },

    fanfare({ tier = 3 }) {
      const notes = [72, 76, 79, 84, 88, 91, 96].slice(0, 3 + clamp(Math.round(Number(tier) || 0), 0, 4));
      notes.forEach((note, i) => tone({ note: note - 12, dur: 0.5, gain: 0.19, at: i * 0.09, send: 0.35 }));
      const end = notes.length * 0.09;
      tone({ note: notes[notes.length - 1], type: 'sine', dur: 0.9, gain: 0.13, at: end, send: 0.4 });
      noise({ dur: 0.7, gain: 0.07, freq: 6000, at: end, type: 'highpass' });
    },
  };

  // ----- music -----

  const stepLen = (song) => 60 / song.bpm / 4;

  /** Turns one row of musicStep() into sound. */
  function playNote(e, song, at, x, index) {
    const { bus } = session;
    const len = (e.len || 1) * stepLen(song);
    const side = index % 2 ? 0.6 : -0.6;
    const v = song.voice;
    switch (e.layer) {
      case 'pad':
        tone({ note: e.note, type: 'sawtooth', cut: lerp(420, 900, x), dur: len * 1.6, attack: len * 0.3, hold: len * 0.6, gain: 0.034 * e.vel, at, pan: e.side * 0.7, send: 0.35, bus });
        break;
      case 'bass':
        tone({ note: e.note, type: 'sawtooth', cut: lerp(400, 1500, x), dur: len + 0.05, attack: 0.008, hold: len * 0.4, gain: 0.11 * e.vel, at, bus });
        tone({ note: e.note, type: 'sine', dur: len + 0.05, attack: 0.008, hold: len * 0.4, gain: 0.08 * e.vel, at, bus });
        break;
      case 'kick': kick(0.22 * e.vel, at, bus); break;
      case 'hat': noise({ dur: 0.05, gain: 0.2 * e.vel, freq: 7600, type: 'highpass', at, pan: side * 0.6, bus }); break;
      case 'clap': noise({ dur: 0.14, gain: 0.45 * e.vel, freq: 1800, at, send: 0.25, bus }); break;
      case 'arp': tone({ note: e.note, dur: len + 0.06, gain: 0.1 * e.vel, at, pan: side, send: 0.3, bus }); break;
      case 'lead': tone({ note: e.note, type: v.type, cut: v.cut, dur: len + 0.08, attack: 0.006, gain: (v.type === 'square' ? 0.09 : 0.16) * e.vel, at, pan: 0.12, send: v.send, bus }); break;
      default: tone({ note: e.note, type: 'sine', dur: len, gain: 0.06 * e.vel, at, pan: -0.35, send: 0.5, bus }); // shine
    }
  }

  function startSession() {
    const song = want;
    const at = ctx.currentTime + 0.03;
    session = { song, bus: makeBus(song.level, musicBus, musicWet), step: 0, start: at, next: at, x: intensity };
  }

  function stopSession(fade) {
    if (session) fadeBus(session.bus, fade / 4);
    session = null;
  }

  function schedule() {
    const s = session;
    const now = ctx.currentTime;
    const len = stepLen(s.song);
    if (s.next < now) { // the tab was hidden for a while: carry on from here
      s.next = now + 0.03;
      s.start = s.next - s.step * len;
    }
    while (s.next < now + AHEAD) {
      s.x += (intensity - s.x) * 0.25; // new layers arrive over a few notes, not in one jump
      const x = s.song.mix ? 0.3 : s.x;
      musicStep(s.song, s.step, x).forEach((e) => playNote(e, s.song, s.next - now, x, s.step >> 1));
      s.step += 1;
      s.next += len;
    }
  }

  function playLate() {
    const fresh = late.filter((s) => Date.now() - s.t < 300);
    late = [];
    for (const s of fresh) api.play(s.name, s.opts);
  }

  const api = {
    /** Call from a user gesture. Safe to call many times. */
    unlock() { if (enabled) ensure(); },
    setEnabled(v) {
      enabled = !!v;
      if (!ctx) return;
      if (!enabled) {
        stopSession(0.05); // the wish stays, so the same song comes back with the sound
        cutRiser();
      }
      volume.gain.cancelScheduledValues(ctx.currentTime);
      volume.gain.setTargetAtTime(enabled ? 1 : 0, ctx.currentTime, 0.01);
    },
    get enabled() { return enabled; },
    play(name, opts = {}) {
      if (!enabled || !Object.hasOwn(sounds, name) || !ensure()) return;
      if (!ready()) {
        if (late.length < 4) late.push({ name, opts, t: Date.now() });
        return;
      }
      const now = ctx.currentTime;
      if (now - (lastAt[name] ?? -9) < (MIN_GAP[name] || 0)) return;
      lastAt[name] = now;
      trim = TRIM[name] || 1;
      try { sounds[name](opts || {}); } catch { /* a failed sound must never stop the game */ }
      trim = 1;
    },

    /** Starts the song of a drill (0 to 4) and ends the title theme. */
    musicStart(drillIndex = 0) {
      const n = Math.max(0, Math.floor(Number(drillIndex) || 0)) % DRILL_SONGS.length;
      want = DRILL_SONGS[n];
      if (!enabled || !ensure()) return;
      cutRiser();
      stopSession(0.12);
      if (ready()) startSession();
    },
    /** Ends the drill music and a running last-seconds riser. The title theme has its own switch. */
    musicStop() {
      if (want !== TITLE_SONG) want = null;
      if (!ctx) return;
      cutRiser();
      if (session && session.song !== TITLE_SONG) stopSession(0.15);
    },
    /** 0 to 1: how many layers of the drill music play. Safe to call every frame. */
    setIntensity(x) {
      if (Number.isFinite(x)) intensity = clamp(x);
    },
    /** The quiet title theme. It waits for the first user gesture. Safe to call many times. */
    titleMusic(on) {
      if (!!on === (want === TITLE_SONG)) return;
      want = on ? TITLE_SONG : null;
      if (ctx) stopSession(0.5);
    },

    /** Largest sample in the last few milliseconds of output, 0 to about 1. */
    peak() {
      if (!analyser || !ready()) return 0;
      analyser.getFloatTimeDomainData(scope);
      let max = 0;
      for (let i = 0; i < scope.length; i++) max = Math.max(max, Math.abs(scope[i]));
      return max;
    },
    /** Call once per frame to keep the music scheduled. */
    update() {
      if (!want || !enabled || !ready()) return;
      try {
        if (!session) startSession();
        schedule();
      } catch { want = null; session = null; }
    },
  };
  return api;
}
