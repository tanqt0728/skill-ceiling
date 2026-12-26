// The take-home card page. It reads the card from the link (see cardlink.js),
// paints it once on a canvas, and shows that very picture, so the image a
// player saves is the image they see. Nothing leaves the device.

import { HOUSE_TAG, challengeQuery, dayText, decodeCard, duelText } from './cardlink.js';
import { RANKS, SKILLS, archetypeFor, ceilingOf, formatMeters, rankFor } from './scoring.js';
import { qrMatrix } from './qr.js';
import { createSky, drawSky } from './render/sky.js';
import { COLOR, FONT_STACK, drawGlider, glow, withAlpha } from './render/theme.js';

const W = 1080;
const H = 1620;
const LEFT = 72;
const RIGHT = W - LEFT;
const SOFT = 'rgba(245, 247, 255, 0.86)';

const byId = (id) => document.getElementById(id);

// ---------- drawing helpers ----------

/** Sets the largest font size up to `px` at which the text fits, and returns it. */
function fit(ctx, text, px, weight, maxWidth) {
  const set = (size) => { ctx.font = `${weight} ${size}px ${FONT_STACK}`; };
  set(px);
  const width = ctx.measureText(text).width;
  const size = width > maxWidth ? Math.floor((px * maxWidth) / width) : px;
  set(size);
  return size;
}

function write(ctx, text, x, y, { px, weight = 900, color = COLOR.paper, align = 'left', max = RIGHT - LEFT }) {
  const size = fit(ctx, text, px, weight, max);
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = color;
  // A big letter has empty space on its left; take it out, so that all lines start on one edge.
  const nudge = align === 'left' ? ctx.measureText(text).actualBoundingBoxLeft : 0;
  ctx.fillText(text, x + nudge, y);
  return size;
}

function slab(ctx, x, y, w, h, r, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

// ---------- parts of the card ----------

const HERO = 918; // height of the picture; the scores stand on the dark part below it
const GROUND = HERO - 18; // where both climbs start
const LANE = { me: 806, rival: 962, alone: 880 }; // the middle of each climb

function paintSky(ctx, ceiling, seed) {
  // The piece of sky this player reached, in full daylight. No cloud stands behind the words.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, HERO);
  ctx.clip();
  drawSky(ctx, W, HERO, ceiling, 0, createSky(seed % 997), { clear: [{ x: 0, y: 0, w: 690, h: 790 }, { x: 0, y: 0, w: W, h: 130 }] });
  const shade = ctx.createLinearGradient(0, 0, 820, 0);
  shade.addColorStop(0, withAlpha(COLOR.ink, 0.42));
  shade.addColorStop(1, withAlpha(COLOR.ink, 0));
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, HERO);
  ctx.restore();
  ctx.fillStyle = '#0f1744';
  ctx.fillRect(0, HERO, W, H - HERO);
  ctx.fillStyle = COLOR.amber;
  ctx.fillRect(0, HERO - 4, W, 8);
}

function paintLogo(ctx, x, y, size) {
  // The mark from icons.js: an arrow breaking through a ceiling line.
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 64, size / 64);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const stroke = (d, color, width) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(new Path2D(d));
  };
  stroke('M6 24h14M44 24h14', COLOR.paper, 5);
  stroke('M32 56V12M17 27l15-15 15 15', COLOR.amber, 6);
  ctx.restore();
}

/**
 * The race as the main picture: both climbs from the ground to their heights,
 * through every ceiling this player broke.
 */
function paintClimb(ctx, card, ceiling) {
  const rival = card.rivalTag ? ceiling - card.margin : null;
  const top = 236;
  const best = Math.max(ceiling, rival || 0, 800);
  const yOf = (m) => GROUND - (m / best) * (GROUND - top);
  const mx = rival === null ? LANE.alone : LANE.me;
  for (const rank of RANKS.slice(1)) {
    const y = yOf(rank.min);
    if (y < 160) continue;
    const broken = ceiling >= rank.min;
    ctx.fillStyle = withAlpha(COLOR.paper, broken ? 0.75 : 0.95);
    if (!broken) {
      ctx.fillRect(700, y - 3, W - 700, 6);
      continue;
    }
    // Two halves pushed up and apart where the climber went through.
    ctx.fillRect(700, y - 3, mx - 46 - 700, 6);
    ctx.fillRect(mx + 46, y - 3, W - mx - 46, 6);
    ctx.strokeStyle = COLOR.amber;
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(mx - 50, y);
    ctx.lineTo(mx - 20, y - 20);
    ctx.moveTo(mx + 20, y - 20);
    ctx.lineTo(mx + 50, y);
    ctx.stroke();
  }
  const name = (text, x, y, fill, color) => {
    const lines = text.split(' '); // HOUSE BOT takes two
    const w = 104;
    slab(ctx, x - w / 2, y, w, 14 + lines.length * 38, 10, fill);
    lines.forEach((line, i) => write(ctx, line, x, y + 39 + i * 36, { px: 38, color, align: 'center', max: w - 12 }));
  };
  if (rival !== null) {
    const y = yOf(rival);
    ctx.strokeStyle = COLOR.paper;
    ctx.lineWidth = 16;
    ctx.setLineDash([34, 22]);
    ctx.beginPath();
    ctx.moveTo(LANE.rival, y + 60);
    ctx.lineTo(LANE.rival, GROUND + 14);
    ctx.stroke();
    ctx.setLineDash([]);
    drawGlider(ctx, LANE.rival, y + 52, 56, { light: '#ffffff', main: '#dfe7ff', dark: '#97a7de', hollow: card.rivalTag === HOUSE_TAG });
    name(card.rivalTag, LANE.rival, Math.min(y + 122, GROUND - 98), COLOR.ink, COLOR.paper);
  }
  const y = yOf(ceiling);
  const trail = ctx.createLinearGradient(0, GROUND, 0, y);
  trail.addColorStop(0, withAlpha(COLOR.amber, 0.45));
  trail.addColorStop(1, COLOR.amber);
  ctx.fillStyle = trail;
  if (GROUND + 14 > y + 70) ctx.fillRect(mx - 17, y + 70, 34, GROUND + 14 - y - 70);
  glow(ctx, mx, y + 60, 190, COLOR.amber, 0.7);
  drawGlider(ctx, mx, y + 66, 74); // the nose marks the height
  name(card.tag, mx, Math.min(y + 156, GROUND - 62), COLOR.amber, COLOR.ink);
}

/** Five rows, all laid out alike. The best skill is amber. */
function paintSkills(ctx, scores) {
  const best = Math.max(...scores);
  const top = 962;
  const step = 52;
  const from = LEFT + 262;
  const to = RIGHT - 96;
  SKILLS.forEach((skill, i) => {
    const y = top + i * step;
    const lead = scores[i] === best && best > 0;
    write(ctx, skill.label.toUpperCase(), LEFT, y + 33, { px: 38, weight: 800, max: 244 });
    slab(ctx, from, y + 8, to - from, 24, 12, 'rgba(245, 247, 255, 0.16)');
    slab(ctx, from, y + 8, Math.max(24, ((to - from) * scores[i]) / 100), 24, 12, lead ? COLOR.amber : '#a9b9ee');
    write(ctx, String(scores[i]), RIGHT, y + 37, { px: 50, color: lead ? COLOR.amber : COLOR.paper, align: 'right', max: 90 });
  });
}

/** Paints the code with its right edge at `right`; returns the width it took. */
function paintQR(ctx, text, right, top, height) {
  let m;
  try {
    m = qrMatrix(text);
  } catch {
    return 0; // the address is too long for a code; the card is complete without it
  }
  // Whole pixels per module keep the edges sharp; the white tile is the quiet zone.
  const unit = Math.floor(height / (m.length + 8));
  const size = unit * (m.length + 8);
  const x = right - size;
  const y = top + Math.round((height - size) / 2);
  slab(ctx, x, y, size, size, 16, '#ffffff');
  ctx.fillStyle = COLOR.ink;
  m.forEach((row, r) => row.forEach((dark, c) => { if (dark) ctx.fillRect(x + (c + 4) * unit, y + (r + 4) * unit, unit, unit); }));
  return size;
}

/**
 * Paints the whole card.
 * @param {HTMLCanvasElement} canvas
 * @param {import('./cardlink.js').Card} card
 * @param {string} raceUrl address behind the QR code
 */
function paintCard(canvas, card, raceUrl) {
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const ceiling = ceilingOf(card.skills);
  const rank = rankFor(ceiling);
  const type = archetypeFor(card.skills);

  paintSky(ctx, ceiling, card.seed);
  paintClimb(ctx, card, ceiling);

  // Who, and how high.
  paintLogo(ctx, LEFT - 6, 48, 72);
  write(ctx, 'SKILL CEILING', LEFT + 82, 100, { px: 44 });
  if (card.day) write(ctx, dayText(card.day), RIGHT, 98, { px: 36, weight: 700, align: 'right', max: 400 });
  write(ctx, card.tag, LEFT, 352, { px: 276, max: 600 });
  write(ctx, formatMeters(ceiling), LEFT, 508, { px: 150, color: COLOR.amber, max: 600 });
  write(ctx, rank.name.toUpperCase(), LEFT, 586, { px: 62, max: 600 });
  write(ctx, type.title.toUpperCase(), LEFT, 692, { px: 60, color: COLOR.mint, max: 600 });
  write(ctx, type.line, LEFT, 744, { px: 38, weight: 700, max: 600 });

  paintSkills(ctx, card.skills);

  // Who they raced, where, and the way back in.
  const top = 1242;
  const height = H - top - 30;
  const tile = paintQR(ctx, raceUrl, RIGHT + 24, top, height);
  const max = RIGHT + 24 - tile - LEFT - 40;
  const duel = duelText(card) || { head: 'RACE THIS CARD', by: 'five scores to beat', win: false };
  const [first, second] = duelText(card) ? [duel.head.slice(0, -card.rivalTag.length - 1), card.rivalTag] : [duel.head, ''];
  write(ctx, first, LEFT, top + 74, { px: 54, weight: 800, max });
  write(ctx, second || duel.by, LEFT, top + 160, { px: second ? 92 : 54, color: duel.win ? COLOR.amber : COLOR.paper, max });
  if (second) write(ctx, duel.by, LEFT, top + 226, { px: 54, weight: 800, color: duel.win ? COLOR.amber : COLOR.paper, max });
  write(ctx, 'Scan to race this card', LEFT, top + 290, { px: 40, weight: 700, max });
  if (card.booth) write(ctx, card.booth, LEFT, top + 336, { px: 36, weight: 600, color: SOFT, max });
}

// ---------- the page ----------

/** The same facts in words, for a screen reader. */
function describe(card) {
  const ceiling = ceilingOf(card.skills);
  const duel = duelText(card);
  return [
    `Scouting card of ${card.tag}: ceiling ${formatMeters(ceiling)}, rank ${rankFor(ceiling).name}, player type ${archetypeFor(card.skills).title}.`,
    `${SKILLS.map((s, i) => `${s.label} ${card.skills[i]}`).join(', ')}.`,
    duel ? `${card.tag} ${duel.head.toLowerCase().replace(card.rivalTag.toLowerCase(), card.rivalTag)} ${duel.by}.` : '',
    [card.booth, dayText(card.day)].filter(Boolean).join(', '),
  ].filter(Boolean).join(' ');
}

let blob = null;
let imageUrl = '';
let fileName = 'skill-ceiling-card.png';

const status = (text) => { byId('card-status').textContent = text; };

function show() {
  const card = decodeCard(location.hash);
  byId('card-page').classList.toggle('hidden', !card);
  byId('card-broken').classList.toggle('hidden', !!card);
  status('');
  if (!card) {
    document.title = 'Skill Ceiling: broken card link';
    return;
  }
  const ceiling = ceilingOf(card.skills);
  const race = new URL(`./${challengeQuery(card)}`, location.href).href;
  document.title = `${card.tag} climbed ${formatMeters(ceiling)}: Skill Ceiling`;
  byId('card-title').textContent = `${card.tag} climbed ${formatMeters(ceiling)}`;
  byId('card-sub').textContent = 'Keep the card, or race these five scores and climb higher.';
  byId('link-beat').href = race;
  fileName = `skill-ceiling-${card.tag}-${ceiling}m.png`;

  const canvas = document.createElement('canvas');
  paintCard(canvas, card, race);
  const image = byId('card-image');
  image.alt = describe(card);
  byId('btn-image').disabled = true;
  canvas.toBlob((made) => {
    if (!made) return status('This browser could not make the picture. A screenshot works too.');
    blob = made;
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = URL.createObjectURL(made);
    image.src = imageUrl;
    byId('btn-image').disabled = false;
  }, 'image/png');
}

const isAppleTouch = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

async function saveImage() {
  if (!blob) return;
  // On an iPhone only the share sheet can put a picture into Photos.
  if (isAppleTouch() && navigator.canShare) {
    const file = new File([blob], fileName, { type: 'image/png' });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (err) {
        if (err.name === 'AbortError') return; // the player closed the sheet
      }
    }
  }
  const a = document.createElement('a');
  a.href = imageUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  status('Saved. Not there? Press and hold the card, then save it.');
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(location.href);
    status('Link copied. Send it to someone who thinks they climb higher.');
  } catch {
    status('Copy the address of this page to share the card.');
  }
}

byId('btn-image').addEventListener('click', saveImage);
byId('btn-copy').addEventListener('click', copyLink);
window.addEventListener('hashchange', show);
show();
