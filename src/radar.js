// Five-axis skill chart as an SVG string. Pure: the same scores always give
// the same markup, so it can be tested without a browser.

import { SKILLS, cleanScores } from './scoring.js';

const SIZE = 240;
const C = SIZE / 2;
const R = 82;

/** Point on axis `i` (0 at the top, clockwise) at `share` of the radius. */
export function radarPoint(i, share, count = SKILLS.length) {
  const a = -Math.PI / 2 + (i / count) * Math.PI * 2;
  return [C + Math.cos(a) * R * share, C + Math.sin(a) * R * share];
}

const fmt = (n) => (Math.round(n * 10) / 10).toString();

const ring = (share) => SKILLS.map((_, i) => radarPoint(i, share).map(fmt).join(',')).join(' ');

export function radarPolygon(scores) {
  // A tiny floor keeps a zero score visible as a point, not a missing shape.
  return cleanScores(scores).map((s, i) => radarPoint(i, Math.max(0.04, s / 100)).map(fmt).join(',')).join(' ');
}

export function radarSVG(scores, opt = {}) {
  const s = cleanScores(scores);
  const labels = opt.labels !== false;
  const grid = [0.25, 0.5, 0.75, 1]
    .map((k) => `<polygon points="${ring(k)}" fill="none" stroke="rgba(245,247,255,${k === 1 ? 0.45 : 0.16})" stroke-width="1"/>`)
    .join('');
  const spokes = SKILLS.map((_, i) => {
    const [x, y] = radarPoint(i, 1);
    return `<line x1="${C}" y1="${C}" x2="${fmt(x)}" y2="${fmt(y)}" stroke="rgba(245,247,255,0.16)" stroke-width="1"/>`;
  }).join('');
  const dots = s.map((v, i) => {
    const [x, y] = radarPoint(i, Math.max(0.04, v / 100));
    return `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="3.5" fill="#4df0c8"/>`;
  }).join('');
  const text = labels
    ? SKILLS.map((skill, i) => {
        const [x, y] = radarPoint(i, 1.24);
        return `<text x="${fmt(x)}" y="${fmt(y)}" text-anchor="middle" dominant-baseline="middle" font-size="11" font-weight="700" letter-spacing="1" fill="rgba(245,247,255,0.72)">${skill.label.toUpperCase()}</text>`;
      }).join('')
    : '';
  return (
    `<svg viewBox="0 0 ${SIZE} ${SIZE}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Skill chart: ${SKILLS.map((k, i) => `${k.label} ${s[i]}`).join(', ')}">` +
    grid + spokes +
    `<polygon points="${radarPolygon(s)}" fill="rgba(77,240,200,0.3)" stroke="#4df0c8" stroke-width="2.5" stroke-linejoin="round"/>` +
    dots + text +
    '</svg>'
  );
}
