import fs from 'node:fs';
import path from 'node:path';
import type { Assets } from '../src/assets.js';
import { FontLibrary } from '../src/fonts/engine.js';

const FONT_DIR = path.resolve(import.meta.dirname, '../fonts');

/** Loads every committed preset TTF (folder <Family>/<style>-<weight>.ttf) into a library. */
export function loadPresetFonts(): FontLibrary {
  const manifest = JSON.parse(fs.readFileSync(path.join(FONT_DIR, 'manifest.json'), 'utf8')) as {
    fonts: { family: string; file: string }[];
  };
  const lib = new FontLibrary();
  for (const f of manifest.fonts) {
    const [style, weight] = path.basename(f.file, '.ttf').split('-');
    lib.add(
      f.family,
      Number(weight),
      style === 'italic',
      fs.readFileSync(path.join(FONT_DIR, f.file)),
    );
  }
  return lib;
}

export interface Call {
  op: string;
  args: unknown[];
}

/** A canvas context that records every call (a Proxy), so layout tests need no real canvas. */
export function recordingContext() {
  const calls: Call[] = [];
  const store: Record<string, unknown> = {};
  const ctx = new Proxy(store, {
    get(t, p: string) {
      if (p in t) return t[p];
      return (...args: unknown[]) => {
        calls.push({ op: p, args });
      };
    },
    set(t, p: string, v) {
      t[p] = v;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

/** Assets for layout tests: the preset fonts, string "paths", and an optional fake image for any id. */
export function testAssets(fonts = loadPresetFonts(), images = true): Assets {
  return {
    fonts,
    createPath: (svg: string) => svg as unknown as Path2D,
    getImage: (id: string) =>
      images
        ? { source: id as unknown as CanvasImageSource, width: 2400, height: 1600 }
        : undefined,
  };
}
