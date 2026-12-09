// Small math helpers shared by game logic and rendering. No DOM access here.

export const TAU = Math.PI * 2;

export const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

export const lerp = (a, b, t) => a + (b - a) * t;

export const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

/** Signed smallest difference a - b between two angles, in (-PI, PI]. */
export function angDiff(a, b) {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d <= -Math.PI) d += TAU;
  return d;
}

/**
 * Logical play area. The shorter side is always 1 unit, so radii and speeds
 * mean the same thing on a phone and on a 1080p booth screen. Very wide or
 * very tall windows are capped so pointer travel stays comparable.
 */
export function makeArena(pxWidth, pxHeight, maxAspect = 1.6) {
  const w = Math.max(1, pxWidth);
  const h = Math.max(1, pxHeight);
  const aspect = clamp(w / h, 1 / maxAspect, maxAspect);
  return aspect >= 1 ? { w: aspect, h: 1 } : { w: 1, h: 1 / aspect };
}

/** Extra time, in seconds, between the last logic step and an input event. */
export const leadOf = (ev) => (ev && ev.lead > 0 ? Math.min(ev.lead, 0.05) : 0);
