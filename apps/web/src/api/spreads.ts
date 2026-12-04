import {
  buildCalendarPages,
  buildPages,
  type CalendarPageRef,
  type DiaryDoc,
  type PageRef,
} from '@photo-diary/renderer';

/** A page of a diary or of a wall calendar (DD-33). */
export type AnyPageRef = PageRef | CalendarPageRef;

/**
 * A spread as it lies open: the left (verso) page and the right (recto) page; either may be missing at the ends.
 * For a wall calendar the spine runs across the middle, so `left` is the top page (the photo) and `right` the bottom
 * page (the grid).
 */
export interface Spread {
  left?: AnyPageRef;
  right?: AnyPageRef;
}

/** The booklet of a wall calendar: front cover, 12 months, notes and the back cover (DD-33). */
export const calendarBookOf = (doc: DiaryDoc) => buildCalendarPages({ notesPages: doc.notesPages });

/** The spread for a month: its photo page on top and its grid below. */
export function monthSpread(doc: DiaryDoc, month: number): Spread | undefined {
  const pages = calendarBookOf(doc).pages;
  const photo = pages.find((p) => p.page.kind === 'month-photo' && p.page.month === month);
  const grid = pages.find((p) => p.page.kind === 'month-grid' && p.page.month === month);
  return photo && grid ? { left: photo, right: grid } : undefined;
}

export const bookOf = (doc: DiaryDoc) =>
  buildPages({
    year: doc.year,
    startMonth: doc.startMonth,
    coverMode: doc.coverMode,
    notesPages: doc.notesPages,
  });

/** The spread a given page sits in. In the inside pages, page 1 is a right-hand page by itself. */
export function spreadOf(pages: PageRef[], ref: PageRef): Spread {
  const leftNo = ref.number % 2 === 0 ? ref.number : ref.number - 1;
  return {
    left: pages.find((p) => p.number === leftNo),
    right: pages.find((p) => p.number === leftNo + 1),
  };
}

/** The spread for a week: its photo page on the left and its planner on the right (DD-14). */
export function weekSpread(doc: DiaryDoc, week: number): Spread | undefined {
  const pages = bookOf(doc).inside;
  const photo = pages.find((p) => p.page.kind === 'week-photo' && p.page.week === week);
  return photo ? spreadOf(pages, photo) : undefined;
}

export function firstPageOfKind(doc: DiaryDoc, kind: PageRef['page']['kind']): PageRef | undefined {
  return bookOf(doc).inside.find((p) => p.page.kind === kind);
}

/** The first page of a kind in the book, looking in the cover file too (separate-cover diaries keep the cover and back there). */
export function findPage(
  doc: DiaryDoc,
  kind: PageRef['page']['kind'] | CalendarPageRef['page']['kind'],
): AnyPageRef | undefined {
  if (doc.calendar) return calendarBookOf(doc).pages.find((p) => p.page.kind === kind);
  const book = bookOf(doc);
  return [...book.cover, ...book.inside].find((p) => (p.page.kind as string) === kind);
}

/** A diary page of a kind, or nothing for a wall calendar (it has no such pages). */
export function findDiaryPage(doc: DiaryDoc, kind: PageRef['page']['kind']): PageRef | undefined {
  return doc.calendar ? undefined : (findPage(doc, kind) as PageRef | undefined);
}
