import * as fontkit from 'fontkit';
import type { FontRef } from '../theme/types.js';

/**
 * The shared font engine (DD-08). Both the browser preview and the server export shape, measure,
 * wrap and truncate text here, with fontkit reading the very same TTF files, so line breaks and
 * cut-offs are identical in both places. Nothing here touches the DOM or Node.
 */

/** A glyph's ink box in font units (y is up, so descenders have a negative minY). */
export interface InkBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface ShapedGlyph {
  id: number;
  /** Pen position of this glyph in font units, including any shaping offset. */
  x: number;
  y: number;
}

export interface Shaped {
  glyphs: ShapedGlyph[];
  /** Total advance in font units. */
  advance: number;
}

/** Plain-English error for a font that isn't there (G-23). */
export class MissingFontError extends Error {
  constructor(public readonly families: string[]) {
    super(
      `The font ${families.map((f) => `"${f}"`).join(', ')} isn't available, so this diary can't be printed. ` +
        'Choose a different font in the diary settings.',
    );
    this.name = 'MissingFontError';
  }
}

const SHAPE_CACHE_LIMIT = 4000;

export class FontFace {
  readonly unitsPerEm: number;
  readonly ascent: number;
  readonly descent: number;
  readonly capHeight: number;
  readonly xHeight: number;
  /** Host-specific Path2D objects, keyed by glyph id. Filled by draw.ts. */
  readonly pathCache = new Map<number, unknown>();
  private readonly shapeCache = new Map<string, Shaped>();
  private readonly inkCache = new Map<number, InkBox | null>();

  constructor(
    readonly family: string,
    readonly weight: number,
    readonly italic: boolean,
    readonly font: fontkit.Font,
  ) {
    this.unitsPerEm = font.unitsPerEm;
    this.ascent = font.ascent;
    this.descent = font.descent;
    this.capHeight = font.capHeight || font.ascent * 0.7;
    this.xHeight = font.xHeight || font.ascent * 0.5;
  }

  shape(text: string): Shaped {
    const hit = this.shapeCache.get(text);
    if (hit) return hit;
    const run = this.font.layout(text);
    const glyphs: ShapedGlyph[] = [];
    let pen = 0;
    run.glyphs.forEach((g, i) => {
      const p = run.positions[i]!;
      glyphs.push({ id: g.id, x: pen + p.xOffset, y: p.yOffset });
      pen += p.xAdvance;
    });
    const shaped = { glyphs, advance: pen };
    if (this.shapeCache.size >= SHAPE_CACHE_LIMIT) this.shapeCache.clear();
    this.shapeCache.set(text, shaped);
    return shaped;
  }

  /** Horizontal ink extent of one glyph in font units, or null for a blank glyph such as a space. */
  glyphInk(id: number): InkBox | null {
    if (this.inkCache.has(id)) return this.inkCache.get(id)!;
    const glyph = this.font.getGlyph(id);
    const b = glyph.bbox;
    const ink = b.maxX > b.minX ? { minX: b.minX, maxX: b.maxX, minY: b.minY, maxY: b.maxY } : null;
    this.inkCache.set(id, ink);
    return ink;
  }

  glyphPathSvg(id: number): string {
    return this.font.getGlyph(id).path.toSVG();
  }
}

export class FontLibrary {
  private readonly faces: FontFace[] = [];
  /** Families that were asked for and not found. Preview draws without them; export refuses (draw.ts). */
  readonly missing = new Set<string>();

  add(family: string, weight: number, italic: boolean, bytes: Uint8Array): FontFace {
    // The typings ask for a Node Buffer, but fontkit only reads bytes and works with a plain
    // Uint8Array (checked in Chromium), which is all the browser has.
    const parsed = fontkit.create(bytes as Parameters<typeof fontkit.create>[0]);
    if (!('layout' in parsed))
      throw new Error(`"${family}" is a font collection, which isn't supported.`);
    const face = new FontFace(family, weight, italic, parsed);
    this.faces.push(face);
    return face;
  }

  has(family: string): boolean {
    return this.faces.some((f) => f.family === family);
  }

  families(): string[] {
    return [...new Set(this.faces.map((f) => f.family))];
  }

  /**
   * The face closest to the request: the family's italic or upright faces first (an upright face
   * stands in when there's no italic: never a faked slant), then the nearest weight.
   */
  resolve(ref: FontRef): FontFace | undefined {
    const ofFamily = this.faces.filter((f) => f.family === ref.family);
    if (ofFamily.length === 0) return undefined;
    const wantItalic = !!ref.italic;
    const sameStyle = ofFamily.filter((f) => f.italic === wantItalic);
    const pool = sameStyle.length > 0 ? sameStyle : ofFamily.filter((f) => !f.italic);
    const candidates = pool.length > 0 ? pool : ofFamily;
    return candidates.reduce((best, f) =>
      Math.abs(f.weight - ref.weight) < Math.abs(best.weight - ref.weight) ? f : best,
    );
  }
}

const ELLIPSIS = '…';

export const mmPerUnit = (face: FontFace, sizeMm: number): number => sizeMm / face.unitsPerEm;

/** Width of a line of text in mm. `tracking` is extra space after each glyph, in mm. */
export function measure(face: FontFace, text: string, sizeMm: number, tracking = 0): number {
  const s = face.shape(text);
  return s.advance * mmPerUnit(face, sizeMm) + tracking * Math.max(0, s.glyphs.length - 1);
}

/**
 * Extent of the ink relative to the pen origin and baseline, in mm: `left`/`right` along x, and
 * `top`/`bottom` along y (down is positive, so a descender has a positive `bottom`). Used to keep
 * ink inside a box (G-01).
 */
export function inkExtent(
  face: FontFace,
  text: string,
  sizeMm: number,
  tracking = 0,
): { left: number; right: number; top: number; bottom: number } | null {
  const s = face.shape(text);
  const k = mmPerUnit(face, sizeMm);
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  s.glyphs.forEach((g, i) => {
    const ink = face.glyphInk(g.id);
    if (!ink) return;
    left = Math.min(left, (g.x + ink.minX) * k + tracking * i);
    right = Math.max(right, (g.x + ink.maxX) * k + tracking * i);
    top = Math.min(top, -(g.y + ink.maxY) * k);
    bottom = Math.max(bottom, -(g.y + ink.minY) * k);
  });
  return left === Infinity ? null : { left, right, top, bottom };
}

export interface Truncated {
  text: string;
  truncated: boolean;
}

/**
 * Cuts text to fit `maxWidth` mm and ends it with "…" (G-05: typed text is truncated, never
 * shrunk). With `force` the ellipsis is added even when the text already fits.
 */
export function truncateToWidth(
  face: FontFace,
  text: string,
  sizeMm: number,
  maxWidth: number,
  opts: { tracking?: number; force?: boolean } = {},
): Truncated {
  const tracking = opts.tracking ?? 0;
  if (!opts.force && measure(face, text, sizeMm, tracking) <= maxWidth)
    return { text, truncated: false };
  const chars = Array.from(text);
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = chars.slice(0, mid).join('').trimEnd() + ELLIPSIS;
    if (measure(face, candidate, sizeMm, tracking) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  const cut = chars.slice(0, lo).join('').trimEnd();
  // Even "…" alone may not fit a very narrow space.
  const result = cut + ELLIPSIS;
  return {
    text: measure(face, result, sizeMm, tracking) <= maxWidth ? result : '',
    truncated: true,
  };
}

export interface WrapOptions {
  tracking?: number;
  /** When there are more lines than this, the last one is cut off with "…". */
  maxLines?: number;
}

export interface Wrapped {
  lines: string[];
  truncated: boolean;
}

/**
 * Greedy word wrap. `width` may be a function of the line index so lines can shorten around a
 * sticker. A word wider than the line is split by letter. Explicit newlines start a new line.
 */
export function wrapText(
  face: FontFace,
  text: string,
  sizeMm: number,
  width: number | ((lineIndex: number) => number),
  opts: WrapOptions = {},
): Wrapped {
  const tracking = opts.tracking ?? 0;
  const widthAt = typeof width === 'number' ? () => width : width;
  const fits = (s: string, i: number) => measure(face, s, sizeMm, tracking) <= widthAt(i);
  const lines: string[] = [];

  for (const paragraph of text.replace(/\r\n?/g, '\n').split('\n')) {
    const words = paragraph.split(/ +/).filter((w) => w.length > 0);
    let line = '';
    for (let word of words) {
      for (;;) {
        const candidate = line ? `${line} ${word}` : word;
        if (fits(candidate, lines.length)) {
          line = candidate;
          break;
        }
        if (line) {
          lines.push(line);
          line = '';
          continue;
        }
        // A single word that's wider than the line: take the longest piece that fits.
        const chars = Array.from(word);
        let k = chars.length - 1;
        while (k > 1 && !fits(chars.slice(0, k).join(''), lines.length)) k--;
        // Prefer breaking just after a hyphen ("Parent-" / "teacher") over splitting a word.
        const hyphen = chars.slice(0, Math.max(1, k)).lastIndexOf('-');
        if (hyphen >= 2 && hyphen < chars.length - 1) k = hyphen + 1;
        lines.push(chars.slice(0, Math.max(1, k)).join(''));
        word = chars.slice(Math.max(1, k)).join('');
        if (word === '') break;
      }
    }
    lines.push(line);
  }
  // A trailing empty paragraph from a final newline isn't a line of its own.
  while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();

  const max = opts.maxLines;
  if (max !== undefined && lines.length > max) {
    if (max <= 0) return { lines: [], truncated: lines.some((l) => l !== '') };
    const kept = lines.slice(0, max - 1);
    const rest = lines.slice(max - 1).join(' ');
    const last = truncateToWidth(face, rest, sizeMm, widthAt(max - 1), { tracking, force: true });
    return { lines: [...kept, last.text], truncated: true };
  }
  return { lines, truncated: false };
}
