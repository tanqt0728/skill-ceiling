// All sound is synthesised with the Web Audio API. There are no audio files.
// Browsers only allow sound after a user gesture, so nothing plays before
// unlock() has been called from a click, touch or key press.

const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24]; // major pentatonic, semitones
const ROOTS = [220, 261.63, 293.66, 329.63, 392]; // one root note per drill
const BASS = [0, -1, 0, -1, 7, -1, 0, 3, 0, -1, 0, -1, 7, -1, 10, 7]; // -1 is a rest
const ARP = [12, 15, 19, 24, 19, 15, 12, 7];

export function createAudio() {
  let ctx = null;
  let master = null;
  let noiseBuf = null;
  let analyser = null;
  let scope = null;
  let enabled = true;
  const music = { on: false, next: 0, step: 0, root: 220, tempo: 112 };

  function ensure() {
    if (!ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      const comp = ctx.createDynamicsCompressor();
      master = ctx.createGain();
      master.gain.value = 0.55;
      master.connect(comp);
      comp.connect(ctx.destination);
      analyser = ctx.createAnalyser(); // lets the automated check confirm that sound is produced
      analyser.fftSize = 2048;
      scope = new Float32Array(analyser.fftSize);
      master.connect(analyser);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  function tone({ freq, to = 0, type = 'sine', dur = 0.12, gain = 0.2, at = 0, attack = 0.004 }) {
    const t0 = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function noise({ dur = 0.1, gain = 0.1, at = 0, freq = 4000, to = 0, q = 1, type = 'bandpass' }) {
    const t0 = ctx.currentTime + at;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t0);
    if (to) f.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(master);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  const semi = (root, n) => root * 2 ** (n / 12);

  const sounds = {
    ui() { tone({ freq: 660, dur: 0.05, gain: 0.08, type: 'triangle' }); },
    start() {
      [0, 4, 7, 12].forEach((n, i) => tone({ freq: semi(330, n), dur: 0.16, gain: 0.14, at: i * 0.07, type: 'triangle' }));
    },
    whoosh() { noise({ dur: 0.45, gain: 0.09, freq: 300, to: 3200, q: 0.8 }); },
    go() {
      tone({ freq: 880, dur: 0.09, gain: 0.2, type: 'square' });
      tone({ freq: 1320, dur: 0.14, gain: 0.14, at: 0.05, type: 'triangle' });
    },
    decoy() { tone({ freq: 196, dur: 0.14, gain: 0.12, type: 'sawtooth' }); },
    hit({ streak = 1, perfect = false }) {
      const n = SCALE[Math.min(SCALE.length - 1, Math.max(0, streak - 1))];
      tone({ freq: semi(523.25, n), dur: 0.13, gain: 0.2, type: 'triangle' });
      tone({ freq: semi(1046.5, n), dur: 0.07, gain: 0.07, type: 'sine' });
      if (perfect) tone({ freq: semi(1568, n), dur: 0.18, gain: 0.06, at: 0.04 });
    },
    miss() {
      tone({ freq: 150, to: 70, dur: 0.2, gain: 0.2, type: 'sawtooth' });
      noise({ dur: 0.1, gain: 0.07, freq: 500, q: 0.7 });
    },
    expire() { tone({ freq: 330, to: 220, dur: 0.1, gain: 0.07, type: 'sine' }); },
    lock() { tone({ freq: 740, dur: 0.06, gain: 0.07, type: 'sine' }); },
    tick() { tone({ freq: 1000, dur: 0.03, gain: 0.07, type: 'square' }); },
    score({ score = 50 }) {
      const steps = 2 + Math.round((score / 100) * 6);
      for (let i = 0; i < steps; i++) tone({ freq: semi(392, SCALE[i]), dur: 0.1, gain: 0.13, at: i * 0.055, type: 'triangle' });
    },
    fanfare({ tier = 3 }) {
      const chord = [0, 4, 7, 12, 16, 19, 24].slice(0, 3 + Math.min(4, tier));
      chord.forEach((n, i) => tone({ freq: semi(261.63, n), dur: 0.5, gain: 0.14, at: i * 0.09, type: 'triangle' }));
      tone({ freq: semi(261.63, chord[chord.length - 1] + 12), dur: 0.9, gain: 0.1, at: chord.length * 0.09, type: 'sine' });
      noise({ dur: 0.7, gain: 0.05, freq: 6000, q: 0.5, at: chord.length * 0.09, type: 'highpass' });
    },
  };

  function scheduleMusic() {
    if (!music.on || !ctx) return;
    const stepLen = 60 / music.tempo / 2; // eighth notes
    if (music.next < ctx.currentTime) music.next = ctx.currentTime + 0.05;
    while (music.next < ctx.currentTime + 0.14) {
      const at = music.next - ctx.currentTime;
      const i = music.step % 16;
      const bass = BASS[i];
      if (bass >= 0) tone({ freq: semi(music.root / 2, bass), dur: stepLen * 0.9, gain: 0.11, at, type: 'triangle', attack: 0.01 });
      if (i % 4 === 0) tone({ freq: 120, to: 45, dur: 0.14, gain: 0.2, at, type: 'sine' });
      if (i % 2 === 1) noise({ dur: 0.04, gain: 0.03, freq: 8000, q: 0.6, at, type: 'highpass' });
      tone({ freq: semi(music.root, ARP[music.step % ARP.length]), dur: stepLen * 0.7, gain: 0.035, at, type: 'sine', attack: 0.01 });
      music.step += 1;
      music.next += stepLen;
    }
  }

  return {
    /** Call from a user gesture. Safe to call many times. */
    unlock() { if (enabled) ensure(); },
    setEnabled(v) {
      enabled = !!v;
      if (!enabled) music.on = false;
      if (master) master.gain.value = enabled ? 0.55 : 0;
    },
    get enabled() { return enabled; },
    play(name, opts = {}) {
      if (!enabled || !sounds[name]) return;
      if (!ensure() || ctx.state !== 'running') return;
      try { sounds[name](opts); } catch { /* a failed sound must never stop the game */ }
    },
    musicStart(drillIndex = 0) {
      if (!enabled || !ensure()) return;
      music.on = true;
      music.root = ROOTS[drillIndex % ROOTS.length];
      music.tempo = 108 + drillIndex * 6;
      music.step = 0;
      music.next = ctx.currentTime + 0.05;
    },
    musicStop() { music.on = false; },
    /** Largest sample in the last few milliseconds of output, 0 to about 1. */
    peak() {
      if (!analyser || !ctx || ctx.state !== 'running') return 0;
      analyser.getFloatTimeDomainData(scope);
      let max = 0;
      for (let i = 0; i < scope.length; i++) max = Math.max(max, Math.abs(scope[i]));
      return max;
    },
    /** Call once per frame to keep the music scheduled. */
    update() {
      if (!music.on || !ctx || ctx.state !== 'running') return;
      try { scheduleMusic(); } catch { music.on = false; }
    },
  };
}
