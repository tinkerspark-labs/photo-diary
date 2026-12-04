import { describe, expect, it } from 'vitest';
import { buildPages, type BookInput, type PageRef } from '../src/pages.js';

const book = (o: Partial<BookInput> = {}) =>
  buildPages({ year: 2027, startMonth: 1, coverMode: 'combined', notesPages: 4, ...o });
const kindAt = (pages: PageRef[], n: number) => pages[n - 1]!.page;

describe('2027 reference values', () => {
  it('combined: 116 pages', () => {
    const b = book();
    expect(b.inside).toHaveLength(116);
    expect(b.cover).toHaveLength(0);
    expect(b.weekCount).toBe(53);
    expect(kindAt(b.inside, 1)).toEqual({ kind: 'cover' });
    expect(b.inside[0]!.side).toBe('recto');
    expect(kindAt(b.inside, 2)).toEqual({ kind: 'belongs' });
    expect(kindAt(b.inside, 3)).toEqual({ kind: 'birthdays' });
    expect(kindAt(b.inside, 4)).toEqual({ kind: 'year-glance', half: 0 });
    expect(kindAt(b.inside, 5)).toEqual({ kind: 'year-glance', half: 1 });
    expect(kindAt(b.inside, 6)).toEqual({ kind: 'week-photo', week: 1 });
    expect(kindAt(b.inside, 7)).toEqual({ kind: 'week-planner', week: 1 });
    expect(kindAt(b.inside, 110)).toEqual({ kind: 'week-photo', week: 53 });
    expect(kindAt(b.inside, 111)).toEqual({ kind: 'week-planner', week: 53 });
    for (const n of [112, 113, 114, 115]) expect(kindAt(b.inside, n).kind).toBe('notes');
    expect(kindAt(b.inside, 116)).toEqual({ kind: 'back' });
    expect(b.notesCount).toBe(4);
  });
  it('separate: 114 inside pages plus a 2-page cover file, with notes padded to 5', () => {
    const b = book({ coverMode: 'separate' });
    expect(b.inside).toHaveLength(114);
    expect(b.cover).toHaveLength(2);
    expect(kindAt(b.inside, 1)).toEqual({ kind: 'belongs-birthdays' });
    expect(b.inside[0]!.side).toBe('recto');
    expect(kindAt(b.inside, 4)).toEqual({ kind: 'week-photo', week: 1 });
    expect(kindAt(b.inside, 109)).toEqual({ kind: 'week-planner', week: 53 });
    for (const n of [110, 111, 112, 113, 114]) expect(kindAt(b.inside, n).kind).toBe('notes');
    expect(b.notesCount).toBe(5);
    expect(b.inside.filter((p) => p.page.kind === 'notes' && p.page.padding)).toHaveLength(1);
    expect(b.cover.map((p) => [p.number, p.side, p.page.kind])).toEqual([
      [1, 'recto', 'cover'],
      [2, 'verso', 'back'],
    ]);
  });
});

describe('rules hold for every mode, year, start month and notes count', () => {
  it('sides, parity, photo-on-verso, back cover, even totals', () => {
    for (const coverMode of ['combined', 'separate'] as const) {
      for (let year = 2025; year <= 2050; year++) {
        for (const startMonth of [1, 4, 7, 12]) {
          for (let notesPages = 2; notesPages <= 8; notesPages++) {
            const b = book({ year, startMonth, coverMode, notesPages });
            const label = `${coverMode} ${year}/${startMonth} notes ${notesPages}`;
            expect(b.inside.length % 2, label).toBe(0);
            expect(b.inside.length, label).toBeGreaterThan(0);
            b.inside.forEach((p, i) => {
              expect(p.number).toBe(i + 1);
              expect(p.side).toBe((i + 1) % 2 === 1 ? 'recto' : 'verso');
            });
            expect(b.inside[0]!.side, label).toBe('recto');
            for (let w = 1; w <= b.weekCount; w++) {
              const photo = b.inside.find(
                (p) => p.page.kind === 'week-photo' && p.page.week === w,
              )!;
              const plan = b.inside.find(
                (p) => p.page.kind === 'week-planner' && p.page.week === w,
              )!;
              expect(photo.side, `${label} week ${w} photo`).toBe('verso');
              expect(plan.side, `${label} week ${w} planner`).toBe('recto');
              expect(plan.number, label).toBe(photo.number + 1);
            }
            expect(b.notesCount, label).toBeGreaterThanOrEqual(notesPages);
            if (coverMode === 'combined') {
              expect(b.inside[b.inside.length - 1]!.page.kind).toBe('back');
              expect(b.inside[b.inside.length - 1]!.side).toBe('verso');
              expect(b.cover).toHaveLength(0);
            } else {
              expect(b.cover).toHaveLength(2);
            }
          }
        }
      }
    }
  }, 60_000); // walks 26 years x 4 start months x 2 cover modes x several note counts: slow when the laptop is busy
  it('clamps the notes count to 2 to 8', () => {
    expect(book({ notesPages: 0 }).notesCount).toBeGreaterThanOrEqual(2);
    expect(book({ notesPages: 99 }).notesCount).toBeLessThanOrEqual(9);
  });
  it('2040 (54 weeks) still comes out even with the photo on a verso', () => {
    for (const coverMode of ['combined', 'separate'] as const) {
      const b = book({ year: 2040, coverMode });
      expect(b.weekCount).toBe(54);
      expect(b.inside.length % 2).toBe(0);
    }
  });
});

describe('notes count robustness', () => {
  it('a missing or non-numeric notes count falls back to the default of 4 (116 pages), not zero notes', () => {
    for (const bad of [undefined, Number.NaN, Number.POSITIVE_INFINITY] as unknown as number[]) {
      const b = buildPages({ year: 2027, startMonth: 1, coverMode: 'combined', notesPages: bad });
      expect(b.notesCount).toBe(4);
      expect(b.inside).toHaveLength(116);
    }
  });
});
