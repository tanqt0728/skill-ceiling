// A scripted player. It plays the demo on the idle screen, the HOUSE BOT rival
// and the automated checks. It only uses the inputs a person has (move, down,
// up), and it is built to be about as slow and as imprecise as one: it needs
// time to see a target, moves in one smooth sweep that takes longer for small
// and far targets, lands a little off, lags behind the orb and sometimes falls
// for the fake. skill runs from 0 (clumsy) to 1 (sharp).

import { angDiff, clamp, dist, lerp } from './util.js';

// Nobody is equally good at everything: per drill the skill shifts by up to this much.
const FORM = 0.1;

export function createBot(rng, skill = 0.85) {
  const base = clamp(skill);
  const form = {};
  for (const id of ['react', 'flick', 'track', 'aware', 'timing']) form[id] = clamp(base + (rng() * 2 - 1) * FORM);

  const pointer = { x: 0, y: 0, set: false };
  const mem = { key: '', rt: 0, fooled: false, sweep: null, picks: null, pickAt: 0, err: 0, armed: false, fired: false, wx: 0, wy: 0 };

  const at = (type) => ({ type, x: pointer.x, y: pointer.y });
  /** Roughly normal noise, spread 1, never beyond 3.5. */
  const noise = () => (rng() + rng() + rng() + rng() - 2) * Math.sqrt(3);

  /** Plans one sweep to a point: a pause to look, then a move that takes longer for a small or far goal. */
  function aimAt(x, y, radius, k, pause, arena) {
    const off = radius * lerp(0.6, 0.34, k);
    const gx = clamp(x + noise() * off, 0, arena.w);
    const gy = clamp(y + noise() * off, 0, arena.h);
    const far = Math.log2(dist(pointer.x, pointer.y, x, y) / (2 * radius) + 1);
    mem.sweep = { x0: pointer.x, y0: pointer.y, x1: gx, y1: gy, t: 0, pause, time: 0.04 + lerp(0.2, 0.055, k) * far };
  }

  /** Moves the pointer along the planned sweep; true once it has arrived. */
  function followSweep(dt) {
    const w = mem.sweep;
    w.t += dt;
    const u = clamp((w.t - w.pause) / w.time);
    const eased = u * u * u * (10 - 15 * u + 6 * u * u);
    pointer.x = lerp(w.x0, w.x1, eased);
    pointer.y = lerp(w.y0, w.y1, eased);
    return u >= 1;
  }

  const acts = {
    react(s, _dt, k) {
      const key = `react:${s.trial}`;
      if (mem.key !== key) {
        mem.key = key;
        mem.rt = lerp(0.4, 0.175, k) + rng() * 0.045;
        mem.fooled = rng() < (1 - k) * 0.35;
      }
      if (s.phase === 'wait') return s.decoyOn && mem.fooled && s.phaseT - s.decoyAt >= mem.rt * 0.7 ? [at('down')] : [];
      return s.phase === 'go' && s.t - s.goAt >= mem.rt ? [at('down')] : [];
    },

    flick(s, dt, k) {
      const t = s.target;
      const target = `flick:${t.born}:`;
      const key = target + s.misses;
      if (mem.key !== key) {
        const again = mem.key.startsWith(target); // missed this one, so correct from here
        mem.key = key;
        aimAt(t.x, t.y, t.r, k, (again ? 0.6 : 1) * (lerp(0.26, 0.12, k) + rng() * 0.04), s.arena);
      }
      const there = followSweep(dt);
      return there ? [at('move'), at('down')] : [at('move')];
    },

    track(s, dt, k) {
      // Lags behind the orb, and the hand wanders a little around it.
      const calm = Math.exp(-dt / 0.22);
      const wander = lerp(0.085, 0.024, k) * Math.sqrt(1 - calm * calm);
      mem.wx = mem.wx * calm + noise() * wander;
      mem.wy = mem.wy * calm + noise() * wander;
      const follow = 1 - Math.exp(-lerp(5, 22, k) * dt);
      pointer.x = clamp(pointer.x + (s.orb.x + mem.wx - pointer.x) * follow, 0, s.arena.w);
      pointer.y = clamp(pointer.y + (s.orb.y + mem.wy - pointer.y) * follow, 0, s.arena.h);
      return [at('move')];
    },

    aware(s, dt, k) {
      const key = `aware:${s.round}`;
      if (mem.key !== key) {
        mem.key = key;
        const others = s.dots.filter((d) => !d.marked);
        // Now and then it loses a dot while they drift, and picks a wrong one.
        mem.picks = s.dots.filter((d) => d.marked).map((d) => (rng() < (1 - k) * 0.5 ? others[Math.floor(rng() * others.length)] : d));
        mem.pickAt = 0;
        mem.sweep = null;
      }
      if (s.phase !== 'pick') return [];
      while (mem.pickAt < mem.picks.length && mem.picks[mem.pickAt].picked) {
        mem.pickAt += 1;
        mem.sweep = null;
      }
      const goal = mem.picks[mem.pickAt];
      if (!goal) return [];
      if (!mem.sweep) aimAt(goal.x, goal.y, s.cfg.r, k, lerp(0.42, 0.14, k) + rng() * 0.08, s.arena);
      if (!followSweep(dt)) return [at('move')];
      mem.sweep = null; // pressed: on to the next dot, or once more at this one
      return [at('move'), at('down')];
    },

    timing(s, _dt, k) {
      const key = `timing:${s.phi}:${s.misses}`;
      if (mem.key !== key) {
        mem.key = key;
        // It presses a few hundredths of a second early or late.
        mem.err = noise() * lerp(0.08, 0.012, k) * s.omega;
        mem.fired = false;
        mem.armed = false;
      }
      // Angle still to travel before the marker reaches the aim point.
      const ahead = s.dir * angDiff(s.phi + mem.err, s.theta);
      if (ahead > 0.3) mem.armed = true;
      if (mem.armed && !mem.fired && ahead <= 0) {
        mem.fired = true;
        return [at('down')];
      }
      return [];
    },
  };

  return {
    pointer,
    /** Returns the inputs this bot makes during one logic step of a drill. */
    act(drill, dt) {
      if (!drill || drill.done) return [];
      if (!pointer.set) {
        pointer.x = drill.arena.w / 2;
        pointer.y = drill.arena.h / 2;
        pointer.set = true;
      }
      const fn = acts[drill.id];
      return fn ? fn(drill, dt, form[drill.id]) : [];
    },
    /** Forget per-drill memory when a new drill begins. */
    reset() {
      mem.key = '';
      mem.sweep = null;
      mem.picks = null;
      mem.fired = false;
      mem.wx = 0;
      mem.wy = 0;
    },
  };
}
