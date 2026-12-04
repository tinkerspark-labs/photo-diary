import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { PT_PER_MM, buildDemoDoc, buildProofPages, getPreset } from '@photo-diary/renderer';
import { demoImageBytes } from '../src/dev/demoImages.js';
import { stripIccProfile, toCmykJpeg } from '../src/export/cmyk.js';
import { PdfBuilder } from '../src/export/pdf.js';
import { renderPages } from '../src/export/pipeline.js';
import { assets, quick } from './helpers.js';

const solid = (r: number, g: number, b: number, size = 64) =>
  sharp({ create: { width: size, height: size, channels: 3, background: { r, g, b } } })
    .png()
    .toBuffer();
const cmykPercent = async (jpeg: Buffer) => {
  const raw = await sharp(jpeg).toColourspace('cmyk').raw().toBuffer();
  return [0, 1, 2, 3].map((i) => Math.round(raw[i]! / 2.55));
};

describe('CMYK spike (decision D5: RGB stays the default)', () => {
  it('converts a page to a four-channel CMYK JPEG', async () => {
    const jpeg = await toCmykJpeg(await solid(220, 30, 30));
    const m = await sharp(jpeg).metadata();
    expect(m.format).toBe('jpeg');
    expect(m.space).toBe('cmyk');
    expect(m.channels).toBe(4);
  });
  it('keeps white as no ink at all, so the margins print nothing', async () => {
    expect(await cmykPercent(await toCmykJpeg(await solid(255, 255, 255)))).toEqual([0, 0, 0, 0]);
  });
  it('turns red into magenta and yellow ink, not cyan (the right way round)', async () => {
    const [c, m, y] = await cmykPercent(await toCmykJpeg(await solid(220, 30, 30)));
    expect(c).toBeLessThan(10);
    expect(m).toBeGreaterThan(80);
    expect(y).toBeGreaterThan(80);
  });
  it('comes back to nearly the same RGB when decoded', async () => {
    for (const rgb of [
      [220, 30, 30],
      [200, 200, 200],
      [143, 106, 28],
      [224, 172, 140],
    ] as const) {
      const back = await sharp(await toCmykJpeg(await solid(rgb[0], rgb[1], rgb[2])))
        .toColourspace('srgb')
        .raw()
        .toBuffer();
      rgb.forEach((v, i) => expect(Math.abs(back[i]! - v), `${rgb} channel ${i}`).toBeLessThan(26));
    }
  });
  it('loses the most saturated blues, which CMYK ink cannot reproduce (a gamut limit to look for on the proof)', async () => {
    const back = await sharp(await toCmykJpeg(await solid(30, 60, 220)))
      .toColourspace('srgb')
      .raw()
      .toBuffer();
    expect(back[2]!).toBeLessThan(160); // much duller than the 220 we asked for
    expect(back[2]!).toBeGreaterThan(back[0]!); // but still blue
  });
  it('drops the 0.9 MB colour profile from every page', async () => {
    const withProfile = await sharp(await solid(10, 120, 200, 200))
      .withIccProfile('cmyk')
      .jpeg()
      .toBuffer();
    expect(withProfile.length).toBeGreaterThan(500_000);
    const stripped = stripIccProfile(withProfile);
    expect(stripped.length).toBeLessThan(withProfile.length - 500_000);
    expect((await sharp(stripped).metadata()).icc).toBeUndefined();
    // Same picture: the picture data wasn't touched.
    expect(
      Buffer.compare(
        await sharp(stripped).raw().toBuffer(),
        await sharp(withProfile).raw().toBuffer(),
      ),
    ).toBe(0);
    expect(() => stripIccProfile(Buffer.from('not a jpeg'))).toThrow('This is not a JPEG.');
    expect((await toCmykJpeg(await solid(10, 120, 200, 200))).length).toBeLessThan(100_000);
  });
});

describe('the demo proof, RGB and CMYK (8 pages, portrait, with the print-check spread)', () => {
  const build = async (cmyk: boolean) => {
    const doc = buildDemoDoc({ theme: getPreset('classic') });
    const refs = buildProofPages({
      year: doc.year,
      startMonth: 1,
      coverMode: 'combined',
      notesPages: 4,
      pages: 8,
      weeks: [1, 2],
      printCheck: true,
    });
    const builder = await PdfBuilder.create(doc, quick(40), 'test');
    for await (const p of renderPages(
      doc,
      refs,
      quick(40),
      assets(),
      (id) => demoImageBytes(id),
      cmyk ? 'png' : 'jpeg',
      40,
    )) {
      await builder.addJpegPage(cmyk ? await toCmykJpeg(p.data) : p.data, p.ref.side);
    }
    return { bytes: await builder.save(), refs };
  };
  for (const cmyk of [false, true]) {
    it(`${cmyk ? 'CMYK' : 'RGB'}: 8 A5 pages with the print-check pages in the right places`, async () => {
      const { bytes, refs } = await build(cmyk);
      expect(refs.map((r) => r.page.kind)).toEqual([
        'cover',
        'week-photo',
        'week-planner',
        'week-photo',
        'week-planner',
        'print-check',
        'print-check',
        'back',
      ]);
      const pdf = await PDFDocument.load(bytes);
      expect(pdf.getPageCount()).toBe(8);
      for (const page of pdf.getPages()) {
        expect(page.getWidth() / PT_PER_MM).toBeCloseTo(148, 1);
        expect(page.getHeight() / PT_PER_MM).toBeCloseTo(210, 1);
      }
      const text = Buffer.from(bytes).toString('latin1');
      const images = text.match(/\/ColorSpace \/Device(CMYK|RGB)/g) ?? [];
      expect(images).toHaveLength(8);
      expect(images.every((i) => i.endsWith(cmyk ? 'CMYK' : 'RGB'))).toBe(true);
      // CMYK JPEGs in a PDF are stored inverted, so the page image must be flipped back with a Decode array.
      expect(/\/Decode \[ ?1 0 1 0 1 0 1 0 ?\]/.test(text)).toBe(cmyk);
    });
  }
});
