import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import {
  PT_PER_MM,
  buildCalendarPages,
  buildDemoCalendar,
  type DiaryDoc,
} from '@photo-diary/renderer';
import { buildApp } from '../src/app.js';
import { openDatabase } from '../src/db/open.js';
import { DbStore } from '../src/db/store.js';
import { loadDiaryDoc } from '../src/db/loadDoc.js';
import { demoImageBytes } from '../src/dev/demoImages.js';
import { renderCalendarFaceImage } from '../src/export/pdf.js';
import { planCalendarExport } from '../src/export/calendarJob.js';
import { ExportError, planExport, runExportJob, type ExportRequest } from '../src/export/job.js';
import { assets as makeAssets, quick } from './helpers.js';
import { setUpAdmin, signInAs } from './signin.js';

const OLD = 'the old shared password';
let dir: string;
let app: FastifyInstance;
let store: DbStore;

beforeEach(async () => {
  process.env.NODE_ENV = 'test';
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-cal-'));
  store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
  app = await buildApp({ store, password: OLD, secret: 'k'.repeat(40), dataDir: dir });
});
afterEach(async () => {
  await app.close();
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

let n = 0;
const ip = () => `10.2.${Math.floor(++n / 250)}.${n % 250}`;
const call = (
  cookie: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: unknown,
  rev = 0,
) =>
  app.inject({
    method,
    url,
    payload: (method === 'PUT' && url.startsWith('/api/docs/')
      ? { data: payload }
      : payload) as object,
    headers:
      method === 'PUT' && url.startsWith('/api/docs/')
        ? { cookie, 'if-match': String(rev) }
        : { cookie },
  });

async function person(): Promise<string> {
  const admin = await setUpAdmin(app, OLD);
  const made = await call(admin, 'POST', '/api/admin/accounts', { name: 'Ben' });
  const temp = made.json().temporaryPassword as string;
  const first = await signInAs(app, 'Ben', temp, { ip: ip() });
  await call(first.cookie, 'POST', '/api/password', { current: temp, next: 'long-password-1' });
  return (await signInAs(app, 'Ben', 'long-password-1', { cookie: first.cookie, ip: ip() })).cookie;
}

describe('making a wall calendar (DD-33)', () => {
  it('a calendar is landscape, January to December, A5 pages on A4 sheets or A4 pages on A3 sheets', async () => {
    const ben = await person();
    const a4 = (await call(ben, 'POST', '/api/diaries', { kind: 'calendar', year: 2027 })).json();
    expect(a4).toMatchObject({
      kind: 'calendar',
      paper: 'A5',
      orientation: 'landscape',
      startMonth: 1,
      notesPages: 2,
    });
    expect(a4.title).toBe('Calendar 2027');
    const a3 = (
      await call(ben, 'POST', '/api/diaries', {
        kind: 'calendar',
        year: 2027,
        sheet: 'A3',
        startMonth: 7,
        orientation: 'portrait',
      })
    ).json();
    expect(a3).toMatchObject({
      kind: 'calendar',
      paper: 'A4',
      orientation: 'landscape',
      startMonth: 1,
    });
  });

  it('refuses a made-up kind or sheet in plain words, and a diary still needs an orientation', async () => {
    const ben = await person();
    expect(
      (await call(ben, 'POST', '/api/diaries', { kind: 'poster', year: 2027 })).statusCode,
    ).toBe(400);
    expect(
      (
        await call(ben, 'POST', '/api/diaries', { kind: 'calendar', year: 2027, sheet: 'A2' })
      ).json().error,
    ).toMatch(/A4 or A3/);
    expect((await call(ben, 'POST', '/api/diaries', { year: 2027 })).statusCode).toBe(400);
    const diary = (
      await call(ben, 'POST', '/api/diaries', { year: 2027, orientation: 'portrait' })
    ).json();
    expect(diary).toMatchObject({ kind: 'diary', paper: 'A5' });
  });

  it('a month is saved with revisions like a week; a calendar has months and no weeks, a diary has weeks and no months', async () => {
    const ben = await person();
    const cal = (await call(ben, 'POST', '/api/diaries', { kind: 'calendar', year: 2027 })).json();
    const diary = (
      await call(ben, 'POST', '/api/diaries', { year: 2027, orientation: 'portrait' })
    ).json();
    const month = { caption: 'Summer', days: { 3: { text: 'Swimming', stickers: [] } } };
    const saved = await call(ben, 'PUT', `/api/docs/diary:${cal.id}:month:1`, month);
    expect(saved.statusCode).toBe(200);
    expect(saved.json().rev).toBe(1);
    // A stale save is a conflict, never a silent overwrite (G-08).
    expect((await call(ben, 'PUT', `/api/docs/diary:${cal.id}:month:1`, month, 0)).statusCode).toBe(
      409,
    );
    expect(
      (
        await call(ben, 'PUT', `/api/docs/diary:${cal.id}:month:1`, { ...month, caption: 'Hot' }, 1)
      ).json().rev,
    ).toBe(2);
    expect((await call(ben, 'PUT', `/api/docs/diary:${cal.id}:week:1`, {})).statusCode).toBe(400);
    expect((await call(ben, 'PUT', `/api/docs/diary:${diary.id}:month:1`, month)).statusCode).toBe(
      400,
    );
    expect((await call(ben, 'PUT', `/api/docs/diary:${cal.id}:month:13`, month)).statusCode).toBe(
      400,
    );
    expect(
      (
        await call(ben, 'PUT', `/api/docs/diary:${cal.id}:month:2`, {
          days: { 40: { text: 'x' } },
        })
      ).statusCode,
    ).toBe(422);
  });

  it('the saved months come back assembled as a calendar, and its pages are counted as the booklet', async () => {
    const ben = await person();
    const cal = (
      await call(ben, 'POST', '/api/diaries', { kind: 'calendar', year: 2027, sheet: 'A3' })
    ).json();
    await call(ben, 'PUT', `/api/docs/diary:${cal.id}:month:5`, {
      caption: 'May',
      days: { 18: { text: 'Tom turns 8', stickers: [] } },
    });
    const doc = loadDiaryDoc(store.db, cal.id)!;
    expect(doc.calendar).toMatchObject({ paper: 'A4', weekStart: 0 });
    expect(doc.calendar!.months[5]!.caption).toBe('May');
    expect(doc.orientation).toBe('landscape');
    expect(doc.weeks).toEqual({});
    const list = (await call(ben, 'GET', '/api/diaries')).json().diaries as {
      id: string;
      pages: number;
      weeks: number;
      kind: string;
    }[];
    expect(list.find((d) => d.id === cal.id)).toMatchObject({
      kind: 'calendar',
      pages: 28,
      weeks: 12,
    });
  });

  it('a calendar says so when asked for a portrait page, a July start or a separate cover, and keeps its paper and notes choices', async () => {
    const ben = await person();
    const cal = (await call(ben, 'POST', '/api/diaries', { kind: 'calendar', year: 2027 })).json();
    for (const body of [
      { orientation: 'portrait' },
      { startMonth: 7 },
      { coverMode: 'separate' },
    ]) {
      const refused = await call(ben, 'PATCH', `/api/diaries/${cal.id}`, body);
      expect(refused.statusCode).toBe(400);
      expect(refused.json().error).toMatch(/landscape.*January to December/);
    }
    const patched = (
      await call(ben, 'PATCH', `/api/diaries/${cal.id}`, { paper: 'A4', notesPages: 6 })
    ).json();
    expect(patched).toMatchObject({
      orientation: 'landscape',
      startMonth: 1,
      paper: 'A4',
      notesPages: 6,
    });
    await call(ben, 'PUT', `/api/docs/diary:${cal.id}:month:1`, { caption: 'Hello' });
    expect((await call(ben, 'PATCH', `/api/diaries/${cal.id}`, { year: 2028 })).statusCode).toBe(
      409,
    );
    // A diary's paper can't be changed.
    const diary = (
      await call(ben, 'POST', '/api/diaries', { year: 2027, orientation: 'portrait' })
    ).json();
    expect(
      (await call(ben, 'PATCH', `/api/diaries/${diary.id}`, { paper: 'A4' })).json().paper,
    ).toBe('A5');
  });

  it('a year locks once a month has only a built-in sticker in it', async () => {
    const ben = await person();
    const cal = (await call(ben, 'POST', '/api/diaries', { kind: 'calendar', year: 2027 })).json();
    await call(ben, 'PUT', `/api/docs/diary:${cal.id}:month:3`, {
      days: {
        9: { text: '', stickers: [], marks: [{ id: 'm1', sticker: 'cake', tint: 'accent' }] },
      },
    });
    expect((await call(ben, 'PATCH', `/api/diaries/${cal.id}`, { year: 2028 })).statusCode).toBe(
      409,
    );
  });

  it('refuses a month, or a week start, that the calendar couldn’t draw, and ignores a start month for a calendar', async () => {
    const ben = await person();
    const cal = (
      await call(ben, 'POST', '/api/diaries', { kind: 'calendar', year: 2027, startMonth: 99 })
    ).json();
    expect(cal.startMonth).toBe(1);
    const put = (k: string, data: unknown) =>
      call(ben, 'PUT', `/api/docs/diary:${cal.id}:${k}`, data);
    expect((await put('month:2', { days: { '01': { text: 'x' } } })).statusCode).toBe(422);
    expect((await put('month:2', { days: { '1.0': { text: 'x' } } })).statusCode).toBe(422);
    expect((await put('month:2', { days: { 5: { text: 7 } } })).statusCode).toBe(422);
    expect((await put('month:2', { photo: { imageId: 'i_x' } })).statusCode).toBe(422);
    expect(
      (await put('month:2', { photo: { imageId: 'i_x', fit: 'fill', focus: { x: 500, y: 1 } } }))
        .statusCode,
    ).toBe(422);
    expect(
      (await put('month:2', { photo: { imageId: 'i_x', fit: 'fill', focus: { x: 50, y: 50 } } }))
        .statusCode,
    ).toBe(200);
    expect((await put('settings', { title: 'T', calendarWeekStart: 5 })).statusCode).toBe(422);
    expect((await put('settings', { title: 'T', calendarWeekStart: 1 })).statusCode).toBe(200);
    expect(loadDiaryDoc(store.db, cal.id)!.calendar!.weekStart).toBe(1);
  });

  it('a copy for another year is a calendar too, with empty months', async () => {
    const ben = await person();
    const cal = (
      await call(ben, 'POST', '/api/diaries', { kind: 'calendar', year: 2027, sheet: 'A3' })
    ).json();
    await call(ben, 'PUT', `/api/docs/diary:${cal.id}:month:1`, { caption: 'Hello' });
    const copy = (
      await call(ben, 'POST', `/api/diaries/${cal.id}/duplicate`, { year: 2028 })
    ).json();
    expect(copy).toMatchObject({ kind: 'calendar', paper: 'A4', year: 2028 });
    expect(loadDiaryDoc(store.db, copy.id)!.calendar!.months).toEqual({});
  });
});

describe('what a wall calendar export makes (DD-33)', () => {
  const doc = buildDemoCalendar();
  const sheetDoc = buildDemoCalendar({ paper: 'A4' });

  it('the full file is 28 pages in order; the sheets file is 14 faces in stapled-booklet order', () => {
    expect(planExport(doc, { kind: 'full' }).total).toBe(28);
    expect(planExport(doc, { kind: 'full' }).fileName).toBe('Wall-Calendar-2027.pdf');
    expect(planExport(doc, { kind: 'sheets' }).total).toBe(14);
    expect(planExport(doc, { kind: 'sheets' }).fileName).toBe('Wall-Calendar-2027-Sheets.pdf');
  });

  it('a proof is 4, 6 or 8 pages: the cover, one to three month spreads, and the back cover', () => {
    for (const pages of [4, 6, 8] as const)
      expect(planExport(doc, { kind: 'proof', proofPages: pages }).total).toBe(pages);
    expect(planExport(doc, { kind: 'proof', proofPages: 4 }).fileName).toBe(
      'Wall-Calendar-2027-Proof.pdf',
    );
    expect(() => planExport(doc, { kind: 'proof', proofPages: 6, proofMonths: [1] })).toThrow(
      /2 different months/,
    );
    expect(() => planExport(doc, { kind: 'proof', proofPages: 6, proofMonths: [3, 3] })).toThrow(
      ExportError,
    );
    expect(() => planExport(doc, { kind: 'proof', proofPages: 5 as 4 })).toThrow(/4, 6 or 8/);
  });

  it('a proof shows its months in calendar order and finds them in the booklet', () => {
    const plan = planExport(doc, { kind: 'proof', proofPages: 6, proofMonths: [12, 1] });
    expect(plan.total).toBe(6);
    const run = planCalendarExport(doc, { kind: 'proof', proofPages: 6, proofMonths: [12, 1] });
    const months = run.units.flatMap((u) =>
      u.kind === 'page' && u.ref.page.kind === 'month-photo' ? [u.ref.page.month] : [],
    );
    expect(months).toEqual([1, 12]);
    expect(run.units[0]).toMatchObject({ ref: { page: { kind: 'cover' } } });
    expect(run.units.at(-1)).toMatchObject({ ref: { page: { kind: 'back' } } });
  });

  it('refuses a cover file, which a calendar doesn’t have', () => {
    expect(() => planExport(doc, { kind: 'cover' })).toThrow(ExportError);
  });

  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
  const run = async (d: DiaryDoc, request: ExportRequest) => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-calx-'));
    dirs.push(out);
    const file = path.join(out, 'out.pdf');
    const result = await runExportJob({
      doc: d,
      request,
      profile: quick(30),
      assets: makeAssets(),
      loadBytes: async (id) => demoImageBytes(id),
      outFile: file,
    });
    const pdf = await PDFDocument.load(fs.readFileSync(file));
    return { result, pages: pdf.getPages() };
  };
  const mm = (pt: number) => Math.round((pt / PT_PER_MM) * 10) / 10;

  it('the full file has 28 A5 landscape pages on an A4 calendar, and 28 A4 landscape pages on an A3 calendar', async () => {
    const small = await run(doc, { kind: 'full' });
    expect(small.pages).toHaveLength(28);
    expect(small.pages.every((p) => mm(p.getWidth()) === 210 && mm(p.getHeight()) === 148)).toBe(
      true,
    );
    const big = await run(sheetDoc, { kind: 'proof', proofPages: 4 });
    expect(big.pages).toHaveLength(4);
    expect(big.pages.every((p) => mm(p.getWidth()) === 297 && mm(p.getHeight()) === 210)).toBe(
      true,
    );
  }, 60_000);

  it('the sheets file has 14 portrait faces: A4 sheets for A5 pages, A3 sheets for A4 pages', async () => {
    const a = await run(doc, { kind: 'sheets' });
    expect(a.pages).toHaveLength(14);
    expect(a.pages.every((p) => mm(p.getWidth()) === 210 && mm(p.getHeight()) === 297)).toBe(true);
    expect(a.result.pages).toBe(14);
    const b = await run(sheetDoc, { kind: 'sheets' });
    expect(b.pages.every((p) => mm(p.getWidth()) === 297 && mm(p.getHeight()) === 420)).toBe(true);
  }, 120_000);

  it('says on every calendar file that the print settings are not confirmed with Officeworks yet', async () => {
    const r = await run(doc, { kind: 'proof', proofPages: 4 });
    expect(r.result.notes.join(' ')).toMatch(/haven’t been checked with Officeworks/);
  }, 60_000);

  it('an A4 sheet face keeps the 1 mm between the two A5 pages white, at the fold', async () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-calx-'));
    dirs.push(out);
    const a = makeAssets();
    for (const id of ['demo-photo-1', 'demo-photo-2', 'demo-photo-3', 'demo-photo-4'])
      await a.addImage(id, await demoImageBytes(id));
    const book = buildCalendarPages();
    const top = book.pages.find((p) => p.number === 28)!;
    const bottom = book.pages.find((p) => p.number === 1)!;
    const { data } = renderCalendarFaceImage(top, bottom, doc, a, quick(100), 'png', 100);
    const { data: raw, info } = await sharp(data)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const row = Math.floor(148.5 * (100 / 25.4));
    let nonWhite = 0;
    for (let x = 0; x < info.width; x++) {
      const i = (row * info.width + x) * 3;
      if (raw[i] !== 255 || raw[i + 1] !== 255 || raw[i + 2] !== 255) nonWhite++;
    }
    expect(nonWhite).toBe(0);
  });

  it('reports progress as it goes', async () => {
    const seen: number[] = [];
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-calx-'));
    dirs.push(out);
    await runExportJob({
      doc,
      request: { kind: 'proof', proofPages: 4 },
      profile: quick(30),
      assets: makeAssets(),
      loadBytes: async (id) => demoImageBytes(id),
      outFile: path.join(out, 'p.pdf'),
      onProgress: (d, t) => seen.push(d * 100 + t),
    });
    expect(seen).toEqual([104, 204, 304, 404]);
  }, 60_000);
});
