import type { PrintProfile } from './profiles.js';

export type Orientation = 'portrait' | 'landscape';
/** Recto = right-hand page (binding edge on the left); verso = left-hand page. */
export type Side = 'recto' | 'verso';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The diary is A5 (DD-10). Kept as trim.w / trim.h everywhere else (G-03). */
export const A5_MM = { w: 148, h: 210 } as const;
/** A wall calendar's pages are A5 landscape (A4 sheets folded in half) or A4 landscape (A3 sheets folded) (DD-33). */
export const A4_MM = { w: 210, h: 297 } as const;

/** The page size. The diary is always A5; a wall calendar is A5 or A4 (DD-10, DD-33). */
export type Paper = 'A5' | 'A4';
const PAPER_MM: Record<Paper, { w: number; h: number }> = { A5: A5_MM, A4: A4_MM };

export function trimSize(orientation: Orientation, paper: Paper = 'A5'): { w: number; h: number } {
  const p = PAPER_MM[paper];
  return orientation === 'portrait' ? { w: p.w, h: p.h } : { w: p.h, h: p.w };
}

/**
 * Which edge holds the staples or binding. A diary is bound on the left or right edge (a vertical spine);
 * a wall calendar's spine runs across the middle of the open spread, so its top page is bound along its
 * bottom edge and its bottom page along its top edge (DD-33).
 */
export type BindingSide = 'left' | 'right' | 'top' | 'bottom';

/** Optional geometry for a wall calendar page (DD-33). A diary leaves these out. */
export interface PageGeometryOptions {
  paper?: Paper;
  /** `horizontal`: the spine runs across the middle of the spread; a verso is the top page, a recto the bottom page. */
  spine?: 'vertical' | 'horizontal';
}

export interface PageBoxes {
  /** All boxes are in mm, with the origin at the top-left of the MEDIA box. */
  media: Box;
  bleed: Box;
  trim: Box;
  safe: Box;
  /**
   * Where photos and cover backgrounds go (DD-31): the bleed box (the trim box with no bleed) with
   * the binding side cut back to the safe box. It reaches the page edge on the three outer sides
   * and stops at the binding margin.
   */
  edge: Box;
  /** The trim box less the printer edge on every side: what a no-trim printer actually prints. */
  printable: Box;
  /** The binding margin strip, from the binding edge of the page to the safe box. */
  binding: Box;
  bindingSide: BindingSide;
}

/** The overlap of two boxes (zero-sized when they don't touch). */
export function intersect(a: Box, b: Box): Box {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  return { x, y, w: Math.max(0, x2 - x), h: Math.max(0, y2 - y) };
}

export function pageBoxes(
  profile: PrintProfile,
  orientation: Orientation,
  side: Side,
  geometry: PageGeometryOptions = {},
): PageBoxes {
  const t = trimSize(orientation, geometry.paper);
  const slug = profile.cropMarks ? 8 : 0;
  const off = slug + profile.bleedMm;
  const media: Box = { x: 0, y: 0, w: t.w + 2 * off, h: t.h + 2 * off };
  const bleed: Box = {
    x: slug,
    y: slug,
    w: t.w + 2 * profile.bleedMm,
    h: t.h + 2 * profile.bleedMm,
  };
  const trim: Box = { x: off, y: off, w: t.w, h: t.h };
  const { inside, outer, top, bottom } = profile.safe;
  if (geometry.spine === 'horizontal')
    return horizontalSpineBoxes(profile, t, side, media, bleed, trim);
  // Recto has its binding edge on the left, verso on the right (portrait and landscape alike).
  const left = profile.mirrored ? (side === 'recto' ? inside : outer) : inside;
  const right = profile.mirrored ? (side === 'recto' ? outer : inside) : outer;
  const safe: Box = {
    x: trim.x + left,
    y: trim.y + top,
    w: t.w - left - right,
    h: t.h - top - bottom,
  };
  // The binding margin is on the left of a recto and the right of a verso (always on the left when
  // the margins aren't mirrored).
  const bindingSide: BindingSide = !profile.mirrored || side === 'recto' ? 'left' : 'right';
  const edge: Box =
    bindingSide === 'left'
      ? { x: trim.x + inside, y: bleed.y, w: bleed.x + bleed.w - (trim.x + inside), h: bleed.h }
      : { x: bleed.x, y: bleed.y, w: trim.x + t.w - inside - bleed.x, h: bleed.h };
  const pe = profile.printerEdge;
  const printable: Box = { x: trim.x + pe, y: trim.y + pe, w: t.w - 2 * pe, h: t.h - 2 * pe };
  const binding: Box =
    bindingSide === 'left'
      ? { x: trim.x, y: trim.y, w: inside, h: t.h }
      : { x: trim.x + t.w - inside, y: trim.y, w: inside, h: t.h };
  return { media, bleed, trim, safe, edge, printable, binding, bindingSide };
}

/**
 * The boxes for a page whose spine runs across the middle of the spread (DD-33). A verso is the top page, so its
 * binding edge is its bottom edge; a recto is the bottom page, so its binding edge is its top edge. The inside
 * margin runs along that edge, and the other three edges use the outer margin.
 */
function horizontalSpineBoxes(
  profile: PrintProfile,
  t: { w: number; h: number },
  side: Side,
  media: Box,
  bleed: Box,
  trim: Box,
): PageBoxes {
  const { inside, outer, top, bottom } = profile.safe;
  const bindingSide: BindingSide = side === 'verso' ? 'bottom' : 'top';
  // The spine edge uses `inside`; the opposite edge uses the profile's top (a top page) or bottom (a bottom page)
  // margin, and the sides use `outer`. `mirrored` has no meaning here: the two pages are mirror images by construction.
  const farEdge = bindingSide === 'top' ? bottom : top;
  const safe: Box = {
    x: trim.x + outer,
    y: trim.y + (bindingSide === 'top' ? inside : farEdge),
    w: t.w - 2 * outer,
    h: t.h - inside - farEdge,
  };
  const edge: Box =
    bindingSide === 'top'
      ? { x: bleed.x, y: trim.y + inside, w: bleed.w, h: bleed.y + bleed.h - (trim.y + inside) }
      : { x: bleed.x, y: bleed.y, w: bleed.w, h: trim.y + t.h - inside - bleed.y };
  // The edge beside the spine is the fold in the middle of the sheet, which the printer prints across: only the three
  // outer edges of a page are the sheet's own edges, so only they have the blank strip.
  const pe = profile.printerEdge;
  const printable: Box = {
    x: trim.x + pe,
    y: trim.y + (bindingSide === 'top' ? 0 : pe),
    w: t.w - 2 * pe,
    h: t.h - pe,
  };
  const binding: Box =
    bindingSide === 'top'
      ? { x: trim.x, y: trim.y, w: t.w, h: inside }
      : { x: trim.x, y: trim.y + t.h - inside, w: t.w, h: inside };
  return { media, bleed, trim, safe, edge, printable, binding, bindingSide };
}

export const MM_PER_INCH = 25.4;
export const PT_PER_MM = 72 / MM_PER_INCH;
export const pxPerMm = (dpi: number): number => dpi / MM_PER_INCH;
