// A scripted player. It drives the demo on the idle screen and the automated
// checks. It only uses the same inputs a person has: move, down, up.
// skill runs from 0 (clumsy) to 1 (sharp).

import { angDiff, clamp, dist, lerp } from './util.js';

function moveToward(p, tx, ty, maxStep) {
  const d = dist(p.x, p.y, tx, ty);
  if (d <= maxStep || d === 0) {
    p.x = tx;
    p.y = ty;
    return 0;
  }
  p.x += ((tx - p.x) / d) * maxStep;
  p.y += ((ty - p.y) / d) * maxStep;
  return d - maxStep;
}

export function createBot(rng, skill = 0.85) {
  const k = clamp(skill);
  const pointer = { x: 0, y: 0, set: false };
  const mem = { key: null, rt: 0, settle: 0, plan: null, planIndex: 0, err: 0, fired: false, armed: false };
  const speed = lerp(1.2, 4.5, k); // pointer travel, arena units per second

  const at = (type) => ({ type, x: pointer.x, y: pointer.y });

  const acts = {
    react(s) {
      if (s.phase !== 'go') {
        mem.key = null;
        return [];
      }
      if (mem.key !== s.trial) {
        mem.key = s.trial;
        mem.rt = lerp(0.42, 0.19, k) + rng() * 0.05;
      }
      return s.t - s.goAt >= mem.rt ? [at('down')] : [];
    },

    flick(s, dt) {
      const out = [];
      const t = s.target;
      if (mem.key !== t.born) {
        mem.key = t.born;
        mem.settle = lerp(0.2, 0.03, k) + rng() * 0.04;
      }
      const left = moveToward(pointer, t.x, t.y, speed * dt);
      out.push(at('move'));
      if (left <= t.r * 0.5) {
        mem.settle -= dt;
        if (mem.settle <= 0) out.push(at('down'));
      }
      return out;
    },

    track(s, dt) {
      const follow = 1 - Math.exp(-lerp(3.5, 30, k) * dt);
      pointer.x += (s.orb.x - pointer.x) * follow;
      pointer.y += (s.orb.y - pointer.y) * follow;
      return [at('move')];
    },

    aware(s, dt) {
      const key = `${s.round}`;
      if (mem.key !== key && s.phase === 'mark') {
        mem.key = key;
        const marked = s.dots.filter((d) => d.marked);
        const others = s.dots.filter((d) => !d.marked);
        // A weaker bot loses track of a dot now and then.
        mem.plan = marked.map((d) => (rng() < (1 - k) * 0.6 ? others[Math.floor(rng() * others.length)] : d));
        mem.planIndex = 0;
        mem.settle = 0.15;
      }
      if (s.phase !== 'pick' || !mem.plan) return [];
      while (mem.planIndex < mem.plan.length && mem.plan[mem.planIndex].picked) mem.planIndex += 1;
      const goal = mem.plan[mem.planIndex];
      if (!goal) return [];
      const out = [];
      const left = moveToward(pointer, goal.x, goal.y, speed * dt);
      out.push(at('move'));
      if (left <= s.cfg.r * 0.4) {
        mem.settle -= dt;
        if (mem.settle <= 0) {
          out.push(at('down'));
          mem.planIndex += 1;
          mem.settle = 0.12;
        }
      }
      return out;
    },

    timing(s) {
      const key = `${s.phi}:${s.misses}`;
      if (mem.key !== key) {
        mem.key = key;
        // Aim point inside (or, for a weak bot, sometimes outside) the window.
        mem.err = (rng() * 2 - 1) * s.hw * lerp(1.5, 0.15, k);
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
      return fn ? fn(drill, dt) : [];
    },
    /** Forget per-drill memory when a new drill begins. */
    reset() {
      mem.key = null;
      mem.plan = null;
      mem.fired = false;
    },
  };
}
