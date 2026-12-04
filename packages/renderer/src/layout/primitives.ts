import type { Box } from '../print/geometry.js';
import type { WritingArea } from '../theme/types.js';

export const HAIRLINE_MM = 0.12;
export const LIGHT_MM = 0.2;

export function lineWidthMm(weight: 'hairline' | 'light'): number {
  return weight === 'hairline' ? HAIRLINE_MM : LIGHT_MM;
}

/** A horizontal rule in the theme's writing-area style. `dot-grid` and `blank` draw no rules. */
export function strokeRule(
  ctx: CanvasRenderingContext2D,
  style: WritingArea,
  x1: number,
  x2: number,
  y: number,
  colour: string,
  width: number,
): void {
  if (x2 <= x1 || style === 'blank' || style === 'dot-grid') return;
  ctx.save();
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.lineCap = 'butt';
  if (style === 'dashed') ctx.setLineDash([1.6, 1.2]);
  if (style === 'dotted') {
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(width * 2.4, 0.35);
    ctx.setLineDash([0.001, 1.25]);
    // Start half a dot in so the first dot isn't clipped at the box edge.
    x1 += ctx.lineWidth / 2;
  }
  ctx.beginPath();
  ctx.moveTo(x1, y);
  ctx.lineTo(x2, y);
  ctx.stroke();
  ctx.restore();
}

export function fillCircle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  colour: string,
): void {
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
}

/** Rounded-rectangle path built from arcs (works in every canvas without roundRect). */
export function roundedRectPath(ctx: CanvasRenderingContext2D, b: Box, r: number): void {
  const k = Math.min(r, b.w / 2, b.h / 2);
  ctx.beginPath();
  ctx.moveTo(b.x + k, b.y);
  ctx.lineTo(b.x + b.w - k, b.y);
  ctx.arcTo(b.x + b.w, b.y, b.x + b.w, b.y + k, k);
  ctx.lineTo(b.x + b.w, b.y + b.h - k);
  ctx.arcTo(b.x + b.w, b.y + b.h, b.x + b.w - k, b.y + b.h, k);
  ctx.lineTo(b.x + k, b.y + b.h);
  ctx.arcTo(b.x, b.y + b.h, b.x, b.y + b.h - k, k);
  ctx.lineTo(b.x, b.y + k);
  ctx.arcTo(b.x, b.y, b.x + k, b.y, k);
  ctx.closePath();
}

export function strokeBox(
  ctx: CanvasRenderingContext2D,
  b: Box,
  colour: string,
  width: number,
  radius = 0,
): void {
  ctx.save();
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  // Inset by half the stroke so the line stays inside the box (G-01).
  const inset: Box = { x: b.x + width / 2, y: b.y + width / 2, w: b.w - width, h: b.h - width };
  if (radius > 0) roundedRectPath(ctx, inset, radius);
  else {
    ctx.beginPath();
    ctx.rect(inset.x, inset.y, inset.w, inset.h);
  }
  ctx.stroke();
  ctx.restore();
}

export function fillBox(ctx: CanvasRenderingContext2D, b: Box, colour: string, radius = 0): void {
  ctx.save();
  ctx.fillStyle = colour;
  if (radius > 0) roundedRectPath(ctx, b, radius);
  else {
    ctx.beginPath();
    ctx.rect(b.x, b.y, b.w, b.h);
  }
  ctx.fill();
  ctx.restore();
}

/** Shrinks a box by `d` on every side. */
export const inset = (b: Box, d: number): Box => ({
  x: b.x + d,
  y: b.y + d,
  w: b.w - 2 * d,
  h: b.h - 2 * d,
});

/** Dot grid: a dot at every row rule, `step` mm apart, from x1 to x2. */
export function dotRow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  x2: number,
  y: number,
  step: number,
  colour: string,
  r = 0.22,
): void {
  for (let x = x1 + r; x <= x2 - r + 1e-6; x += step) fillCircle(ctx, x, y, r, colour);
}
