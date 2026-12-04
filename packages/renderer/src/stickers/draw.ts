import type { Box } from '../print/geometry.js';
import { getSticker } from './catalogue.js';
import type { BuiltinSticker, StickerTint } from './types.js';

export interface StickerHost {
  ctx: CanvasRenderingContext2D;
  /** Makes a Path2D from SVG path data with the host's own canvas (the same call the font engine uses). */
  createPath(svg: string): Path2D;
}

/**
 * Draws a built-in sticker into a box (mm), crisp at any size: each shape is a vector path on the sticker's 100 x
 * 100 grid, scaled to fit. `tint` is a colour for the whole sticker (details show as white cut-outs), or null for
 * the sticker's own colours. The same drawing runs in the browser and on the server (DD-08).
 */
export function drawStickerShapes(
  host: StickerHost,
  sticker: BuiltinSticker,
  box: Box,
  tint: string | null,
): void {
  const { ctx } = host;
  ctx.save();
  const k = Math.min(box.w, box.h) / 100;
  ctx.translate(box.x + (box.w - 100 * k) / 2, box.y + (box.h - 100 * k) / 2);
  ctx.scale(k, k);
  if (sticker.rotate) {
    ctx.translate(50, 50);
    ctx.rotate((sticker.rotate * Math.PI) / 180);
    ctx.translate(-50, -50);
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const layer of sticker.layers) {
    const path = host.createPath(layer.d);
    if (layer.own !== undefined) {
      ctx.fillStyle = tint ? (layer.tone === 'main' ? tint : '#ffffff') : layer.own;
      ctx.fill(path);
      // An outline only shows in the sticker's own colours; a tinted sticker is a single flat colour.
      if (!tint && layer.edge) {
        ctx.strokeStyle = layer.edge;
        ctx.lineWidth = layer.w ?? 2;
        ctx.stroke(path);
      }
    } else if (layer.edge) {
      ctx.strokeStyle = tint ? (layer.tone === 'main' ? tint : '#ffffff') : layer.edge;
      ctx.lineWidth = layer.w ?? 3;
      ctx.stroke(path);
    }
  }
  ctx.restore();
}

/** The colour a tint choice means in a theme (null keeps the sticker's own colours). */
export const tintColour = (
  tint: StickerTint | undefined,
  colours: { accent: string; ink: string },
): string | null => (tint === 'own' ? null : tint === 'ink' ? colours.ink : colours.accent);

export { getSticker };
