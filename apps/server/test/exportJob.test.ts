import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PT_PER_MM, buildDemoDoc, type DiaryDoc } from '@photo-diary/renderer';
import { demoImageBytes } from '../src/dev/demoImages.js';
import { ExportError, planExport, runExportJob, type ExportRequest } from '../src/export/job.js';
import { assets, quick } from './helpers.js';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-export-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const mm = (pt: number) => pt / PT_PER_MM;
const run = (
  doc: DiaryDoc,
  request: ExportRequest,
  profile = quick(40),
  progress?: (d: number, t: number) => void,
) =>
  runExportJob({
    doc,
    request,
    profile,
    assets: assets(),
    loadBytes: async (id) => demoImageBytes(id),
    outFile: path.join(dir, 'out.pdf'),
    onProgress: progress,
  });
const pagesOf = async (file: string) => (await PDFDocument.load(fs.readFileSync(file))).getPages();

describe('what each export makes and what it is called', () => {
  const doc = buildDemoDoc({ coverMode: 'combined' });
  const sep = buildDemoDoc({ coverMode: 'separate' });

  it('a full diary is 116 pages when the cover is inside, 114 plus a 2-page cover file when it is separate', () => {
    expect(planExport(doc, { kind: 'full' }).refs).toHaveLength(116);
    expect(planExport(sep, { kind: 'full' }).refs).toHaveLength(114);
    expect(planExport(sep, { kind: 'cover' }).refs).toHaveLength(2);
  });

  it('names the files by year, and by the two years for a diary that starts mid-year', () => {
    expect(planExport(doc, { kind: 'full' }).fileName).toBe('Photo-Diary-2027.pdf');
    expect(planExport(sep, { kind: 'full' }).fileName).toBe('Photo-Diary-2027-Inside.pdf');
    expect(planExport(sep, { kind: 'cover' }).fileName).toBe('Photo-Diary-2027-Cover.pdf');
    expect(planExport(doc, { kind: 'proof', proofPages: 4, proofWeeks: [1] }).fileName).toBe(
      'Photo-Diary-2027-Proof.pdf',
    );
    const july = buildDemoDoc({ coverMode: 'combined' });
    expect(planExport({ ...july, startMonth: 7 }, { kind: 'full' }).fileName).toBe(
      'Photo-Diary-Jul 2027-Jun 2028.pdf',
    );
  });

  it('refuses a cover file when the cover is inside the diary, in plain words', () => {
    expect(() => planExport(doc, { kind: 'cover' })).toThrow(ExportError);
    expect(() => planExport(doc, { kind: 'cover' })).toThrow(/Cover printed on its own/);
  });

  it('proofs of 4, 6 and 8 pages keep the true sides, honour the weeks and swap in the print check', () => {
    for (const [pages, weeks] of [
      [4, [3]],
      [6, [3, 7]],
      [8, [3, 7, 20]],
    ] as const) {
      const refs = planExport(doc, {
        kind: 'proof',
        proofPages: pages,
        proofWeeks: [...weeks],
      }).refs;
      expect(refs).toHaveLength(pages);
      expect(refs.map((r) => r.side)).toEqual(
        refs.map((_, i) => (i % 2 === 0 ? 'recto' : 'verso')),
      );
      expect(
        refs
          .filter((r) => r.page.kind === 'week-planner')
          .map((r) => ('week' in r.page ? r.page.week : 0)),
      ).toEqual([...weeks]);
    }
    const withCheck = planExport(doc, {
      kind: 'proof',
      proofPages: 8,
      proofWeeks: [3, 7],
      includePrintCheck: true,
    }).refs;
    expect(withCheck.filter((r) => r.page.kind === 'print-check')).toHaveLength(2);
  });

  it('says what is wrong with a proof request in plain words', () => {
    expect(() => planExport(doc, { kind: 'proof', proofPages: 5 as 4 })).toThrow(/4, 6 or 8/);
    expect(() => planExport(doc, { kind: 'proof', proofPages: 6, proofWeeks: [1] })).toThrow(
      /room for 2 week spreads/,
    );
    expect(() => planExport(doc, { kind: 'proof', proofPages: 4, proofWeeks: [99] })).toThrow(
      /Week 99/,
    );
  });
});

describe('making the file', () => {
  it('a portrait diary is 116 pages of 148 x 210 mm; landscape is 210 x 148', async () => {
    for (const orientation of ['portrait', 'landscape'] as const) {
      const [w, h] = orientation === 'portrait' ? [148, 210] : [210, 148];
      const doc = buildDemoDoc({ orientation, coverMode: 'combined' });
      const r = await run(doc, { kind: 'full' });
      expect(r.pages).toBe(116);
      const pages = await pagesOf(path.join(dir, 'out.pdf'));
      expect(pages).toHaveLength(116);
      for (const p of pages) {
        expect(mm(p.getWidth())).toBeCloseTo(w, 1);
        expect(mm(p.getHeight())).toBeCloseTo(h, 1);
      }
    }
  }, 120_000);

  it('the separate cover file is 2 pages and the inside file 114', async () => {
    const doc = buildDemoDoc({ coverMode: 'separate' });
    expect((await run(doc, { kind: 'cover' })).pages).toBe(2);
    expect((await run(doc, { kind: 'full' })).pages).toBe(114);
  }, 120_000);

  it('reports progress once per page', async () => {
    const doc = buildDemoDoc();
    const seen: [number, number][] = [];
    await run(doc, { kind: 'proof', proofPages: 4, proofWeeks: [2] }, quick(40), (d, t) =>
      seen.push([d, t]),
    );
    expect(seen).toEqual([
      [1, 4],
      [2, 4],
      [3, 4],
      [4, 4],
    ]);
  });

  it('leaves no half-written file, and no file at all when the result is over the limit', async () => {
    const doc = buildDemoDoc();
    const tiny = { ...quick(40), maxFileMb: 0.01 };
    await expect(run(doc, { kind: 'proof', proofPages: 4, proofWeeks: [2] }, tiny)).rejects.toThrow(
      /more than Officeworks accepts/,
    );
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('adds a sentence about size above the warning limit and none below it', async () => {
    const doc = buildDemoDoc();
    const warn = { ...quick(40), warnFileMb: 0.001 };
    const big = await run(doc, { kind: 'proof', proofPages: 4, proofWeeks: [2] }, warn);
    expect(big.notes.join(' ')).toMatch(/This file is large/);
    const small = await run(doc, { kind: 'proof', proofPages: 4, proofWeeks: [2] });
    expect(small.notes).toEqual([]);
  });
});
