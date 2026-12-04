import type { Box } from './print/geometry.js';
import type { Ornament } from './theme/types.js';
import { fillCircle } from './layout/primitives.js';

/**
 * Small original vector ornaments (G-22), drawn in one colour inside a box. They're decoration
 * only and always sit inside the safe box that the caller passes in.
 */
export function drawOrnament(
  ctx: CanvasRenderingContext2D,
  kind: Ornament,
  box: Box,
  colour: string,
): void {
  if (kind === 'none') return;
  ctx.save();
  ctx.fillStyle = colour;
  ctx.strokeStyle = colour;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;

  if (kind === 'dots') {
    const r = Math.min(box.h / 5, box.w / 12);
    for (const [dx, scale] of [
      [-3.2, 0.8],
      [0, 1.15],
      [3.2, 0.8],
    ] as const)
      fillCircle(ctx, cx + dx * r * 1.6, cy, r * scale, colour);
  } else if (kind === 'stars') {
    const r = Math.min(box.h / 2, box.w / 8);
    for (const dx of [-2.4, 0, 2.4]) star(ctx, cx + dx * r, cy, dx === 0 ? r : r * 0.7);
  } else if (kind === 'geometric') {
    const r = Math.min(box.h / 2, box.w / 8);
    for (const dx of [-2.2, 0, 2.2]) {
      const s = dx === 0 ? r : r * 0.65;
      ctx.beginPath();
      ctx.moveTo(cx + dx * r, cy - s);
      ctx.lineTo(cx + dx * r + s, cy);
      ctx.lineTo(cx + dx * r, cy + s);
      ctx.lineTo(cx + dx * r - s, cy);
      ctx.closePath();
      if (dx === 0) ctx.fill();
      else ctx.stroke();
    }
    ctx.lineWidth = 0.25;
  } else if (kind === 'waves') {
    ctx.lineWidth = 0.4;
    const w = Math.min(box.w, 36);
    for (let row = 0; row < 2; row++) {
      ctx.beginPath();
      const y0 = cy + (row - 0.5) * (box.h / 2.6);
      for (let i = 0; i <= 48; i++) {
        const x = cx - w / 2 + (w * i) / 48;
        const y = y0 + Math.sin((i / 48) * Math.PI * 6) * (box.h / 8);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  } else if (kind === 'leaves') {
    // A small sprig: a stem with alternating leaves, mirrored left and right, a leaf at each tip
    // and a small bud in the middle.
    const half = Math.min(box.w / 2, 12);
    const len = Math.min(3.6, box.h * 1.15);
    ctx.lineWidth = 0.28;
    ctx.beginPath();
    ctx.moveTo(cx - half, cy);
    ctx.lineTo(cx + half, cy);
    ctx.stroke();
    for (const dir of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        const x = cx + dir * ((i + 0.7) / 4.4) * half;
        const side = i % 2 === 0 ? -1 : 1; // above, then below, along the stem
        leaf(ctx, x, cy, dir === 1 ? side * 0.7 : Math.PI - side * 0.7, len);
      }
      leaf(ctx, cx + dir * half, cy, dir === 1 ? 0 : Math.PI, len * 1.15);
    }
    fillCircle(ctx, cx, cy, 0.7, colour);
  }
  ctx.restore();
}

/** One pointed leaf from (x, y), growing in the direction of `angle` (radians). */
function leaf(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  len: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(len * 0.5, -len * 0.34, len, 0);
  ctx.quadraticCurveTo(len * 0.5, len * 0.34, 0, 0);
  ctx.fill();
  ctx.restore();
}

function star(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.45;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const x = cx + Math.cos(a) * rad;
    const y = cy + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

/**
 * The theme's ornament, or a short accent rule for themes that have none, so a cover or back
 * cover is never left without a finishing touch.
 */
export function drawOrnamentOrRule(
  ctx: CanvasRenderingContext2D,
  kind: Ornament,
  box: Box,
  colour: string,
): void {
  if (kind !== 'none') return drawOrnament(ctx, kind, box, colour);
  const len = Math.min(24, box.w);
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  ctx.save();
  ctx.strokeStyle = colour;
  ctx.lineWidth = 0.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - len / 2, cy);
  ctx.lineTo(cx + len / 2, cy);
  ctx.stroke();
  ctx.restore();
}
