import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildDiaryFromFolder,
  describe as describeSummary,
  PlanBError,
  scanPhotos,
} from '../src/cli/buildDiary.js';
import { makeP3Jpeg } from '../src/images/fixtures.js';

const MM = 72 / 25.4;
let root: string;
let jpeg: Buffer;
beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-planb-'));
  jpeg = await makeP3Jpeg(600, 400);
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

let n = 0;
function folder(files: Record<string, Buffer | string>) {
  const dir = path.join(root, `case${n++}`);
  fs.mkdirSync(dir);
  for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), data);
  return dir;
}
const weekFiles = (count: number, skip: number[] = []) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, i) => i + 1)
      .filter((w) => !skip.includes(w))
      .map((w) => [`week-${String(w).padStart(2, '0')}.jpg`, jpeg]),
  );
const DATES =
  'title,,Our Year at the Lake\nowner,,Jess Morgan\nbirthday,2022-01-04,Anna\nbirthday,--02-29,Leap Pop\nevent,2027-03-20,School fair\n';

async function inspect(file: string) {
  const pdf = await PDFDocument.load(fs.readFileSync(file));
  return pdf.getPages().map((p) => {
    const { width, height } = p.getSize();
    return [Math.round((width / MM) * 10) / 10, Math.round((height / MM) * 10) / 10];
  });
}
const opts = (dir: string, extra: object = {}) => ({
  photosDir: dir,
  datesFile: path.join(dir, '..', `${path.basename(dir)}.csv`),
  year: 2027,
  out: path.join(dir, '..', `${path.basename(dir)}-out`, 'diary.pdf'),
  dpi: 40,
  ...extra,
});
function withDates(dir: string, csv = DATES) {
  fs.writeFileSync(path.join(dir, '..', `${path.basename(dir)}.csv`), csv);
  return dir;
}

describe('Plan B: a whole diary from a folder (DD-30)', () => {
  it('53 photos and a dates file give a 116-page portrait PDF, every page 148 x 210 mm', async () => {
    const dir = withDates(folder({ ...weekFiles(53), 'cover.jpg': jpeg, 'back.jpg': jpeg }));
    const s = await buildDiaryFromFolder(opts(dir));
    expect(s.files).toHaveLength(1);
    expect(s.files[0]!.pages).toBe(116);
    const sizes = await inspect(s.files[0]!.path);
    expect(sizes).toHaveLength(116);
    expect(new Set(sizes.map((x) => x.join('x')))).toEqual(new Set(['148x210']));
    expect(s.weeksWithPhoto).toBe(53);
    expect(s.weeksWithoutPhoto).toEqual([]);
    expect(s.dates).toEqual({ birthdays: 2, events: 1, problems: [] });
    expect(s.notUsed).toEqual([]);
    expect(describeSummary(s)).toContain('Print double-sided and flip on the long edge.');
  }, 120_000);

  it('landscape makes 210 x 148 pages and says flip on the short edge', async () => {
    const dir = withDates(folder(weekFiles(53)));
    const s = await buildDiaryFromFolder(opts(dir, { orientation: 'landscape' }));
    const sizes = await inspect(s.files[0]!.path);
    expect(sizes).toHaveLength(116);
    expect(new Set(sizes.map((x) => x.join('x')))).toEqual(new Set(['210x148']));
    expect(describeSummary(s)).toContain('flip on the short edge');
  }, 120_000);

  it('separate covers make 114 inside pages and a 2-page cover file', async () => {
    const dir = withDates(folder({ ...weekFiles(53), 'cover.jpg': jpeg }));
    const s = await buildDiaryFromFolder(opts(dir, { coverMode: 'separate' }));
    expect(s.files.map((f) => [f.kind, f.pages])).toEqual([
      ['inside', 114],
      ['cover', 2],
    ]);
    expect(path.basename(s.files[1]!.path)).toBe('diary-Cover.pdf');
    expect((await inspect(s.files[1]!.path)).map((x) => x.join('x'))).toEqual([
      '148x210',
      '148x210',
    ]);
  }, 120_000);

  it('a July start has its own weeks, and a proof makes 8 pages', async () => {
    const dir = withDates(folder(weekFiles(53)));
    const s = await buildDiaryFromFolder(opts(dir, { startMonth: 7, proof: true }));
    expect(s.weeks).toBe(53);
    expect(s.files[0]!.pages).toBe(8);
  }, 60_000);

  it('a missing week prints blank and is named; odd file names are listed, never ignored', async () => {
    const dir = withDates(
      folder({
        ...weekFiles(53, [7, 20]),
        'holiday.jpg': jpeg,
        'week-60.jpg': jpeg,
        'notes.txt': 'hi',
        'Thumbs.db': 'x',
        '.hidden.jpg': jpeg,
      }),
    );
    const s = await buildDiaryFromFolder(opts(dir, { proof: true }));
    expect(s.weeksWithoutPhoto).toEqual([7, 20]);
    expect(s.weeksWithPhoto).toBe(51);
    expect(s.notUsed.map((x) => x.file).sort()).toEqual([
      'holiday.jpg',
      'notes.txt',
      'week-60.jpg',
    ]);
    expect(s.notUsed.find((x) => x.file === 'week-60.jpg')!.reason).toContain('has 53 weeks');
    const text = describeSummary(s);
    expect(text).toContain('Weeks with no photo (they print blank): 7, 20.');
    expect(text).toContain('holiday.jpg');
  }, 60_000);

  it('accepts the common ways of naming a week', () => {
    const scan = scanPhotos([
      'week-01.jpg',
      'week2.PNG',
      '03.webp',
      'w4.jpeg',
      'Week_5.avif',
      'cover.JPG',
      'back.png',
      'other.jpg',
    ]);
    expect([...scan.weeks.keys()].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(scan.cover).toBe('cover.JPG');
    expect(scan.back).toBe('back.png');
    expect(scan.others).toEqual(['other.jpg']);
  });

  it('two photos for one week is an error that names both files', () => {
    expect(() => scanPhotos(['week-01.jpg', '1.png'])).toThrow(PlanBError);
    expect(() => scanPhotos(['week-01.jpg', '1.png'])).toThrow(
      /Week 1 has two photos: "1.png" and "week-01.jpg"|Week 1 has two photos: "week-01.jpg" and "1.png"/,
    );
    expect(() => scanPhotos(['cover.jpg', 'cover.png'])).toThrow(/The cover has two photos/);
  });

  it('a bad line in the dates file stops everything and names the line', async () => {
    const dir = withDates(folder(weekFiles(3)), 'event,2027-03-20,Fine\nevent,2027-02-30,Bad\n');
    await expect(buildDiaryFromFolder(opts(dir))).rejects.toThrow(
      /Line 2: 2027-02-30 isn't a real date/,
    );
    expect(fs.existsSync(opts(dir).out)).toBe(false);
  });

  it('a HEIC photo is named with the Samsung advice, and its week prints blank', async () => {
    const heic = Buffer.concat([
      Buffer.from([0, 0, 0, 24]),
      Buffer.from('ftypheic'),
      Buffer.alloc(40),
    ]);
    const dir = withDates(folder({ ...weekFiles(53, [3]), 'week-03.jpg': heic }));
    const s = await buildDiaryFromFolder(opts(dir, { proof: true }));
    expect(s.unreadable.map((u) => u.file)).toEqual(['week-03.jpg']);
    expect(s.unreadable[0]!.message).toContain("turn off 'HEIF pictures'");
    expect(s.weeksWithoutPhoto).toEqual([3]);
  }, 60_000);

  it('birthday photos come from the folder by name, and a missing one is reported', async () => {
    const dir = withDates(
      folder({ ...weekFiles(2), 'anna.jpg': jpeg }),
      'birthday,2022-01-04,Anna,anna.jpg\nbirthday,2020-05-05,Tom,tom.jpg\n',
    );
    const s = await buildDiaryFromFolder(opts(dir, { proof: true }));
    expect(s.dates.problems).toEqual(['Tom\'s photo "tom.jpg" isn\'t in the photo folder.']);
    expect(s.notUsed).toEqual([]); // anna.jpg is used by the birthday
  }, 60_000);

  it('works without a dates file, and complains plainly about a wrong folder, theme or year', async () => {
    const dir = folder(weekFiles(2));
    const s = await buildDiaryFromFolder({
      photosDir: dir,
      year: 2027,
      out: path.join(dir, '..', 'nodates', 'd.pdf'),
      dpi: 40,
      proof: true,
    });
    expect(s.notes[0]).toBe('No dates file was given, so there are no birthdays or events.');
    await expect(
      buildDiaryFromFolder({ photosDir: path.join(root, 'nope'), year: 2027, out: 'x' }),
    ).rejects.toThrow(/can't be opened/);
    await expect(
      buildDiaryFromFolder({ photosDir: dir, year: 2027, out: 'x', theme: 'neon' }),
    ).rejects.toThrow(/no theme called "neon"/);
    await expect(buildDiaryFromFolder({ photosDir: dir, year: 1999, out: 'x' })).rejects.toThrow(
      /between 2020 and 2100/,
    );
  }, 60_000);
});
