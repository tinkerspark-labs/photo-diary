/**
 * Fetches the preset fonts for the looks into packages/renderer/fonts (run by hand on the laptop, then the files are
 * committed). Fonts come from Google's public CSS (static TTFs, one per weight) and each family's licence from the
 * google/fonts repository. Nothing here runs on the NAS or in the browser (G-15).
 *
 *   npx tsx apps/server/scripts/fetch-preset-fonts.ts
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureFont } from '../src/fonts/cache.js';

interface Want {
  family: string;
  weights: number[];
  /** Licence folder in google/fonts, when it isn't the lower-cased family name. */
  licence?: string;
}

const WANT: Want[] = [
  { family: 'DM Serif Display', weights: [400], licence: 'ofl/dmserifdisplay' },
  { family: 'Karla', weights: [400, 700] },
  { family: 'Fraunces', weights: [700] },
  { family: 'Work Sans', weights: [400, 600] },
  { family: 'Patrick Hand', weights: [400] },
  { family: 'Libre Baskerville', weights: [400, 700] },
  { family: 'Mulish', weights: [400, 700] },
  { family: 'Josefin Sans', weights: [400, 600] },
  { family: 'Quicksand', weights: [500, 700] },
  { family: 'Space Grotesk', weights: [700] },
  { family: 'IBM Plex Sans', weights: [400, 600], licence: 'ofl/ibmplexsans' },
  { family: 'Kalam', weights: [400, 700] },
  { family: 'Old Standard TT', weights: [400, 700], licence: 'ofl/oldstandardtt' },
  { family: 'EB Garamond', weights: [400, 600], licence: 'ofl/ebgaramond' },
  { family: 'Shadows Into Light', weights: [400], licence: 'ofl/shadowsintolight' },
  { family: 'Marcellus', weights: [400] },
  { family: 'Raleway', weights: [400, 700] },
  { family: 'Cormorant SC', weights: [700], licence: 'ofl/cormorantsc' },
  { family: 'Abril Fatface', weights: [400], licence: 'ofl/abrilfatface' },
  { family: 'Poppins', weights: [400, 600] },
  { family: 'Bodoni Moda', weights: [700], licence: 'ofl/bodonimoda' },
  { family: 'Manrope', weights: [400, 700] },
  { family: 'Fredoka', weights: [600] },
  { family: 'Indie Flower', weights: [400], licence: 'ofl/indieflower' },
  { family: 'Archivo Black', weights: [400], licence: 'ofl/archivoblack' },
  { family: 'Archivo', weights: [400, 700] },
];

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '../../../packages/renderer/fonts');
const dirName = (family: string) => family.replace(/\s+/g, '');

async function fetchOrNull(url: string): Promise<string | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  return res.ok ? res.text() : null;
}

const manifestPath = path.join(out, 'manifest.json');
const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as {
  fetchedOn?: string;
  fonts: { family: string; file: string; source?: string }[];
};
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'preset-fonts-'));

for (const w of WANT) {
  if (manifest.fonts.some((f) => f.family === w.family)) {
    console.log(`${w.family}: already there`);
    continue;
  }
  let files: string[];
  let italic = true;
  try {
    files = await ensureFont(tmp, { family: w.family, weights: w.weights, italic: true });
  } catch {
    italic = false;
    files = await ensureFont(tmp, { family: w.family, weights: w.weights });
  }
  const dir = path.join(out, dirName(w.family));
  await fs.mkdir(dir, { recursive: true });
  for (const f of files) {
    const base = path.basename(f);
    await fs.copyFile(f, path.join(dir, base));
    manifest.fonts.push({
      family: w.family,
      file: `${dirName(w.family)}/${base}`,
      source: `https://fonts.google.com/specimen/${w.family.replace(/\s+/g, '+')}`,
    });
  }
  const folder = w.licence ?? `ofl/${w.family.toLowerCase().replace(/\s+/g, '')}`;
  const licence = await fetchOrNull(
    `https://raw.githubusercontent.com/google/fonts/main/${folder}/OFL.txt`,
  );
  if (licence) await fs.writeFile(path.join(dir, 'OFL.txt'), licence);
  else console.warn(`  ${w.family}: no OFL.txt found at ${folder}; add it by hand`);
  console.log(`${w.family}: ${files.length} files${italic ? ' (with italic)' : ''}`);
}
manifest.fetchedOn = new Date().toISOString().slice(0, 10);
await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
await fs.rm(tmp, { recursive: true, force: true });
