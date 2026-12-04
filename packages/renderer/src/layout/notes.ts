import type { PageContext } from '../context.js';
import type { Box } from '../print/geometry.js';
import { dotRow, lineWidthMm, strokeRule } from './primitives.js';

/** Writing rules across an area in the theme's writing-area style (G-04: spacing is never under 6 mm). */
export function drawWritingArea(pc: PageContext, area: Box): void {
  const { style, colours } = pc.theme;
  const spacing = Math.max(6, style.lineSpacingMm);
  const rows = Math.max(0, Math.floor(area.h / spacing + 1e-9));
  const step = area.h / Math.max(rows, 1);
  for (let k = 0; k < rows; k++) {
    const y = area.y + (k + 1) * step - (k === rows - 1 ? lineWidthMm(style.lineWeight) / 2 : 0);
    if (style.writingArea === 'dot-grid')
      dotRow(pc.ctx, area.x, area.x + area.w, y - 0.2, step, colours.line);
    else
      strokeRule(
        pc.ctx,
        style.writingArea,
        area.x,
        area.x + area.w,
        y,
        colours.line,
        lineWidthMm(style.lineWeight),
      );
  }
}

/** A notes page: a heading, then the theme's writing area across the page. */
export function drawNotes(pc: PageContext): void {
  const S = pc.safe;
  const { ink } = pc.theme.colours;
  pc.text(pc.theme.fonts.heading, 'Notes', S.x, S.y + 7, 6.4, ink);
  drawWritingArea(pc, { x: S.x, y: S.y + 12, w: S.w, h: S.h - 12 });
}
