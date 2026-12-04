import { addDays, daysInMonth, formatDate, weekdayIndex, type LocalDate } from './dates/local.js';
import { trimSize, type Paper, type Side } from './print/geometry.js';

/**
 * The wall calendar's pages (DD-33): a saddle-stitched booklet whose spine runs across the middle of the open
 * spread. Pages are numbered in reading order, as in the diary. A verso (even) is the top page and a recto (odd)
 * is the bottom page, so each month is a spread: its photo is the top page and its grid the bottom page.
 */
export type CalendarPageKind =
  | { kind: 'cover' }
  | { kind: 'month-photo'; month: number }
  | { kind: 'month-grid'; month: number }
  /** `padding` marks a notes page added only to make the page count a multiple of 4. */
  | { kind: 'notes'; index: number; padding: boolean }
  | { kind: 'back' };

export interface CalendarPageRef {
  /** 1-based, reading order. */
  number: number;
  /** Odd = recto (the bottom page when open on the wall); even = verso (the top page). */
  side: Side;
  page: CalendarPageKind;
}

export interface CalendarBook {
  pages: CalendarPageRef[];
  /** Folded sheets: a saddle-stitched booklet has four pages to a sheet. */
  sheets: number;
  /** Notes pages present, including padding. */
  notesCount: number;
  /** How many of them are padding added to reach a multiple of 4. */
  paddingCount: number;
}

/** The months a wall calendar proof shows by default (January, June and December), in the order they are chosen. */
export const DEFAULT_PROOF_MONTHS: readonly number[] = [1, 6, 12];

/**
 * `count` different months for a proof, starting with the ones she has chosen and filling the rest from the defaults and
 * then the other months, so changing the number of pages never makes the same month appear twice.
 */
export function proofMonthsFor(chosen: readonly number[], count: number): number[] {
  const out: number[] = [];
  const add = (m: number) => out.length < count && !out.includes(m) && out.push(m);
  chosen.forEach(add);
  DEFAULT_PROOF_MONTHS.forEach(add);
  for (let m = 1; m <= 12; m++) add(m);
  return out;
}

/** A wall calendar covers one year: January to December. */
export const CALENDAR_MONTHS = 12;
export const CALENDAR_NOTES_DEFAULT = 2;
export const CALENDAR_NOTES_MIN = 2;
export const CALENDAR_NOTES_MAX = 8;
/** Notes pages that need no padding: the page count is a multiple of 4 only for these, so the choice steps by a whole sheet. */
export const CALENDAR_NOTES_CHOICES = [2, 6] as const;

const sideOfPage = (n: number): Side => (n % 2 === 1 ? 'recto' : 'verso');

/**
 * Front cover (recto), then 12 month spreads (photo on a verso, grid on the facing recto), then notes, then the
 * back cover (the last page, a verso). The total is a multiple of 4, padded with notes pages (G-03: nothing here is
 * hard-coded; 28 pages is only what the default gives).
 */
export function buildCalendarPages(input: { notesPages?: number } = {}): CalendarBook {
  const wanted = Number.isFinite(input.notesPages)
    ? Math.floor(input.notesPages as number)
    : CALENDAR_NOTES_DEFAULT;
  const minNotes = Math.min(CALENDAR_NOTES_MAX, Math.max(CALENDAR_NOTES_MIN, wanted));

  const kinds: CalendarPageKind[] = [{ kind: 'cover' }];
  for (let month = 1; month <= CALENDAR_MONTHS; month++)
    kinds.push({ kind: 'month-photo', month }, { kind: 'month-grid', month });

  let notesIndex = 0;
  const notes = (padding: boolean): CalendarPageKind => ({
    kind: 'notes',
    index: notesIndex++,
    padding,
  });
  for (let i = 0; i < minNotes; i++) kinds.push(notes(false));
  // The back cover is the last page, so the count with it must be a multiple of 4.
  while ((kinds.length + 1) % 4 !== 0) kinds.push(notes(true));
  kinds.push({ kind: 'back' });

  const pages = kinds.map((page, i): CalendarPageRef => ({
    number: i + 1,
    side: sideOfPage(i + 1),
    page,
  }));
  const paddingCount = pages.filter((p) => p.page.kind === 'notes' && p.page.padding).length;
  return { pages, sheets: pages.length / 4, notesCount: notesIndex, paddingCount };
}

/** One face of a printed sheet: two pages, one above the other. Page numbers are 1-based. */
export interface SheetFace {
  top: number;
  bottom: number;
}

export interface Sheet {
  /** 1 is the outermost sheet (it holds the covers). */
  number: number;
  front: SheetFace;
  back: SheetFace;
}

/**
 * The pages placed on the sheets in the order a stapled booklet needs: print every sheet double-sided, fold the
 * stack in half across the middle and staple in the fold, and the pages read in order. Verso (even) pages go on
 * the top half of a face and recto (odd) pages on the bottom half, which is how they sit when the booklet is open
 * on the wall. For 28 pages: sheet 1 is 28 over 1 on the front and 2 over 27 on the back, sheet 2 is 26 over 3 and
 * 4 over 25, and so on.
 */
export function saddleStitchSheets(pageCount: number): Sheet[] {
  if (!Number.isInteger(pageCount) || pageCount < 4 || pageCount % 4 !== 0)
    throw new Error(`A booklet needs a page count that is a multiple of 4, not ${pageCount}.`);
  const sheets: Sheet[] = [];
  for (let i = 0; i < pageCount / 4; i++) {
    sheets.push({
      number: i + 1,
      front: { top: pageCount - 2 * i, bottom: 2 * i + 1 },
      back: { top: 2 * i + 2, bottom: pageCount - 2 * i - 1 },
    });
  }
  return sheets;
}

/**
 * The printed sheet for a calendar's pages: two landscape pages stacked on a portrait sheet (A5 pages on an A4 sheet,
 * A4 pages on an A3 sheet), folded in half across the middle. The top page sits at the top edge and the bottom
 * page at the bottom edge, so any spare millimetre falls at the fold.
 */
export function calendarSheetSize(paper: Paper): { w: number; h: number } {
  const page = trimSize('landscape', paper);
  // A5 pages are 210 x 148 and stack to 296 on a 297 mm A4 sheet; A4 pages are 297 x 210 and stack to exactly 420 (A3).
  return paper === 'A5' ? { w: 210, h: 297 } : { w: page.w, h: page.h * 2 };
}

/** Where a page sits on its sheet, in mm from the sheet's top-left: `top` is a verso, `bottom` a recto. */
export function calendarSheetPlace(
  paper: Paper,
  where: 'top' | 'bottom',
): { x: number; y: number } {
  const page = trimSize('landscape', paper);
  const sheet = calendarSheetSize(paper);
  return { x: 0, y: where === 'top' ? 0 : sheet.h - page.h };
}

/** The month grid (DD-33): rows of seven days, with null for the days that belong to the neighbouring months. */
export type MonthGridRow = (LocalDate | null)[];

export interface MonthGrid {
  rows: MonthGridRow[];
  /** 0 = Sunday-first (the default for the wall calendar), 1 = Monday-first. */
  weekStart: 0 | 1;
}

/** Day column of a date: 0 is the first day of the week. */
export function gridColumn(date: LocalDate, weekStart: 0 | 1): number {
  const mondayFirst = weekdayIndex(date); // 0 = Monday
  return weekStart === 1 ? mondayFirst : (mondayFirst + 1) % 7;
}

/** The weeks of one month, 4 to 6 rows (never hard-coded). Dates are local-date strings. */
export function buildMonthGrid(year: number, month: number, weekStart: 0 | 1 = 0): MonthGrid {
  if (!Number.isInteger(month) || month < 1 || month > 12)
    throw new Error(`Month ${month} must be 1 to 12.`);
  const first = formatDate({ y: year, m: month, d: 1 });
  const lead = gridColumn(first, weekStart);
  const days = daysInMonth(year, month);
  const rows: MonthGridRow[] = [];
  let row: MonthGridRow = Array.from({ length: lead }, () => null);
  for (let d = 0; d < days; d++) {
    row.push(addDays(first, d));
    if (row.length === 7) {
      rows.push(row);
      row = [];
    }
  }
  if (row.length) {
    while (row.length < 7) row.push(null);
    rows.push(row);
  }
  return { rows, weekStart };
}
