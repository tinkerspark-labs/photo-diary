import { describe, expect, it } from 'vitest';
import {
  CALENDAR_NOTES_CHOICES,
  CALENDAR_STAPLED,
  OFFICEWORKS_BOUND,
  proofMonthsFor,
  buildCalendarPages,
  buildMonthGrid,
  pageBoxes,
  saddleStitchSheets,
  trimSize,
} from '../src/index.js';

describe('calendar page builder (DD-33)', () => {
  const book = buildCalendarPages();
  it('is 28 pages on 7 sheets by default, and always a multiple of 4', () => {
    expect(book.pages).toHaveLength(28);
    expect(book.sheets).toBe(7);
    for (let n = 0; n <= 12; n++) {
      const b = buildCalendarPages({ notesPages: n });
      expect(b.pages.length % 4).toBe(0);
      expect(b.pages.length).toBe(b.sheets * 4);
    }
  });
  it('starts with the cover on a recto and ends with the back cover on a verso', () => {
    expect(book.pages[0]).toMatchObject({ number: 1, side: 'recto', page: { kind: 'cover' } });
    expect(book.pages.at(-1)).toMatchObject({ number: 28, side: 'verso', page: { kind: 'back' } });
  });
  it('puts every month photo on a verso (top page) with its grid on the facing recto', () => {
    for (let m = 1; m <= 12; m++) {
      const photo = book.pages.find((p) => p.page.kind === 'month-photo' && p.page.month === m)!;
      const grid = book.pages.find((p) => p.page.kind === 'month-grid' && p.page.month === m)!;
      expect(photo.side).toBe('verso');
      expect(grid.side).toBe('recto');
      expect(grid.number).toBe(photo.number + 1);
    }
    expect(book.pages[1]!.page).toEqual({ kind: 'month-photo', month: 1 });
    expect(book.pages[24]!.page).toEqual({ kind: 'month-grid', month: 12 });
  });
  it('keeps the requested notes pages and flags only the padding', () => {
    expect(book.notesCount).toBe(2);
    const padded = buildCalendarPages({ notesPages: 3 });
    expect(padded.pages.length).toBe(32);
    expect(padded.pages.filter((p) => p.page.kind === 'notes' && !p.page.padding)).toHaveLength(3);
    expect(padded.pages.filter((p) => p.page.kind === 'notes' && p.page.padding)).toHaveLength(3);
  });
});

describe('notes pages and padding', () => {
  it('the offered notes counts need no padding, and the others say how much was added', () => {
    for (const n of CALENDAR_NOTES_CHOICES) {
      const b = buildCalendarPages({ notesPages: n });
      expect(b.paddingCount).toBe(0);
      expect(b.notesCount).toBe(n);
    }
    const odd = buildCalendarPages({ notesPages: 3 });
    expect(odd.notesCount - odd.paddingCount).toBe(3);
    expect(odd.paddingCount).toBe(3);
  });
});

describe('saddle-stitch order', () => {
  it('28 pages: 28 over 1 then 2 over 27, 26 over 3 then 4 over 25, ...', () => {
    const s = saddleStitchSheets(28);
    expect(s).toHaveLength(7);
    expect(s[0]).toEqual({
      number: 1,
      front: { top: 28, bottom: 1 },
      back: { top: 2, bottom: 27 },
    });
    expect(s[1]).toEqual({
      number: 2,
      front: { top: 26, bottom: 3 },
      back: { top: 4, bottom: 25 },
    });
    expect(s[6]).toEqual({
      number: 7,
      front: { top: 16, bottom: 13 },
      back: { top: 14, bottom: 15 },
    });
  });
  it('uses every page exactly once, with verso on top and recto on the bottom', () => {
    for (const n of [4, 8, 28, 32]) {
      const seen = new Set<number>();
      for (const sh of saddleStitchSheets(n))
        for (const f of [sh.front, sh.back]) {
          expect(f.top % 2).toBe(0);
          expect(f.bottom % 2).toBe(1);
          seen.add(f.top).add(f.bottom);
        }
      expect(seen.size).toBe(n);
    }
  });
  it('folded and stacked, the pages read in order (each sheet holds pages that add up to n+1)', () => {
    for (const sh of saddleStitchSheets(28)) {
      expect(sh.front.top + sh.front.bottom).toBe(29);
      expect(sh.back.top + sh.back.bottom).toBe(29);
    }
  });
  it('refuses a page count that is not a multiple of 4', () => {
    expect(() => saddleStitchSheets(26)).toThrow(/multiple of 4/);
  });
});

describe('month grid', () => {
  it('has 4 to 6 rows for every month of 2025 to 2050, both week starts, and every day exactly once', () => {
    for (let y = 2025; y <= 2050; y++)
      for (let m = 1; m <= 12; m++)
        for (const ws of [0, 1] as const) {
          const g = buildMonthGrid(y, m, ws);
          expect(g.rows.length).toBeGreaterThanOrEqual(4);
          expect(g.rows.length).toBeLessThanOrEqual(6);
          const days = g.rows.flat().filter((d): d is string => d !== null);
          const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
          expect(days).toHaveLength(dim);
          expect(new Set(days).size).toBe(dim);
          for (const r of g.rows) expect(r).toHaveLength(7);
        }
  });
  it('January 2027 starts on a Friday: column 5 with Sunday first, column 4 with Monday first', () => {
    expect(buildMonthGrid(2027, 1, 0).rows[0]!.indexOf('2027-01-01')).toBe(5);
    expect(buildMonthGrid(2027, 1, 1).rows[0]!.indexOf('2027-01-01')).toBe(4);
  });
  it('February 2026 (Sunday start, 28 days) is exactly 4 rows', () => {
    expect(buildMonthGrid(2026, 2, 0).rows).toHaveLength(4);
  });
  it('a six-row month exists (May 2027, Sunday first)', () => {
    expect(buildMonthGrid(2027, 5, 0).rows).toHaveLength(6);
  });
});

describe('horizontal spine geometry (DD-33)', () => {
  it('A5 landscape pages on A4 sheets; A4 landscape pages on A3 sheets', () => {
    expect(trimSize('landscape', 'A5')).toEqual({ w: 210, h: 148 });
    expect(trimSize('landscape', 'A4')).toEqual({ w: 297, h: 210 });
  });
  it('the top page (verso) is bound along its bottom edge; the photo stops at the spine strip and runs to the other three edges', () => {
    const b = pageBoxes(CALENDAR_STAPLED, 'landscape', 'verso', {
      paper: 'A5',
      spine: 'horizontal',
    });
    expect(b.bindingSide).toBe('bottom');
    expect(b.trim).toEqual({ x: 0, y: 0, w: 210, h: 148 });
    expect(b.edge).toEqual({ x: 0, y: 0, w: 210, h: 138 });
    expect(b.binding).toEqual({ x: 0, y: 138, w: 210, h: 10 });
    expect(b.safe).toEqual({ x: 10, y: 10, w: 190, h: 128 });
  });
  it('the bottom page (recto) is bound along its top edge', () => {
    const b = pageBoxes(CALENDAR_STAPLED, 'landscape', 'recto', {
      paper: 'A5',
      spine: 'horizontal',
    });
    expect(b.bindingSide).toBe('top');
    expect(b.edge).toEqual({ x: 0, y: 10, w: 210, h: 138 });
    expect(b.binding).toEqual({ x: 0, y: 0, w: 210, h: 10 });
    expect(b.safe).toEqual({ x: 10, y: 10, w: 190, h: 128 });
  });
  it('the edge box never overlaps the spine strip, contains the safe box, on both papers', () => {
    for (const paper of ['A5', 'A4'] as const)
      for (const side of ['recto', 'verso'] as const) {
        const b = pageBoxes(CALENDAR_STAPLED, 'landscape', side, { paper, spine: 'horizontal' });
        const overlap = Math.max(
          0,
          Math.min(b.edge.y + b.edge.h, b.binding.y + b.binding.h) -
            Math.max(b.edge.y, b.binding.y),
        );
        expect(overlap).toBe(0);
        expect(b.safe.x).toBeGreaterThanOrEqual(b.edge.x);
        expect(b.safe.y).toBeGreaterThanOrEqual(b.edge.y);
        expect(b.safe.y + b.safe.h).toBeLessThanOrEqual(b.edge.y + b.edge.h);
      }
  });
  it("uses the profile's own top and bottom margins on the edge away from the spine", () => {
    const odd = { ...CALENDAR_STAPLED, safe: { inside: 12, outer: 9, top: 6, bottom: 7 } };
    const v = pageBoxes(odd, 'landscape', 'verso', { paper: 'A5', spine: 'horizontal' });
    expect(v.safe).toEqual({ x: 9, y: 6, w: 192, h: 148 - 12 - 6 });
    const r = pageBoxes(odd, 'landscape', 'recto', { paper: 'A5', spine: 'horizontal' });
    expect(r.safe).toEqual({ x: 9, y: 12, w: 192, h: 148 - 12 - 7 });
  });
  it('the printer leaves only the outer edges of a page blank, not the edge beside the spine (the fold is printed)', () => {
    const v = pageBoxes(CALENDAR_STAPLED, 'landscape', 'verso', {
      paper: 'A5',
      spine: 'horizontal',
    });
    expect(v.printable).toEqual({ x: 5, y: 5, w: 200, h: 143 });
    const r = pageBoxes(CALENDAR_STAPLED, 'landscape', 'recto', {
      paper: 'A5',
      spine: 'horizontal',
    });
    expect(r.printable).toEqual({ x: 5, y: 0, w: 200, h: 143 });
  });
  it('a diary page is unchanged (no geometry options)', () => {
    const b = pageBoxes(OFFICEWORKS_BOUND, 'portrait', 'recto');
    expect(b.bindingSide).toBe('left');
    expect(b.trim).toEqual({ x: 0, y: 0, w: 148, h: 210 });
  });
});

describe('proof months', () => {
  it('fills the months she has not chosen without ever repeating one', () => {
    expect(proofMonthsFor([], 3)).toEqual([1, 6, 12]);
    expect(proofMonthsFor([6], 1)).toEqual([6]);
    // She chose June for a one-month proof, then asked for three: no month twice.
    const three = proofMonthsFor([6], 3);
    expect(three[0]).toBe(6);
    expect(new Set(three).size).toBe(3);
    expect(proofMonthsFor([3, 3, 9], 3)).toEqual([3, 9, 1]);
  });
});
