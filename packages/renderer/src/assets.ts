import type { FontLibrary } from './fonts/engine.js';

/**
 * Assets come in through this interface so the same renderer runs in the browser and on the
 * server (DD-08). Each environment pre-loads what a page needs; the renderer never fetches.
 */
export type ImageSize = 'thumb' | 'preview' | 'print';

export interface LoadedImage {
  /** A CanvasImageSource the host can draw (HTMLImageElement, @napi-rs/canvas Image, ...). */
  source: CanvasImageSource;
  width: number;
  height: number;
  /**
   * The photo's original size in pixels, when the loaded copy is a smaller version of it (the
   * preview). The resolution warning needs it, because a 1200 px preview of a big photo would
   * otherwise look low resolution.
   */
  sourceWidth?: number;
  sourceHeight?: number;
}

export interface Assets {
  /** Every font file the host has loaded (the same TTFs in the browser and on the server). */
  fonts: FontLibrary;
  /** Makes a Path2D from SVG path data using the host's own canvas. */
  createPath(svg: string): Path2D;
  /** An image that is already decoded, or undefined when it isn't loaded. */
  getImage(id: string, size: ImageSize): LoadedImage | undefined;
}
