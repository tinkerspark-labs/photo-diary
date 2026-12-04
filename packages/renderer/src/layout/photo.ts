import type { LoadedImage } from '../assets.js';
import { weekRangeLabel } from '../calendar.js';
import type { PageContext } from '../context.js';
import { measure, truncateToWidth } from '../fonts/engine.js';
import type { PhotoPlacement } from '../model.js';
import { intersect, type Box } from '../print/geometry.js';
import type { FontRef, PhotoFrame } from '../theme/types.js';
import { fillBox, inset, roundedRectPath, strokeBox } from './primitives.js';

/** Source rectangle for a `fill` crop around the focus point (0–100). */
export function fillCrop(
  img: { width: number; height: number },
  target: { w: number; h: number },
  focus: { x: number; y: number },
): { sx: number; sy: number; sw: number; sh: number } {
  const targetRatio = target.w / target.h;
  const imgRatio = img.width / img.height;
  let sw = img.width;
  let sh = img.height;
  if (imgRatio > targetRatio) sw = img.height * targetRatio;
  else sh = img.width / targetRatio;
  return {
    sx: (img.width - sw) * (focus.x / 100),
    sy: (img.height - sh) * (focus.y / 100),
    sw,
    sh,
  };
}

export type Shape = 'portrait' | 'landscape' | 'square';
/** Within 5% of square counts as square, so a nearly-square photo is never called a mismatch. */
export const shapeOf = (w: number, h: number): Shape =>
  w / h > 1.05 ? 'landscape' : w / h < 0.95 ? 'portrait' : 'square';

/** The editor offers "Fit" and a "drag to reposition" hint once `fill` hides more than this share of a photo. */
export const CROP_WARNING_PERCENT = 25;

export interface CropInfo {
  /** How much of the photo `fill` leaves out of view, as a whole percentage (0–100). */
  hiddenPercent: number;
  imageShape: Shape;
  frameShape: Shape;
  /** A wide photo on a tall frame or the other way round. */
  orientationMismatch: boolean;
  /** `fill` hides more than CROP_WARNING_PERCENT of the photo. */
  heavilyCropped: boolean;
}

/**
 * What `fill` would hide for an image in a frame. Pure, so the week editor and the export agree.
 * `printedShare` is the share of the frame that actually prints, 0 to 1 (see `printedShareOf`): a
 * photo that runs to the page edge loses the strip the printer leaves blank, and that counts as
 * lost too.
 */
export function cropInfo(
  img: { width: number; height: number },
  frame: { w: number; h: number },
  printedShare = 1,
): CropInfo {
  const imgRatio = img.width / img.height;
  const frameRatio = frame.w / frame.h;
  const visible =
    (imgRatio > frameRatio ? frameRatio / imgRatio : imgRatio / frameRatio) * printedShare;
  const hiddenPercent = Math.round((1 - visible) * 100);
  const imageShape = shapeOf(img.width, img.height);
  const frameShape = shapeOf(frame.w, frame.h);
  return {
    hiddenPercent,
    imageShape,
    frameShape,
    orientationMismatch:
      imageShape !== 'square' && frameShape !== 'square' && imageShape !== frameShape,
    heavilyCropped: hiddenPercent > CROP_WARNING_PERCENT,
  };
}

/** The share (0 to 1) of a photo frame that falls inside the printable area, so the rest is lost to the blank printer edge. */
export function printedShareOf(frame: Box, printable: Box): number {
  const inside = intersect(frame, printable);
  return (inside.w * inside.h) / (frame.w * frame.h);
}

/** Below this the photo may print soft . */
export const MIN_PHOTO_DPI = 200;

/**
 * The resolution the photo prints at, in dots per inch, for its placement in a frame: `fill` prints
 * the part inside the frame, `fit` the whole photo. Uses the original size when it's known.
 */
export function photoDpi(
  img: { width: number; height: number; sourceWidth?: number; sourceHeight?: number },
  frame: { w: number; h: number },
  placement: Pick<PhotoPlacement, 'fit' | 'focus'>,
): number {
  const sourceScale = img.sourceWidth ? img.sourceWidth / img.width : 1;
  if (placement.fit === 'fit') {
    const mmPerPx = Math.min(frame.w / img.width, frame.h / img.height) / sourceScale;
    return 25.4 / mmPerPx;
  }
  const crop = fillCrop(img, frame, placement.focus);
  return (crop.sw * sourceScale) / (frame.w / 25.4);
}

const shapeWord = (s: Shape) => (s === 'landscape' ? 'wide' : s === 'portrait' ? 'tall' : 'square');

/** Draws an image into a box: `fill` crops around the focus point, `fit` shows the whole photo. */
export function drawImageInBox(
  ctx: CanvasRenderingContext2D,
  img: LoadedImage,
  box: Box,
  placement: Pick<PhotoPlacement, 'fit' | 'focus'>,
): void {
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();
  if (placement.fit === 'fit') {
    const k = Math.min(box.w / img.width, box.h / img.height);
    const w = img.width * k;
    const h = img.height * k;
    ctx.drawImage(img.source, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h);
  } else {
    const c = fillCrop(img, box, placement.focus);
    ctx.drawImage(img.source, c.sx, c.sy, c.sw, c.sh, box.x, box.y, box.w, box.h);
  }
  ctx.restore();
}

/** A photo in a themed frame. A missing photo is a warning, and a placeholder in preview only (G-02). */
export function drawFramedPhoto(
  pc: PageContext,
  area: Box,
  placement: PhotoPlacement | undefined,
  frame: PhotoFrame,
  what: string,
  /** The area the printer actually prints; pass it for photos that run to the page edge (DD-31). */
  printable?: Box,
): void {
  const { ctx, theme } = pc;
  const { ink, line, panel, muted } = theme.colours;
  let photoBox = area;
  let radius = 0;

  if (frame === 'keyline') photoBox = area;
  else if (frame === 'white-border') photoBox = inset(area, 3.2);
  else if (frame === 'polaroid')
    photoBox = { x: area.x + 4, y: area.y + 4, w: area.w - 8, h: area.h - 4 - 13 };
  else if (frame === 'rounded') radius = 4;

  // `fit` shows all of the photo, so it is fitted inside the part the printer prints: nothing of a
  // fitted photo is lost to the blank edge. `fill` covers the whole frame and loses the edge strip,
  // which the crop warning counts.
  const target = placement?.fit === 'fit' && printable ? intersect(photoBox, printable) : photoBox;
  const img = placement ? pc.assets.getImage(placement.imageId, pc.imageSize) : undefined;
  if (!placement) pc.warn('missing-photo', `${what} has no photo yet`);
  else if (!img) pc.warn('missing-image', `${what}: the photo could not be found`);

  if (frame === 'white-border' || frame === 'polaroid') strokeBox(ctx, area, line, 0.22);

  if (img && placement && (!pc.preview || img.sourceWidth !== undefined)) {
    const dpi = Math.round(photoDpi(img, target, placement));
    if (dpi < MIN_PHOTO_DPI) {
      pc.warn(
        'low-resolution',
        `${what}: this photo is small for the page, so it may print soft. A bigger copy of the photo will print sharper.`,
        { dpi },
      );
    }
  }

  if (img && placement && placement.fit === 'fill') {
    const info = cropInfo(img, photoBox, printable ? printedShareOf(photoBox, printable) : 1);
    if (info.orientationMismatch) {
      pc.warn(
        'orientation-mismatch',
        `${what}: this photo is ${shapeWord(info.imageShape)} and the page is ${shapeWord(info.frameShape)}, so about ${info.hiddenPercent}% of it is cut off. Drag to reposition, or tap Fit.`,
        { hiddenPercent: info.hiddenPercent },
      );
    } else if (info.heavilyCropped) {
      pc.warn(
        'photo-cropped',
        `${what}: about ${info.hiddenPercent}% of this photo is cut off. Drag to reposition, or tap Fit to show all of it.`,
        { hiddenPercent: info.hiddenPercent },
      );
    }
  }

  if (img && placement) {
    if (radius > 0) {
      ctx.save();
      roundedRectPath(ctx, photoBox, radius);
      ctx.clip();
      drawImageInBox(ctx, img, target, placement);
      ctx.restore();
    } else {
      drawImageInBox(ctx, img, target, placement);
    }
  } else if (pc.preview) {
    fillBox(ctx, photoBox, panel, radius);
    const msg = placement ? 'Photo not found' : 'No photo yet';
    pc.text(
      theme.fonts.label,
      msg,
      photoBox.x + photoBox.w / 2,
      photoBox.y + photoBox.h / 2,
      4,
      muted,
      { align: 'center' },
    );
  }
  if (frame === 'keyline') strokeBox(ctx, photoBox, ink, 0.25);
  if (frame === 'rounded') strokeBox(ctx, photoBox, line, 0.22, radius);
}

/** Caption font and size for a theme's caption style. */
export function captionStyleOf(
  pc: PageContext,
): { ref: FontRef; size: number; upper: boolean; tracking: number } | null {
  const { style, fonts } = pc.theme;
  switch (style.captionStyle) {
    case 'italic':
      return { ref: { ...fonts.body, italic: true }, size: 3.9, upper: false, tracking: 0 };
    case 'handwritten':
      return {
        ref: fonts.entry,
        size: Math.max(4.4, style.entrySizeMm),
        upper: false,
        tracking: 0,
      };
    case 'small-caps':
      return { ref: { ...fonts.label, weight: 600 }, size: 2.9, upper: true, tracking: 0.3 };
    default:
      return null;
  }
}

/**
 * The verso page. The photo runs to the page edge on the three outer sides and stops at the binding
 * margin (DD-31). The date range and caption sit on a small white plate inside the safe box, at the
 * bottom outer corner, so they stay readable and clear of the printer's blank edge.
 */
export function drawPhotoPage(pc: PageContext, weekNumber: number): void {
  const week = pc.weeks[weekNumber - 1];
  if (!week) throw new Error(`Week ${weekNumber} doesn't exist in this diary.`);
  const content = pc.doc.weeks[weekNumber];
  const S = pc.safe;
  drawFramedPhoto(pc, pc.edgeExtent, content?.photo, 'none', `Week ${weekNumber}`, pc.printable);

  const { muted, ink } = pc.theme.colours;
  const rangeText = weekRangeLabel(week).toUpperCase();
  const rangeRef = { ...pc.theme.fonts.label, weight: 600 };
  const rangeFace = pc.face(rangeRef);
  const rangeSize = 3.0;
  const rangeW = rangeFace ? measure(rangeFace, rangeText, rangeSize, 0.3) : 0;
  const outerLeft = pc.opts.side === 'verso';

  const padX = 2.6;
  const gap = 4;
  const plateH = 7.2;
  const cap = captionStyleOf(pc);
  const text = content?.caption?.trim();
  let shown: { text: string; width: number } | undefined;
  if (cap && text) {
    const face = pc.face(cap.ref);
    if (face) {
      const room = S.w - 2 * padX - rangeW - gap;
      const cut = truncateToWidth(face, cap.upper ? text.toUpperCase() : text, cap.size, room, {
        tracking: cap.tracking,
      });
      if (cut.truncated) {
        pc.warn(
          'caption-truncated',
          `Week ${weekNumber}: the caption is too long, so the end is cut off`,
        );
      }
      if (cut.text)
        shown = { text: cut.text, width: measure(face, cut.text, cap.size, cap.tracking) };
    }
  }

  const plateW = 2 * padX + rangeW + (shown ? gap + shown.width : 0);
  const plate: Box = {
    x: outerLeft ? S.x : S.x + S.w - plateW,
    y: S.y + S.h - plateH,
    w: plateW,
    h: plateH,
  };
  fillBox(pc.ctx, plate, '#ffffff', 1.2);
  const baseline = plate.y + plateH - 2.3;
  // Outer corner first: the date range sits nearest the page edge, then the caption.
  const rangeX = outerLeft ? plate.x + padX : plate.x + plate.w - padX - rangeW;
  pc.text(rangeRef, rangeText, rangeX, baseline, rangeSize, muted, { tracking: 0.3 });
  if (shown && cap) {
    const capX = outerLeft ? rangeX + rangeW + gap : plate.x + padX;
    pc.text(cap.ref, shown.text, capX, baseline, cap.size, ink, { tracking: cap.tracking });
  }
}
