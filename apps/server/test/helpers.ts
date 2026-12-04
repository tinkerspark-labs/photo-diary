import sharp from 'sharp';
import {
  OFFICEWORKS_BOUND,
  buildPages,
  pageBoxes,
  type DiaryDoc,
  type PageRef,
  type PrintProfile,
} from '@photo-diary/renderer';
import { demoImageBytes } from '../src/dev/demoImages.js';
import { ServerAssets } from '../src/export/pdf.js';
import { renderPages } from '../src/export/pipeline.js';
import { loadPresetFonts } from '../src/fonts/library.js';

export const assets = () => new ServerAssets(loadPresetFonts());

/** A profile at a lower dpi so tests are quick. Sizes in mm and the page boxes don't change. */
export const quick = (dpi: number): PrintProfile => ({ ...OFFICEWORKS_BOUND, dpi });

export async function renderOne(
  doc: DiaryDoc,
  ref: PageRef,
  dpi: number,
  a = assets(),
): Promise<Buffer> {
  for await (const r of renderPages(
    doc,
    [ref],
    quick(dpi),
    a,
    (id) => demoImageBytes(id),
    'png',
    dpi,
  ))
    return r.data;
  throw new Error('nothing rendered');
}

export const find = (doc: DiaryDoc, kind: string, week?: number, half?: number): PageRef =>
  buildPages(doc).inside.find(
    (p) =>
      p.page.kind === kind &&
      (week === undefined || ('week' in p.page && p.page.week === week)) &&
      (half === undefined || ('half' in p.page && p.page.half === half)),
  )!;

/** Number of pixels that aren't pure white outside the safe box (1 px of slack for anti-aliasing at the box edge). */
export async function nonWhiteOutsideSafe(
  png: Buffer,
  doc: DiaryDoc,
  ref: PageRef,
  dpi: number,
): Promise<number> {
  const { safe } = pageBoxes(OFFICEWORKS_BOUND, doc.orientation, ref.side);
  const ppm = dpi / 25.4;
  const x0 = Math.floor(safe.x * ppm) - 1;
  const x1 = Math.ceil((safe.x + safe.w) * ppm) + 1;
  const y0 = Math.floor(safe.y * ppm) - 1;
  const y1 = Math.ceil((safe.y + safe.h) * ppm) + 1;
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let bad = 0;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (x >= x0 && x < x1 && y >= y0 && y < y1) continue;
      const i = (y * info.width + x) * 3;
      if (data[i] !== 255 || data[i + 1] !== 255 || data[i + 2] !== 255) bad++;
    }
  }
  return bad;
}

/** Non-white pixels inside the binding margin strip (1 px of slack where the strip meets the page). */
export async function nonWhiteInBindingMargin(
  png: Buffer,
  doc: DiaryDoc,
  ref: PageRef,
  dpi: number,
): Promise<number> {
  const { binding } = pageBoxes(OFFICEWORKS_BOUND, doc.orientation, ref.side);
  const ppm = dpi / 25.4;
  const x0 = Math.ceil(binding.x * ppm) + (binding.x === 0 ? 0 : 1);
  const x1 = Math.floor((binding.x + binding.w) * ppm) - (binding.x === 0 ? 1 : 0);
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let bad = 0;
  for (let y = 0; y < info.height; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * info.width + x) * 3;
      if (data[i] !== 255 || data[i + 1] !== 255 || data[i + 2] !== 255) bad++;
    }
  }
  return bad;
}

/** A pixel of a rendered page as RGB, at a position in mm from the top-left of the page. */
export async function pixelsAt(
  png: Buffer,
  dpi: number,
  points: [number, number][],
): Promise<[number, number, number][]> {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const ppm = dpi / 25.4;
  return points.map(([xmm, ymm]) => {
    const x = Math.min(info.width - 1, Math.max(0, Math.floor(xmm * ppm)));
    const y = Math.min(info.height - 1, Math.max(0, Math.floor(ymm * ppm)));
    const i = (y * info.width + x) * 3;
    return [data[i]!, data[i + 1]!, data[i + 2]!];
  });
}
export const isWhite = (p: readonly number[]) => p[0] === 255 && p[1] === 255 && p[2] === 255;
