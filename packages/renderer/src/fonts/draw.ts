import type { FontRef } from '../theme/types.js';
import { FontLibrary, MissingFontError, inkExtent, measure, type FontFace } from './engine.js';

/**
 * Text is drawn as glyph outlines filled with a cached Path2D, not with fillText, so the browser
 * and the server draw identical shapes at identical positions (DD-08, Phase 0 parity finding).
 * Drawing doesn't depend on any font being registered with the canvas.
 */
export interface TextHost {
  ctx: CanvasRenderingContext2D;
  fonts: FontLibrary;
  /** Makes a Path2D from SVG path data, in the host's own canvas implementation. */
  createPath(svg: string): Path2D;
  /** Export mode: a missing font throws instead of silently drawing nothing. */
  strict: boolean;
}

export type Align = 'left' | 'center' | 'right';

export interface DrawTextOptions {
  align?: Align;
  /** Extra space after each glyph in mm (small-caps headings). */
  tracking?: number;
  /**
   * Shift the run so its ink stays within [minX, maxX] and, when given, [minY, maxY] (G-01). A
   * descender on the last line of a box moves the line up a fraction of a millimetre.
   */
  clamp?: { minX: number; maxX: number; minY?: number; maxY?: number };
}

export function faceFor(host: TextHost, ref: FontRef): FontFace | undefined {
  const face = host.fonts.resolve(ref);
  if (!face) {
    host.fonts.missing.add(ref.family);
    if (host.strict) throw new MissingFontError([ref.family]);
  }
  return face;
}

/**
 * Draws one line of text with its baseline at `y` and its pen at `x` (or ending/centred there).
 * Sizes and positions are in mm (the canvas is already scaled). Returns the width drawn.
 */
export function drawText(
  host: TextHost,
  ref: FontRef,
  text: string,
  x: number,
  y: number,
  sizeMm: number,
  colour: string,
  opts: DrawTextOptions = {},
): number {
  const face = faceFor(host, ref);
  if (!face || text === '') return 0;
  const tracking = opts.tracking ?? 0;
  const width = measure(face, text, sizeMm, tracking);
  let x0 = opts.align === 'right' ? x - width : opts.align === 'center' ? x - width / 2 : x;

  if (opts.clamp) {
    const c = opts.clamp;
    const ink = inkExtent(face, text, sizeMm, tracking);
    if (ink) {
      if (x0 + ink.left < c.minX) x0 = c.minX - ink.left;
      else if (x0 + ink.right > c.maxX) x0 = c.maxX - ink.right;
      if (c.maxY !== undefined && y + ink.bottom > c.maxY) y = c.maxY - ink.bottom;
      if (c.minY !== undefined && y + ink.top < c.minY) y = c.minY - ink.top;
    }
  }

  const { ctx } = host;
  const scale = sizeMm / face.unitsPerEm;
  const shaped = face.shape(text);
  ctx.fillStyle = colour;
  for (let i = 0; i < shaped.glyphs.length; i++) {
    const g = shaped.glyphs[i]!;
    let path = face.pathCache.get(g.id) as Path2D | null | undefined;
    if (path === undefined) {
      const svg = face.glyphPathSvg(g.id);
      path = svg ? host.createPath(svg) : null; // a space has no outline
      face.pathCache.set(g.id, path);
    }
    if (!path) continue;
    ctx.save();
    ctx.translate(x0 + g.x * scale + tracking * i, y - g.y * scale);
    ctx.scale(scale, -scale); // font outlines are y-up
    ctx.fill(path);
    ctx.restore();
  }
  return width;
}
