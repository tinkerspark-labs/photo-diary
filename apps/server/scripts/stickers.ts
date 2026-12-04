/**
 * A contact sheet of every built-in sticker, in its own colours and tinted, for looking at while drawing new ones.
 *
 *   npm run stickers -- --out ./.devdata/stickers.png
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { Path2D, createCanvas } from '@napi-rs/canvas';
import { BUILTIN_STICKERS, drawStickerShapes } from '@photo-diary/renderer';

const { values } = parseArgs({ options: { out: { type: 'string' } } });
const out = values.out ?? './.devdata/stickers.png';
const COLS = 8;
const CELL = 150;
const rows = Math.ceil(BUILTIN_STICKERS.length / COLS);
const canvas = createCanvas(COLS * CELL, rows * CELL * 2);
const ctx = canvas.getContext('2d');
ctx.fillStyle = '#ffffff';
ctx.fillRect(0, 0, canvas.width, canvas.height);
const host = {
  ctx: ctx as unknown as CanvasRenderingContext2D,
  createPath: (svg: string) => new Path2D(svg) as unknown as globalThis.Path2D,
};
BUILTIN_STICKERS.forEach((s, i) => {
  const x = (i % COLS) * CELL;
  const y = Math.floor(i / COLS) * CELL;
  drawStickerShapes(host, s, { x: x + 15, y: y + 10, w: 120, h: 120 }, null);
  drawStickerShapes(host, s, { x: x + 15, y: y + rows * CELL + 10, w: 120, h: 120 }, '#8f6a1c');
  ctx.fillStyle = '#333';
  ctx.font = '12px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(s.name, x + CELL / 2, y + 144);
});
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, canvas.toBuffer('image/png'));
console.log(`${BUILTIN_STICKERS.length} stickers written to ${out}`);
