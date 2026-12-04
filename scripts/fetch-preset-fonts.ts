/**
 * One-off: downloads the static TTFs the M1 presets use (and their OFL licences) into
 * packages/renderer/fonts, and writes manifest.json recording where each came from.
 * Run:  npx tsx scripts/fetch-preset-fonts.ts
 * The files are committed, so tests and the Docker image never depend on Google being up.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

interface Want {
  family: string;
  dir: string; // folder in github.com/google/fonts/ofl
  variants: { weight: number; italic?: boolean }[];
}

const WANT: Want[] = [
  {
    family: 'Playfair Display',
    dir: 'playfairdisplay',
    variants: [{ weight: 400 }, { weight: 600 }, { weight: 700 }, { weight: 400, italic: true }],
  },
  {
    family: 'Source Sans 3',
    dir: 'sourcesans3',
    variants: [{ weight: 400 }, { weight: 600 }, { weight: 400, italic: true }],
  },
  {
    family: 'Lora',
    dir: 'lora',
    variants: [{ weight: 400 }, { weight: 700 }, { weight: 400, italic: true }],
  },
  {
    family: 'Lato',
    dir: 'lato',
    variants: [{ weight: 400 }, { weight: 700 }, { weight: 400, italic: true }],
  },
  { family: 'Caveat', dir: 'caveat', variants: [{ weight: 400 }, { weight: 700 }] },
  {
    family: 'Cormorant Garamond',
    dir: 'cormorantgaramond',
    variants: [{ weight: 500 }, { weight: 700 }, { weight: 500, italic: true }],
  },
  {
    family: 'Nunito',
    dir: 'nunito',
    variants: [{ weight: 400 }, { weight: 700 }, { weight: 400, italic: true }],
  },
  { family: 'Inter', dir: 'inter', variants: [{ weight: 400 }, { weight: 600 }, { weight: 700 }] },
];

const root = path.resolve(import.meta.dirname, '../packages/renderer/fonts');
const manifest: Record<string, unknown>[] = [];

async function get(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  return res;
}

for (const w of WANT) {
  const dir = path.join(root, w.family.replace(/\s+/g, ''));
  await fs.mkdir(dir, { recursive: true });
  const spec = w.variants
    .map((v) => `${v.italic ? 1 : 0},${v.weight}`)
    .sort()
    .join(';');
  const css = await (
    await get(
      `https://fonts.googleapis.com/css2?family=${w.family.replace(/ /g, '+')}:ital,wght@${spec}`,
      {
        headers: { 'User-Agent': 'curl/8' },
      },
    )
  ).text();
  const blocks = css.split('@font-face').slice(1);
  for (const v of w.variants) {
    const block = blocks.find(
      (b) =>
        b.includes(`font-weight: ${v.weight};`) &&
        b.includes(`font-style: ${v.italic ? 'italic' : 'normal'};`),
    );
    const url = block?.match(/url\((https:[^)]+\.ttf)\)/)?.[1];
    if (!url) throw new Error(`No TTF for ${w.family} ${v.weight}${v.italic ? ' italic' : ''}`);
    const file = `${v.italic ? 'italic' : 'normal'}-${v.weight}.ttf`;
    await fs.writeFile(path.join(dir, file), Buffer.from(await (await get(url)).arrayBuffer()));
    manifest.push({
      family: w.family,
      file: `${w.family.replace(/\s+/g, '')}/${file}`,
      source: url,
    });
  }
  await fs.writeFile(
    path.join(dir, 'OFL.txt'),
    await (
      await get(`https://raw.githubusercontent.com/google/fonts/main/ofl/${w.dir}/OFL.txt`)
    ).text(),
  );
  console.log('fetched', w.family);
}
await fs.writeFile(
  path.join(root, 'manifest.json'),
  JSON.stringify({ fetchedOn: new Date().toISOString().slice(0, 10), fonts: manifest }, null, 2) +
    '\n',
);
