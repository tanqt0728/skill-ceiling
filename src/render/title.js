// The title picture: the player's glider chases the one that holds the line.

import { drawGlider, drawText, COLOR, glow } from './theme.js';

/**
 * Two climbers above the score panel. Wide windows only: a phone has no room.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{x: number, top: number, bottom: number, size: number}} at pixels: the middle, the highest point, where the
 *   trails end, and the size of a glider
 * @param {string} name who holds the line
 * @param {boolean} house it is the HOUSE BOT, drawn as a machine
 * @param {number} time seconds
 * @param {boolean} calm nothing moves
 */
export function drawTitleRace(ctx, { x, top, bottom, size }, name, house, time, calm) {
  const t = calm ? 0 : time;
  const gap = size * 2.6;
  const rival = { x: x + gap / 2, y: top + size * 1.3 + Math.sin(t * 0.9) * size * 0.12 };
  const me = { x: x - gap / 2, y: top + size * 3.1 + Math.sin(t * 1.3 + 1) * size * 0.28 };
  if (bottom - me.y < size * 2) return;
  ctx.save();
  ctx.lineCap = 'butt';
  ctx.strokeStyle = 'rgba(245, 247, 255, 0.85)';
  ctx.lineWidth = size * 0.16;
  ctx.setLineDash([size * 0.42, size * 0.3]);
  ctx.lineDashOffset = -t * size * 0.9;
  ctx.beginPath();
  ctx.moveTo(rival.x, rival.y + size * 0.8);
  ctx.lineTo(rival.x, bottom);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = COLOR.amber;
  ctx.lineWidth = size * 0.26;
  ctx.beginPath();
  ctx.moveTo(me.x, me.y + size * 0.5);
  ctx.lineTo(me.x, bottom);
  ctx.stroke();
  glow(ctx, me.x, me.y, size * 2.2, COLOR.amber, 0.5);
  drawGlider(ctx, rival.x, rival.y, size, { light: '#ffffff', main: '#dfe7ff', dark: '#97a7de', hollow: house });
  drawGlider(ctx, me.x, me.y, size);
  const px = Math.max(14, size * 0.52);
  drawText(ctx, name, rival.x + size * 1.3, rival.y, px, { align: 'left', weight: 900, halo: 0.7 });
  drawText(ctx, 'YOU?', me.x - size * 1.3, me.y, px, { align: 'right', weight: 900, halo: 0.7, color: COLOR.amber });
  ctx.restore();
}
