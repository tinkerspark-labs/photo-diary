import fs from 'node:fs/promises';
import path from 'node:path';
import { type FontLibrary, type FontOverrides } from '@photo-diary/renderer';
import { ensureFont } from './cache.js';

export const FAMILY_RE = /^[A-Za-z0-9][A-Za-z0-9 ]{0,60}$/;
const FILE_RE = /^(normal|italic)-(\d{3})\.ttf$/;

/** The folder a family's files are kept in, inside /data/fonts. */
export const familyFolder = (dataDir: string, family: string) =>
  path.join(dataDir, 'fonts', family.replace(/\s+/g, '-'));

export interface FamilyFile {
  weight: number;
  italic: boolean;
  file: string;
}

/** Plain words for her: a font that can't be had. */
export class FontUnavailableError extends Error {
  constructor(family: string) {
    super(
      `The font "${family}" couldn't be downloaded. The diary needs to reach the internet once for each new font; try again when it can, or choose a different font in the diary settings.`,
    );
    this.name = 'FontUnavailableError';
  }
}

async function listFiles(dir: string): Promise<FamilyFile[]> {
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  return names
    .flatMap((file) => {
      const m = FILE_RE.exec(file);
      return m ? [{ weight: Number(m[2]), italic: m[1] === 'italic', file }] : [];
    })
    .sort((a, b) => a.weight - b.weight || Number(a.italic) - Number(b.italic));
}

const inflight = new Map<string, Promise<FamilyFile[]>>();

/**
 * Makes sure a family's regular and bold faces (and a regular italic, where there is one) are in /data/fonts,
 * downloading them the first time (G-15: only this server talks to Google, never the browser). A family with no
 * bold keeps just its regular face. Several callers asking for one family share a single download.
 */
export function ensureFamily(
  dataDir: string,
  family: string,
  fetchFn?: typeof fetch,
): Promise<FamilyFile[]> {
  if (!FAMILY_RE.test(family)) return Promise.reject(new FontUnavailableError(family));
  const running = inflight.get(family);
  if (running) return running;
  const p = (async () => {
    const dir = familyFolder(dataDir, family);
    const have = await listFiles(dir);
    if (have.some((f) => f.weight === 400 && !f.italic)) return have;
    const tries = [
      { weights: [400, 700], italic: true },
      { weights: [400, 700], italic: false },
      { weights: [400], italic: false },
    ];
    for (const t of tries) {
      try {
        await ensureFont(dataDir, { family, ...t }, fetchFn);
        return await listFiles(dir);
      } catch (e) {
        // Only a face that Google doesn't offer (an answer of 400 or 404, or "not found") is a reason to ask for
        // less. A dropped connection is not: taking just the regular face then would leave bold and italic
        // missing for good.
        if (!/\((400|404)\)|was not found/.test((e as Error).message)) break;
      }
    }
    throw new FontUnavailableError(family);
  })().finally(() => inflight.delete(family));
  inflight.set(family, p);
  return p;
}

/**
 * Puts the fonts a diary's overrides name into `lib`, downloading any that aren't there yet. The preset fonts are
 * already in the library. Used before an export, so the file is made with the same fonts the preview showed.
 */
export async function loadOverrideFonts(
  dataDir: string,
  overrides: FontOverrides | undefined,
  lib: FontLibrary,
  fetchFn?: typeof fetch,
): Promise<void> {
  const families = new Set(Object.values(overrides ?? {}).map((f) => f.family));
  for (const family of families) {
    if (lib.has(family)) continue;
    const files = await ensureFamily(dataDir, family, fetchFn);
    const dir = familyFolder(dataDir, family);
    for (const f of files)
      lib.add(family, f.weight, f.italic, await fs.readFile(path.join(dir, f.file)));
  }
}
