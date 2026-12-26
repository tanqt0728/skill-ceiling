// Tiny DOM helpers shared by the game's screens.

import { font } from '../render/theme.js';

export const byId = (id) => document.getElementById(id);

const shown = new Map();
/** Writes text only when it changed: parts of the page are refreshed every frame. */
export function put(id, text) {
  if (shown.get(id) === text) return;
  shown.set(id, text);
  byId(id).textContent = text;
}

export const show = (id, on) => byId(id).classList.toggle('hidden', !on);

const ruler = document.createElement('canvas').getContext('2d');
/** Width of a heavy headline in em, so the style sheet can make it as large as the space allows. */
export function emWidth(text) {
  ruler.font = font(100, 900);
  return Math.max(0.5, ruler.measureText(text).width / 100);
}

/** Writes a headline and passes its width to the style sheet as --em. */
export function putFit(id, text) {
  put(id, text);
  byId(id).style.setProperty('--em', emWidth(text).toFixed(2));
}

/** Starts a CSS animation class again, also when it is already on. */
export function replay(id, name) {
  const el = byId(id);
  el.classList.remove(name);
  void el.offsetWidth;
  el.classList.add(name);
}
