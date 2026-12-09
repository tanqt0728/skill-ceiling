// Colours and fonts used by the canvas renderer. The CSS file mirrors these.

export const COLOR = Object.freeze({
  ink: '#0a0f2a',
  paper: '#f5f7ff',
  amber: '#ffb547',
  mint: '#4df0c8',
  coral: '#ff6b7a',
  dim: 'rgba(245, 247, 255, 0.38)',
  faint: 'rgba(245, 247, 255, 0.14)',
});

export const FONT_STACK = '"Segoe UI", system-ui, -apple-system, "Helvetica Neue", Roboto, Arial, sans-serif';

export const font = (px, weight = 800) => `${weight} ${Math.max(8, Math.round(px))}px ${FONT_STACK}`;

/** "#rrggbb" -> [r, g, b] */
export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function mixHex(a, b, t) {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const c = ca.map((v, i) => Math.round(v + (cb[i] - v) * t));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

export function withAlpha(hex, alpha) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
