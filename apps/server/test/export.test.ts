import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  MissingFontError,
  FontLibrary,
  PT_PER_MM,
  buildDemoDoc,
  buildPages,
  pageImageIds,
} from '@photo-diary/renderer';
import { demoImageBytes } from '../src/dev/demoImages.js';
import { ServerAssets } from '../src/export/pdf.js';
import { exportPdf, renderPages } from '../src/export/pipeline.js';
import { assets, find, quick, renderOne } from './helpers.js';

const mm = (pt: number) => pt / PT_PER_MM;
const load = (id: string) => demoImageBytes(id);

async function checkPdf(
  bytes: Uint8Array,
  count: number,
  w: number,
  h: number,
): Promise<PDFDocument> {
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPageCount()).toBe(count);
  for (const page of pdf.getPages()) {
    expect(mm(page.getWidth())).toBeCloseTo(w, 1);
    expect(mm(page.getHeight())).toBeCloseTo(h, 1);
    for (const box of [page.getMediaBox(), page.getTrimBox(), page.getBleedBox()]) {
      expect(Math.abs(mm(box.width) - w)).toBeLessThan(0.1);
      expect(Math.abs(mm(box.height) - h)).toBeLessThan(0.1);
    }
  }
  return pdf;
}

describe('PDF page counts and sizes (every page is A5 in its orientation)', () => {
  // A low dpi keeps the test quick; the sizes in mm and the PDF boxes don't depend on it.
  for (const orientation of ['portrait', 'landscape'] as const) {
    const [w, h] = orientation === 'portrait' ? [148, 210] : [210, 148];
    it(`${orientation}, combined: 116 pages`, async () => {
      const doc = buildDemoDoc({ orientation, coverMode: 'combined' });
      const out = await exportPdf(doc, buildPages(doc).inside, quick(40), assets(), load, 'test');
      expect(out.pages).toBe(116);
      await checkPdf(out.pdf, 116, w, h);
    }, 120_000);
    it(`${orientation}, separate: 114 inside pages and a 2-page cover file`, async () => {
      const doc = buildDemoDoc({ orientation, coverMode: 'separate' });
      const book = buildPages(doc);
      const inside = await exportPdf(doc, book.inside, quick(40), assets(), load, 'inside');
      const cover = await exportPdf(doc, book.cover, quick(40), assets(), load, 'cover');
      await checkPdf(inside.pdf, 114, w, h);
      await checkPdf(cover.pdf, 2, w, h);
    }, 120_000);
  }
  it('reports progress once per page and collects warnings without repeats', async () => {
    const doc = buildDemoDoc();
    const refs = buildPages(doc).inside.slice(5, 11);
    const seen: number[] = [];
    const out = await exportPdf(doc, refs, quick(40), assets(), load, 'x', (done, total) => {
      expect(total).toBe(6);
      seen.push(done);
    });
    expect(seen).toEqual([1, 2, 3, 4, 5, 6]);
    expect(new Set(out.warnings.map((w) => w.message)).size).toBe(out.warnings.length);
  });
  it('a missing font stops the export with a plain-English error', async () => {
    const doc = buildDemoDoc();
    await expect(
      exportPdf(
        doc,
        [find(doc, 'week-planner', 1)],
        quick(40),
        new ServerAssets(new FontLibrary()),
        load,
        'x',
      ),
    ).rejects.toThrow(MissingFontError);
  });
});

describe('one page at a time (Phase 0 lesson)', () => {
  it('draws a photo straight after the decode is awaited (never a blank page)', async () => {
    const doc = buildDemoDoc();
    const png = await renderOne(doc, find(doc, 'week-photo', 1), 60);
    const stats = await sharp(png).stats();
    expect(stats.channels[0]!.stdev).toBeGreaterThan(20);
  });
  it('holds only the images the current page needs and lets them go afterwards', async () => {
    const doc = buildDemoDoc();
    const a = assets();
    const refs = buildPages(doc).inside.slice(0, 16);
    const loadedIds: string[] = [];
    let peak = 0;
    for await (const page of renderPages(
      doc,
      refs,
      quick(40),
      a,
      async (id) => {
        loadedIds.push(id);
        return demoImageBytes(id);
      },
      'jpeg',
      40,
    )) {
      peak = Math.max(peak, a.loaded);
      expect(a.loaded).toBeLessThanOrEqual(pageImageIds(page.ref, doc).length);
    }
    expect(a.loaded).toBe(0);
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThanOrEqual(2);
    // The cover photo, and the photo for each of the week pages, are each loaded for their own page.
    expect(loadedIds.length).toBeGreaterThanOrEqual(5);
  });
  it('releases earlier images when a later one fails to load', async () => {
    const doc = buildDemoDoc();
    const week = doc.weeks[4]!;
    doc.weeks[4] = {
      ...week,
      days: {
        0: {
          text: 'x',
          stickers: [
            { id: 'a', imageId: 'demo-sticker' },
            { id: 'b', imageId: 'demo-photo-2' },
          ],
        },
      },
    };
    const a = assets();
    const run = async () => {
      for await (const _ of renderPages(
        doc,
        [find(doc, 'week-planner', 4)],
        quick(40),
        a,
        async (id) => {
          if (id === 'demo-photo-2') throw new Error('the file is missing');
          return demoImageBytes(id);
        },
        'jpeg',
        40,
      ))
        void _;
    };
    await expect(run()).rejects.toThrow('the file is missing');
    expect(a.loaded).toBe(0);
  });
  it('a failed page does not spoil the next one on the shared canvas', async () => {
    const doc = buildDemoDoc();
    const ref = find(doc, 'week-planner', 2);
    const good = await renderOne(doc, ref, 50);
    await expect(renderOne(doc, ref, 50, new ServerAssets(new FontLibrary()))).rejects.toThrow(
      MissingFontError,
    );
    expect(Buffer.compare(await renderOne(doc, ref, 50), good)).toBe(0);
  });
  it('lets the event loop breathe between pages, so native memory can be freed', async () => {
    const doc = buildDemoDoc();
    let ticks = 0;
    const timer = setInterval(() => ticks++, 1);
    const refs = buildPages(doc).inside.slice(5, 45);
    for await (const _ of renderPages(doc, refs, quick(40), assets(), load, 'jpeg', 40)) void _;
    clearInterval(timer);
    expect(ticks).toBeGreaterThan(5);
  });
  it('renders the same pixels whether images were cached or loaded fresh', async () => {
    const doc = buildDemoDoc();
    const ref = find(doc, 'week-photo', 3);
    const one = await renderOne(doc, ref, 50);
    const two = await renderOne(doc, ref, 50);
    expect(Buffer.compare(one, two)).toBe(0);
  });
});
