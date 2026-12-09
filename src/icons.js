// Original vector icons, written by hand as SVG strings. No image files.

const P = '#f5f7ff'; // paper
const A = '#ffb547'; // amber
const M = '#4df0c8'; // mint

const svg = (body) => `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

/** The mark: an arrow breaking through a ceiling line. */
export const LOGO = svg(
  `<path d="M6 24h14M44 24h14" stroke="${P}" stroke-width="5"/>` +
  `<path d="M32 56V12" stroke="${A}" stroke-width="6"/>` +
  `<path d="M17 27l15-15 15 15" stroke="${A}" stroke-width="6"/>` +
  `<path d="M22 44h-8M50 44h-8M24 54h-6M46 54h-6" stroke="${P}" stroke-width="3" opacity="0.45"/>`,
);

export const DRILL_ICONS = Object.freeze({
  // SNAP: a filled signal with a burst
  react: svg(
    `<circle cx="32" cy="32" r="13" fill="${M}"/>` +
    `<path d="M32 6v7M32 51v7M6 32h7M51 32h7M13.6 13.6l5 5M45.4 45.4l5 5M50.4 13.6l-5 5M18.6 45.4l-5 5" stroke="${P}" stroke-width="4"/>`,
  ),
  // FLICK: a crosshair
  flick: svg(
    `<circle cx="32" cy="32" r="18" stroke="${P}" stroke-width="4"/>` +
    `<circle cx="32" cy="32" r="6" fill="${A}"/>` +
    `<path d="M32 4v12M32 48v12M4 32h12M48 32h12" stroke="${P}" stroke-width="4"/>`,
  ),
  // TRACK: a path with an orb on it
  track: svg(
    `<path d="M6 42c8-22 16-22 24-6s16 14 28-14" stroke="${P}" stroke-width="4" stroke-dasharray="1 9"/>` +
    `<circle cx="42" cy="38" r="10" fill="${M}"/>` +
    `<circle cx="42" cy="38" r="15" stroke="${M}" stroke-width="3" opacity="0.5"/>`,
  ),
  // RADAR: several dots, some lit
  aware: svg(
    `<circle cx="14" cy="18" r="7" fill="${P}" opacity="0.75"/>` +
    `<circle cx="46" cy="14" r="7" fill="${A}"/>` +
    `<circle cx="30" cy="36" r="7" fill="${P}" opacity="0.75"/>` +
    `<circle cx="52" cy="44" r="7" fill="${P}" opacity="0.75"/>` +
    `<circle cx="14" cy="50" r="7" fill="${A}"/>` +
    `<circle cx="46" cy="14" r="11" stroke="${A}" stroke-width="2.5"/>` +
    `<circle cx="14" cy="50" r="11" stroke="${A}" stroke-width="2.5"/>`,
  ),
  // SYNC: a ring with a window and a marker
  timing: svg(
    `<circle cx="32" cy="32" r="22" stroke="${P}" stroke-width="4" opacity="0.4"/>` +
    `<path d="M32 10a22 22 0 0 1 19 11" stroke="${A}" stroke-width="9" stroke-linecap="butt"/>` +
    `<circle cx="13" cy="43" r="6" fill="${P}"/>`,
  ),
});
