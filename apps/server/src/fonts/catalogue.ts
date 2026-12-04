import fs from 'node:fs/promises';
import path from 'node:path';
import { BUNDLED_FONTS } from './bundled.js';

export type FontCategory = 'sans-serif' | 'serif' | 'display' | 'handwriting' | 'monospace';
export const FONT_CATEGORIES: FontCategory[] = [
  'sans-serif',
  'serif',
  'display',
  'handwriting',
  'monospace',
];

export interface CatalogueFont {
  family: string;
  category: FontCategory;
}

export interface Catalogue {
  /** `google` is the full list from the Google Fonts API; `bundled` is the built-in list of about 80. */
  source: 'google' | 'bundled';
  fonts: CatalogueFont[];
}

export const CATALOGUE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const RETRY_AFTER_MS = 5 * 60 * 1000;
const lastFailure = new Map<string, number>();

interface Cached {
  fetchedAt: number;
  fonts: CatalogueFont[];
}

/**
 * The fonts the picker offers. With a Google Fonts API key the full list is fetched, kept in /data/fonts and
 * refreshed weekly; with no key, or when it can't be fetched and nothing is kept, the built-in list is used.
 * Only names are kept here: the font files themselves are downloaded when one is picked (cache.ts).
 */
export async function loadCatalogue(
  dataDir: string,
  o: { apiKey?: string; fetchFn?: typeof fetch; now?: () => number } = {},
): Promise<Catalogue> {
  if (!o.apiKey) return { source: 'bundled', fonts: BUNDLED_FONTS };
  const now = (o.now ?? Date.now)();
  const file = path.join(dataDir, 'fonts', 'catalogue.json');
  const kept = await fs.readFile(file, 'utf8').then(
    (t) => {
      try {
        const c = JSON.parse(t) as Cached;
        return Array.isArray(c.fonts) && typeof c.fetchedAt === 'number' ? c : undefined;
      } catch {
        return undefined; // a half-written file is the same as none
      }
    },
    () => undefined,
  );
  if (kept && now - kept.fetchedAt < CATALOGUE_MAX_AGE_MS)
    return { source: 'google', fonts: kept.fonts };
  // A refresh that just failed isn't tried again for a few minutes, so a search never waits on a dead connection.
  const failed = lastFailure.get(dataDir);
  if (failed !== undefined && now - failed < RETRY_AFTER_MS)
    return kept
      ? { source: 'google', fonts: kept.fonts }
      : { source: 'bundled', fonts: BUNDLED_FONTS };
  try {
    const res = await (o.fetchFn ?? fetch)(
      `https://www.googleapis.com/webfonts/v1/webfonts?sort=popularity&key=${encodeURIComponent(o.apiKey)}`,
      { signal: AbortSignal.timeout(20_000) },
    );
    if (!res.ok) throw new Error(`Google Fonts answered ${res.status}`);
    const body = (await res.json()) as { items?: { family: string; category: string }[] };
    const fonts = (body.items ?? [])
      .filter(
        (i) =>
          /^[A-Za-z0-9][A-Za-z0-9 ]{0,60}$/.test(i.family) &&
          (FONT_CATEGORIES as string[]).includes(i.category),
      )
      .map((i) => ({ family: i.family, category: i.category as FontCategory }));
    if (fonts.length === 0) throw new Error('Google Fonts sent an empty list');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(`${file}.part`, JSON.stringify({ fetchedAt: now, fonts } satisfies Cached));
    await fs.rename(`${file}.part`, file);
    lastFailure.delete(dataDir);
    return { source: 'google', fonts };
  } catch {
    lastFailure.set(dataDir, now);
    // Offline or the key was refused: keep using what we had, else the built-in list.
    return kept
      ? { source: 'google', fonts: kept.fonts }
      : { source: 'bundled', fonts: BUNDLED_FONTS };
  }
}

/** Names that contain the search words (names that start with them first), optionally one category. */
export function searchCatalogue(
  fonts: CatalogueFont[],
  q: string,
  category?: string,
  limit = 60,
): CatalogueFont[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = fonts.filter(
    (f) =>
      (!category || f.category === category) &&
      words.every((w) => f.family.toLowerCase().includes(w)),
  );
  const first = q.trim().toLowerCase();
  hits.sort(
    (a, b) =>
      Number(b.family.toLowerCase().startsWith(first)) -
      Number(a.family.toLowerCase().startsWith(first)),
  );
  return hits.slice(0, limit);
}
