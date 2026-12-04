import type { Assets, ImageSize } from './assets.js';
import type { Week } from './calendar.js';
import type { EventContext } from './dates/events.js';
import { drawText, faceFor, type DrawTextOptions, type TextHost } from './fonts/draw.js';
import type { FontFace } from './fonts/engine.js';
import type { DiaryDoc } from './model.js';
import type { PageBoxes, Side } from './print/geometry.js';
import type { PrintProfile } from './print/profiles.js';
import type { FontRef, Theme } from './theme/types.js';

export interface RenderOptions {
  /** Pixels per mm of the target canvas. */
  pxPerMm: number;
  side: Side;
  profile: PrintProfile;
  /** Preview-only overlays (placeholders, print guides) are drawn only in 'preview' mode (G-02). */
  mode: 'preview' | 'export';
  /** Draw the print guides (DD-32). Honoured only in preview mode; an export never draws them. */
  guides?: boolean;
}

export type WarningKind =
  | 'text-truncated'
  | 'event-truncated'
  | 'missing-photo'
  | 'missing-image'
  | 'sticker-too-small'
  | 'sticker-unknown'
  | 'orientation-mismatch'
  | 'photo-cropped'
  | 'low-resolution'
  | 'caption-truncated'
  | 'line-spacing';

export interface LayoutWarning {
  kind: WarningKind;
  /** Plain-English line for the editor and the export warnings (G-23). */
  message: string;
  /** Numbers the editor can show, such as the crop percentage. */
  data?: { hiddenPercent?: number; dpi?: number };
}

export interface RenderReport {
  warnings: LayoutWarning[];
  /** Fonts that were asked for and not loaded (preview draws without them; export throws). */
  missingFonts: string[];
}

/** Everything a layout needs to draw one page. Created once per renderPage call. */
export class PageContext {
  readonly warnings: LayoutWarning[] = [];
  readonly imageSize: ImageSize;
  readonly host: TextHost;

  constructor(
    readonly ctx: CanvasRenderingContext2D,
    readonly doc: DiaryDoc,
    readonly theme: Theme,
    readonly boxes: PageBoxes,
    readonly opts: RenderOptions,
    readonly assets: Assets,
    readonly events: EventContext,
    readonly weeks: Week[],
  ) {
    this.imageSize = opts.mode === 'preview' ? 'preview' : 'print';
    this.host = {
      ctx,
      fonts: assets.fonts,
      createPath: (svg) => assets.createPath(svg),
      strict: opts.mode === 'export',
    };
  }

  get safe() {
    return this.boxes.safe;
  }

  get preview(): boolean {
    return this.opts.mode === 'preview';
  }

  /**
   * Where photos and cover backgrounds go (DD-31): to the page edge on the three outer sides, and
   * stopping at the binding margin. Text and everything else stays in the safe box (G-01).
   */
  get edgeExtent() {
    return this.boxes.edge;
  }

  /** What the printer actually prints (the page less its blank edge): the crop warnings count the rest as lost. */
  get printable() {
    return this.boxes.printable;
  }

  warn(kind: WarningKind, message: string, data?: LayoutWarning['data']): void {
    // One line per message is enough, however many times a layout hits it.
    if (!this.warnings.some((w) => w.message === message))
      this.warnings.push({ kind, message, data });
  }

  face(ref: FontRef): FontFace | undefined {
    return faceFor(this.host, ref);
  }

  /** Draws text with its ink kept inside the safe box (G-01). Returns the width drawn. */
  text(
    ref: FontRef,
    text: string,
    x: number,
    baselineY: number,
    sizeMm: number,
    colour: string,
    opts: DrawTextOptions = {},
  ): number {
    const s = this.safe;
    return drawText(this.host, ref, text, x, baselineY, sizeMm, colour, {
      clamp: { minX: s.x, maxX: s.x + s.w, minY: s.y, maxY: s.y + s.h },
      ...opts,
    });
  }
}
