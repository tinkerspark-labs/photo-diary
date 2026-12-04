import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OFFICEWORKS_BOUND, buildPages } from '@photo-diary/renderer';
import { loadDiaryDoc } from '../src/db/loadDoc.js';
import { openDatabase } from '../src/db/open.js';
import { seedDemo, seedDemoIfEmpty } from '../src/dev/seedDb.js';
import { exportPdf } from '../src/export/pipeline.js';
import { ServerAssets } from '../src/export/pdf.js';
import { loadPresetFonts } from '../src/fonts/library.js';
import type { Database } from 'better-sqlite3';

let dir: string;
let db: Database;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-seed-'));
  db = openDatabase({ dataDir: dir, appVersion: 'test' });
});
afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('the demo diary in the database', () => {
  it('seeds a portrait and a landscape 2027 diary, and the pictures are in the library', async () => {
    const { diaryIds, imageIds } = await seedDemo(db, dir);
    expect(diaryIds).toHaveLength(2);
    expect(
      db.prepare('SELECT orientation FROM diaries ORDER BY orientation').pluck().all(),
    ).toEqual(['landscape', 'portrait']);
    expect(db.prepare('SELECT COUNT(*) FROM images').pluck().get()).toBe(
      Object.keys(imageIds).length,
    );
    expect(db.prepare("SELECT COUNT(*) FROM docs WHERE key LIKE 'list:%'").pluck().get()).toBe(2); // one birthday list and one school-calendar list, shared by both diaries
    // The photos the weeks use are counted as in use (G-10).
    expect(
      db.prepare('SELECT COUNT(DISTINCT image_id) FROM image_refs').pluck().get(),
    ).toBeGreaterThan(5);
  }, 60_000);

  it('leaves a database that already has diaries alone', async () => {
    await seedDemo(db, dir, ['portrait']);
    expect(await seedDemoIfEmpty(db, dir)).toBeUndefined();
    expect(db.prepare('SELECT COUNT(*) FROM diaries').pluck().get()).toBe(1);
  }, 60_000);

  it('a diary read back from the database exports to 116 pages of the right size, for both orientations', async () => {
    const { diaryIds } = await seedDemo(db, dir);
    const MM = 72 / 25.4;
    for (const id of diaryIds) {
      const doc = loadDiaryDoc(db, id)!;
      const book = buildPages({
        year: doc.year,
        startMonth: doc.startMonth,
        coverMode: doc.coverMode,
        notesPages: doc.notesPages,
      });
      expect(doc.birthdays).toHaveLength(5);
      expect(doc.schoolCalendars).toHaveLength(1);
      expect(Object.keys(doc.weeks)).toHaveLength(53);
      const r = await exportPdf(
        doc,
        book.inside,
        { ...OFFICEWORKS_BOUND, dpi: 40 },
        new ServerAssets(loadPresetFonts()),
        async (imageId) => fs.readFileSync(path.join(dir, 'images', imageId, 'print.jpg')),
        'Seeded demo',
      );
      expect(r.pages).toBe(116);
      const pdf = await PDFDocument.load(r.pdf);
      const { width, height } = pdf.getPage(0).getSize();
      const dims = [Math.round(width / MM), Math.round(height / MM)];
      expect(dims).toEqual(doc.orientation === 'portrait' ? [148, 210] : [210, 148]);
    }
  }, 120_000);

  it('a diary that does not exist reads as nothing', () => {
    expect(loadDiaryDoc(db, 'd_nope')).toBeUndefined();
  });
});
