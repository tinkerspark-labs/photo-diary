import fs from 'node:fs/promises';
import path from 'node:path';

export interface FontRequest {
  family: string;
  weights: number[];
  italic?: boolean;
}

/**
 * Downloads static TTFs from Google's public CSS endpoint (no API key) into
 * `<dataDir>/fonts/<family>/`. Phase 1 draws text from glyph outlines through the shared font
 * engine, so nothing is registered with the canvas; the host reads these files into a
 * FontLibrary. The key-based catalogue arrives in Phase 5. A plain curl User-Agent makes Google
 * answer with TTF urls.
 */
export async function ensureFont(
  dataDir: string,
  req: FontRequest,
  fetchFn: typeof fetch = fetch,
): Promise<string[]> {
  if (!/^[A-Za-z0-9][A-Za-z0-9 ]{0,60}$/.test(req.family)) {
    throw new Error(`"${req.family}" is not a valid font name.`);
  }
  const dir = path.join(dataDir, 'fonts', req.family.replace(/\s+/g, '-'));
  await fs.mkdir(dir, { recursive: true });
  const variants = req.weights.map((w) => ({ w, i: false }));
  if (req.italic) variants.push({ w: 400, i: true });
  const files: string[] = [];

  const missing = [];
  for (const v of variants) {
    const file = path.join(dir, `${v.i ? 'italic' : 'normal'}-${v.w}.ttf`);
    files.push(file);
    if (!(await exists(file))) missing.push({ ...v, file });
  }

  if (missing.length) {
    const spec = variants
      .map((v) => `${v.i ? 1 : 0},${v.w}`)
      .sort()
      .join(';');
    const url = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(req.family).replace(/%20/g, '+')}:ital,wght@${spec}`;
    const css = await (await fetchOk(url, { headers: { 'User-Agent': 'curl/8' } }, fetchFn)).text();
    const blocks = css.split('@font-face').slice(1);
    for (const m of missing) {
      const block = blocks.find(
        (b) =>
          b.includes(`font-weight: ${m.w};`) &&
          b.includes(`font-style: ${m.i ? 'italic' : 'normal'};`),
      );
      const src = block?.match(/url\((https:[^)]+\.ttf)\)/)?.[1];
      if (!src)
        throw new Error(`Font "${req.family}" ${m.w}${m.i ? ' italic' : ''} was not found.`);
      const bytes = Buffer.from(await (await fetchOk(src, undefined, fetchFn)).arrayBuffer());
      // Written beside, then moved into place, so a stop half way never leaves a broken font that counts as there.
      await fs.writeFile(`${m.file}.part`, bytes);
      await fs.rename(`${m.file}.part`, m.file);
    }
  }

  return files;
}

async function fetchOk(
  url: string,
  init: RequestInit | undefined,
  fetchFn: typeof fetch,
): Promise<Response> {
  const res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Font download failed (${res.status}) for ${url}`);
  return res;
}

async function exists(p: string): Promise<boolean> {
  return fs.access(p).then(
    () => true,
    () => false,
  );
}
