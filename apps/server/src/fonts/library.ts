import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { FontLibrary } from '@photo-diary/renderer';

/**
 * Loads the preset fonts that ship with the renderer (packages/renderer/fonts, folder
 * <Family>/<style>-<weight>.ttf with a manifest). The browser loads these same files through
 * our server (DD-19, G-15), and both use the same shared font engine.
 */
export function presetFontDir(): string {
  if (process.env.FONT_DIR) return process.env.FONT_DIR;
  const pkg = createRequire(import.meta.url).resolve('@photo-diary/renderer/package.json');
  return path.join(path.dirname(pkg), 'fonts');
}

let cached: FontLibrary | undefined;

/** `fresh` skips the shared copy: a library's glyph cache holds the host's Path2D objects, so two hosts need two libraries. */
export function loadPresetFonts(dir = presetFontDir(), fresh = false): FontLibrary {
  if (!fresh && cached && dir === presetFontDir()) return cached;
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as {
    fonts: { family: string; file: string }[];
  };
  const lib = new FontLibrary();
  for (const f of manifest.fonts) {
    const [style, weight] = path.basename(f.file, '.ttf').split('-');
    lib.add(f.family, Number(weight), style === 'italic', fs.readFileSync(path.join(dir, f.file)));
  }
  if (!fresh && dir === presetFontDir()) cached = lib;
  return lib;
}
