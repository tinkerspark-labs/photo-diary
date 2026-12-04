import type { PageContext } from '../context.js';
import { drawText } from '../fonts/draw.js';

/**
 * Print guides (DD-32). Preview only: they show what will and won't print, and are never drawn
 * into an export (G-02), which renderPage enforces by calling this only in preview mode.
 *   - the print limit: a dashed line where the printer starts printing (`printerEdge` in from every
 *     edge), with the blank edge outside it dimmed and labelled;
 *   - the binding strip, shaded, with coil hole marks and its label;
 *   - the safe line for text, dashed.
 */
const LIMIT = '#1f6feb';
const SAFE = '#e8590c';
const DIM = 'rgba(40, 40, 60, 0.16)';
const BINDING_TINT = 'rgba(31, 111, 235, 0.10)';
/** Hole spacing for the coil mark, in mm. A guide only: the real punching is up to Officeworks. */
const HOLE_PITCH_MM = 6.35;

export const GUIDE_TEXT = {
  printEdge: 'The printer leaves this edge blank',
  binding: 'Coil binding',
  /** A wall calendar's spine (DD-33): the staples go along this edge. */
  staples: 'Staples go here',
} as const;

export function drawGuides(pc: PageContext): void {
  const { ctx, boxes, opts } = pc;
  const { trim, printable, binding, bindingSide, safe } = boxes;
  const pe = opts.profile.printerEdge;
  const label = pc.theme.fonts.label;

  // The blank edge, dimmed.
  ctx.save();
  ctx.fillStyle = DIM;
  // On a wall calendar page the edge beside the spine is a fold, not the sheet's edge, so it is not dimmed.
  const top = bindingSide === 'top' ? 0 : pe;
  const bottom = bindingSide === 'bottom' ? 0 : pe;
  for (const r of [
    ...(top ? [{ x: trim.x, y: trim.y, w: trim.w, h: pe }] : []),
    ...(bottom ? [{ x: trim.x, y: trim.y + trim.h - pe, w: trim.w, h: pe }] : []),
    { x: trim.x, y: trim.y + top, w: pe, h: trim.h - top - bottom },
    { x: trim.x + trim.w - pe, y: trim.y + top, w: pe, h: trim.h - top - bottom },
  ]) {
    ctx.fillRect(r.x, r.y, r.w, r.h);
  }

  // The binding strip, shaded, with hole marks.
  ctx.fillStyle = BINDING_TINT;
  ctx.fillRect(binding.x, binding.y, binding.w, binding.h);
  ctx.strokeStyle = LIMIT;
  ctx.lineWidth = 0.25;
  const horizontal = bindingSide === 'top' || bindingSide === 'bottom';
  if (horizontal) {
    // A wall calendar: two short staple marks along the spine edge, a third of the way in from each end.
    const sy = bindingSide === 'top' ? binding.y + 2.5 : binding.y + binding.h - 2.5;
    ctx.lineWidth = 0.5;
    for (const fx of [1 / 3, 2 / 3]) {
      ctx.beginPath();
      ctx.moveTo(binding.x + binding.w * fx - 6, sy);
      ctx.lineTo(binding.x + binding.w * fx + 6, sy);
      ctx.stroke();
    }
    ctx.lineWidth = 0.25;
  } else {
    const holeX = bindingSide === 'left' ? binding.x + 5 : binding.x + binding.w - 5;
    for (let y = binding.y + HOLE_PITCH_MM / 2; y < binding.y + binding.h; y += HOLE_PITCH_MM) {
      ctx.beginPath();
      ctx.arc(holeX, y, 1.2, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // The dashed lines: where printing starts, and where text must stay.
  ctx.setLineDash([1.6, 1.2]);
  ctx.strokeStyle = LIMIT;
  ctx.lineWidth = 0.25;
  ctx.strokeRect(printable.x, printable.y, printable.w, printable.h);
  ctx.strokeStyle = SAFE;
  ctx.lineWidth = 0.2;
  ctx.strokeRect(safe.x, safe.y, safe.w, safe.h);
  ctx.restore();

  // Labels. Unlike page text, these may sit outside the safe box, so they aren't clamped to it. On a wall calendar
  // page the staple edge has its own label, so this one goes on the opposite edge.
  const printEdgeY = bindingSide === 'top' ? trim.y + trim.h - 1.3 : trim.y + pe - 1.3;
  drawText(pc.host, label, GUIDE_TEXT.printEdge, trim.x + trim.w / 2, printEdgeY, 2.4, LIMIT, {
    align: 'center',
  });
  if (horizontal) {
    const ly = bindingSide === 'top' ? binding.y + binding.h - 2 : binding.y + 4.2;
    drawText(pc.host, label, GUIDE_TEXT.staples, binding.x + binding.w / 2, ly, 2.6, LIMIT, {
      align: 'center',
    });
    return;
  }
  const cx = bindingSide === 'left' ? binding.x + binding.w - 4 : binding.x + 4;
  ctx.save();
  ctx.translate(cx, trim.y + trim.h / 2);
  ctx.rotate(bindingSide === 'left' ? -Math.PI / 2 : Math.PI / 2);
  drawText(pc.host, label, GUIDE_TEXT.binding, 0, 0, 2.6, LIMIT, { align: 'center' });
  ctx.restore();
}
