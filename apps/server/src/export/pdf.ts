import { createCanvas, loadImage, Path2D, type Canvas } from '@napi-rs/canvas';
import { PDFDocument } from 'pdf-lib';
import {
  PT_PER_MM,
  pageBoxes,
  pxPerMm,
  calendarPageBoxes,
  calendarSheetPlace,
  calendarSheetSize,
  renderCalendarPage,
  renderPage,
  type Assets,
  type CalendarPageRef,
  type DiaryDoc,
  type FontLibrary,
  type LoadedImage,
  type PageRef,
  type PrintProfile,
  type RenderReport,
  type Side,
} from '@photo-diary/renderer';

/**
 * Server-side assets: the preset fonts, a Path2D factory for glyph outlines, and images that
 * are decoded on request and released after each page.
 */
export class ServerAssets implements Assets {
  private images = new Map<string, LoadedImage>();
  constructor(readonly fonts: FontLibrary) {}

  createPath(svg: string): globalThis.Path2D {
    // @napi-rs/canvas's Path2D takes SVG path data like the browser's, and the DOM type is the boundary.
    return new Path2D(svg) as unknown as globalThis.Path2D;
  }

  /**
   * Awaits the decode. Setting `Image.src` alone returns before the pixels are ready, and drawing
   * straight away paints nothing, so a page would silently print blank.
   */
  async addImage(id: string, bytes: Buffer): Promise<void> {
    const img = await loadImage(bytes);
    this.images.set(id, {
      source: img as unknown as CanvasImageSource,
      width: img.width,
      height: img.height,
    });
  }

  removeImage(id: string): void {
    this.images.delete(id);
  }

  /** How many images are decoded right now. An export keeps this to what one page needs. */
  get loaded(): number {
    return this.images.size;
  }

  hasImage(id: string): boolean {
    return this.images.has(id);
  }

  getImage(id: string): LoadedImage | undefined {
    return this.images.get(id);
  }
}

/**
 * One canvas is reused per size. Creating a fresh ~17 MB canvas for every page left the native
 * memory to the garbage collector, which let the process climb to the 3 GB container limit
 * (Phase 0 measurement), so pages share one and clear it instead. Rendering is synchronous and
 * export jobs run one at a time in one worker, so a page is finished before the next starts.
 * Do not render from two places at once without giving each its own cache.
 */
const canvases = new Map<string, Canvas>();
function sharedCanvas(w: number, h: number): Canvas {
  const key = `${w}x${h}`;
  let c = canvases.get(key);
  if (!c) {
    canvases.clear();
    c = createCanvas(w, h) as Canvas;
    canvases.set(key, c);
  }
  return c;
}

export interface RenderedPage extends RenderReport {
  data: Buffer;
}

/**
 * Renders one page on the shared canvas at `dpi` (the profile's, or lower for review sheets).
 * Export mode is strict: a missing font throws a plain-English error.
 */
export function renderPageImage(
  ref: PageRef,
  doc: DiaryDoc,
  assets: Assets,
  profile: PrintProfile,
  format: 'jpeg' | 'png',
  dpi = profile.dpi,
): RenderedPage {
  const { media } = pageBoxes(profile, doc.orientation, ref.side);
  const ppm = pxPerMm(dpi);
  const canvas = sharedCanvas(Math.round(media.w * ppm), Math.round(media.h * ppm));
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  // @napi-rs/canvas follows the DOM 2D API; the cast is the one boundary (see DD-08).
  const report = renderPage(ctx as unknown as CanvasRenderingContext2D, ref, doc, assets, {
    pxPerMm: ppm,
    side: ref.side,
    profile,
    mode: 'export',
  });
  const data =
    format === 'jpeg'
      ? canvas.toBuffer('image/jpeg', Math.round(profile.jpegQuality * 100))
      : canvas.toBuffer('image/png');
  return { ...report, data };
}

/**
 * One page of a wall calendar (DD-33), drawn the same way as a diary page. The page is landscape on the calendar's
 * paper with its spine across the middle of the open spread.
 */
export function renderCalendarPageImage(
  ref: CalendarPageRef,
  doc: DiaryDoc,
  assets: Assets,
  profile: PrintProfile,
  format: 'jpeg' | 'png',
  dpi = profile.dpi,
): RenderedPage {
  if (!doc.calendar) throw new Error('This diary is not a wall calendar.');
  const { media } = calendarPageBoxes(profile, doc, ref.side);
  const ppm = pxPerMm(dpi);
  const canvas = sharedCanvas(Math.round(media.w * ppm), Math.round(media.h * ppm));
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const report = renderCalendarPage(ctx as unknown as CanvasRenderingContext2D, ref, doc, assets, {
    pxPerMm: ppm,
    profile,
    mode: 'export',
  });
  const data =
    format === 'jpeg'
      ? canvas.toBuffer('image/jpeg', Math.round(profile.jpegQuality * 100))
      : canvas.toBuffer('image/png');
  return { ...report, data };
}

/**
 * One face of a printed wall calendar sheet (DD-33): two landscape pages stacked on a portrait sheet, the verso on the
 * top half and the recto on the bottom half, each clipped to its own page so nothing runs into the other.
 */
export function renderCalendarFaceImage(
  top: CalendarPageRef,
  bottom: CalendarPageRef,
  doc: DiaryDoc,
  assets: Assets,
  profile: PrintProfile,
  format: 'jpeg' | 'png',
  dpi = profile.dpi,
): RenderedPage {
  if (!doc.calendar) throw new Error('This diary is not a wall calendar.');
  const paper = doc.calendar.paper;
  const sheet = calendarSheetSize(paper);
  const ppm = pxPerMm(dpi);
  const canvas = sharedCanvas(Math.round(sheet.w * ppm), Math.round(sheet.h * ppm));
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const cx = ctx as unknown as CanvasRenderingContext2D;
  const opts = { pxPerMm: ppm, profile, mode: 'export' as const };
  const a = renderCalendarPage(cx, top, doc, assets, opts, calendarSheetPlace(paper, 'top'));
  const b = renderCalendarPage(cx, bottom, doc, assets, opts, calendarSheetPlace(paper, 'bottom'));
  const data =
    format === 'jpeg'
      ? canvas.toBuffer('image/jpeg', Math.round(profile.jpegQuality * 100))
      : canvas.toBuffer('image/png');
  const seen = new Set(a.warnings.map((w) => w.message));
  return {
    warnings: [...a.warnings, ...b.warnings.filter((w) => !seen.has(w.message))],
    missingFonts: [...new Set([...a.missingFonts, ...b.missingFonts])],
    data,
  };
}

/** Adds JPEG pages to a PDF as they arrive, with boxes from the profile geometry (G-03). */
export class PdfBuilder {
  private constructor(
    private readonly pdf: PDFDocument,
    private readonly doc: DiaryDoc,
    private readonly profile: PrintProfile,
  ) {}

  static async create(doc: DiaryDoc, profile: PrintProfile, title: string): Promise<PdfBuilder> {
    const pdf = await PDFDocument.create();
    pdf.setTitle(title);
    return new PdfBuilder(pdf, doc, profile);
  }

  get pageCount(): number {
    return this.pdf.getPageCount();
  }

  async addJpegPage(jpeg: Buffer, side: Side): Promise<void> {
    const b = pageBoxes(this.profile, this.doc.orientation, side);
    const w = b.media.w * PT_PER_MM;
    const h = b.media.h * PT_PER_MM;
    const page = this.pdf.addPage([w, h]);
    const img = await this.pdf.embedJpg(jpeg);
    page.drawImage(img, { x: 0, y: 0, width: w, height: h });
    // PDF boxes use a bottom-left origin; ours are top-left in mm.
    const box = (x: { x: number; y: number; w: number; h: number }) =>
      [
        x.x * PT_PER_MM,
        (b.media.h - x.y - x.h) * PT_PER_MM,
        x.w * PT_PER_MM,
        x.h * PT_PER_MM,
      ] as const;
    const [tx, ty, tw, th] = box(b.trim);
    const [bx, by, bw, bh] = box(b.bleed);
    page.setTrimBox(tx, ty, tw, th);
    page.setBleedBox(bx, by, bw, bh);
  }

  save(): Promise<Uint8Array> {
    return this.pdf.save();
  }
}
