import { createStore } from 'zustand/vanilla';
import {
  FontLibrary,
  type Assets,
  type ImageSize,
  type LoadedImage,
  type Theme,
} from '@photo-diary/renderer';
import { api } from './client.js';

/**
 * What a page needs in the browser: the fonts of the chosen theme (only those, once), the photos at preview size,
 * and the photo library's list. Everything comes from our own server (G-15). The renderer never fetches (DD-08):
 * a page asks for an image that isn't loaded yet, gets nothing, and is drawn again when it arrives.
 */
export interface PresetFontEntry {
  family: string;
  weight: number;
  italic: boolean;
  file: string;
}

export const fontLibrary = new FontLibrary();
const loadedFamilies = new Set<string>();
const inflightFamilies = new Map<string, Promise<void>>();
let manifest: Promise<{ version: string; fonts: PresetFontEntry[] }> | undefined;

function loadManifest() {
  manifest ??= api('/api/fonts/preset').then((r) => {
    if (!r.ok) throw new Error("The diary's fonts couldn't be loaded.");
    return r.json() as Promise<{ version: string; fonts: PresetFontEntry[] }>;
  });
  manifest.catch(() => (manifest = undefined));
  return manifest;
}

/** Every family a theme draws with. */
export function themeFamilies(theme: Theme): string[] {
  return [...new Set(Object.values(theme.fonts).map((f) => f.family))];
}

export interface FontFileRef {
  weight: number;
  italic: boolean;
  url: string;
}

/**
 * Where a family's files are on our server: the ones that ship with the diary, or else a family she picked, which
 * the server downloads the first time anyone asks (G-15: the browser never goes to a third party).
 */
export async function fontFiles(family: string): Promise<FontFileRef[]> {
  const m = await loadManifest();
  const preset = m.fonts.filter((f) => f.family === family);
  if (preset.length > 0)
    return preset.map((f) => ({
      weight: f.weight,
      italic: f.italic,
      url: `/api/fonts/preset/file/${f.file}?v=${encodeURIComponent(m.version)}`,
    }));
  const r = await api(`/api/fonts/family/${encodeURIComponent(family)}`);
  if (!r.ok) {
    const b = (await r.json().catch(() => ({}))) as { error?: string };
    throw new Error(b.error ?? `The font "${family}" couldn't be loaded.`);
  }
  const body = (await r.json()) as { files: { weight: number; italic: boolean; file: string }[] };
  return body.files.map((f) => ({
    weight: f.weight,
    italic: f.italic,
    url: `/api/fonts/family/${encodeURIComponent(family)}/file/${f.file}`,
  }));
}

/** Loads the fonts for these families, once each. Resolves when they are all in the library. */
export async function ensureFonts(families: string[]): Promise<void> {
  await Promise.all(
    families.map((family) => {
      if (loadedFamilies.has(family)) return undefined;
      let p = inflightFamilies.get(family);
      if (!p) {
        p = (async () => {
          const files = await fontFiles(family);
          await Promise.all(
            files.map(async (f) => {
              const r = await api(f.url);
              if (!r.ok) throw new Error(`The font "${family}" couldn't be loaded.`);
              fontLibrary.add(family, f.weight, f.italic, new Uint8Array(await r.arrayBuffer()));
            }),
          );
          loadedFamilies.add(family);
        })().finally(() => inflightFamilies.delete(family));
        inflightFamilies.set(family, p);
      }
      return p;
    }),
  );
}

// ---- photos

export interface LibraryPhoto {
  id: string;
  originalName: string;
  width: number;
  height: number;
  megapixels: number;
  bytes: number;
  createdAt: string;
  usedBy: number;
}

interface PhotoState {
  /** Photos the library knows, by id: their original size is what the resolution warning needs. */
  photos: Record<string, LibraryPhoto>;
  /** Goes up when a picture finishes loading, so a page draws again. */
  imagesVersion: number;
}
export const photoStore = createStore<PhotoState>(() => ({ photos: {}, imagesVersion: 0 }));

const images = new Map<string, LoadedImage | 'loading' | 'failed'>();
const retries = new Map<string, number>();
const imageKey = (id: string, size: ImageSize) => `${id}:${size}`;

/** Remembers photos (from the library list or a fresh upload). */
export function rememberPhotos(list: LibraryPhoto[]) {
  photoStore.setState((s) => {
    const photos = { ...s.photos };
    for (const p of list) photos[p.id] = p;
    return { photos };
  });
}

export function photoUrl(id: string, size: ImageSize): string {
  return `/api/images/${id}/${size}`;
}

function startLoad(id: string, size: ImageSize) {
  const key = imageKey(id, size);
  images.set(key, 'loading');
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    const meta = photoStore.getState().photos[id];
    images.set(key, {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      sourceWidth: meta?.width,
      sourceHeight: meta?.height,
    });
    photoStore.setState((s) => ({ imagesVersion: s.imagesVersion + 1 }));
  };
  img.onerror = () => {
    images.set(key, 'failed');
    // The server may only have been busy or away: try again in a few seconds, a few times, then give up.
    const tries = (retries.get(key) ?? 0) + 1;
    retries.set(key, tries);
    if (tries <= 3)
      setTimeout(() => {
        images.delete(key);
        photoStore.setState((s) => ({ imagesVersion: s.imagesVersion + 1 }));
      }, 4000 * tries);
    photoStore.setState((s) => ({ imagesVersion: s.imagesVersion + 1 }));
  };
  img.src = photoUrl(id, size);
}

/** The assets for drawing a page in the browser. Missing pictures start loading and the page draws again later. */
export const browserAssets: Assets = {
  fonts: fontLibrary,
  createPath: (svg) => new Path2D(svg),
  getImage(id, size) {
    const key = imageKey(id, size);
    const have = images.get(key);
    if (have === undefined) startLoad(id, size);
    return typeof have === 'object' ? have : undefined;
  },
};

const libraryLoads = new Map<string, Promise<LibraryPhoto[]>>();

/** Reads the whole library. Calls made while one is already running share it, so opening a screen reads it once. */
export function loadLibrary(opts: { bin?: boolean } = {}): Promise<LibraryPhoto[]> {
  const k = opts.bin ? 'bin' : 'all';
  const running = libraryLoads.get(k);
  if (running) return running;
  const p = readLibrary(opts).finally(() => libraryLoads.delete(k));
  libraryLoads.set(k, p);
  return p;
}

async function readLibrary(opts: { bin?: boolean }): Promise<LibraryPhoto[]> {
  const all: LibraryPhoto[] = [];
  let cursor: string | null = null;
  for (let guard = 0; guard < 100; guard++) {
    const q = new URLSearchParams({ limit: '200' });
    if (cursor) q.set('cursor', cursor);
    if (opts.bin) q.set('bin', '1');
    const res = await api(`/api/images?${q}`);
    if (!res.ok) throw new Error("The photo library couldn't be loaded.");
    const page = (await res.json()) as { items: LibraryPhoto[]; next: string | null };
    all.push(...page.items);
    if (!page.next) break;
    cursor = page.next;
  }
  if (!opts.bin) rememberPhotos(all);
  return all;
}
