import { buildWeeks } from './calendar.js';
import { NOTES_PAGES_DEFAULT, NOTES_PAGES_MAX, NOTES_PAGES_MIN, type CoverMode } from './model.js';
import type { Side } from './print/geometry.js';

export type PageKind =
  | { kind: 'cover' }
  | { kind: 'back' }
  | { kind: 'belongs' }
  | { kind: 'birthdays' }
  /** Separate-cover mode: belongs-to and birthdays share the first inside page. */
  | { kind: 'belongs-birthdays' }
  | { kind: 'year-glance'; half: 0 | 1 }
  | { kind: 'week-photo'; week: number }
  | { kind: 'week-planner'; week: number }
  /** `padding` marks a notes page added only to keep sides and parity right. */
  | { kind: 'notes'; index: number; padding: boolean }
  /** Proof only (DD-17): part 0 is colour and type, part 1 is size, edges and line weights. */
  | { kind: 'print-check'; part: 0 | 1 };

export interface PageRef {
  /** 1-based within its own PDF. */
  number: number;
  /** Odd = recto (binding edge on the left); even = verso (DD-14). */
  side: Side;
  page: PageKind;
}

export interface BookLayout {
  mode: CoverMode;
  /** Combined: every page including the covers. Separate: the inside pages, starting on a recto. */
  inside: PageRef[];
  /** Separate only: the front (recto) and back (verso) cover pages. Empty when combined. */
  cover: PageRef[];
  weekCount: number;
  /** Notes pages actually present, including padding. */
  notesCount: number;
}

export const sideOf = (pageNumber: number): Side => (pageNumber % 2 === 1 ? 'recto' : 'verso');

export interface BookInput {
  year: number;
  startMonth: number;
  coverMode: CoverMode;
  notesPages: number;
}

/**
 * The page builder (DD-14, DD-15). It enforces, by construction and by padding:
 *  - every week's photo is on a verso (left) page and its planner on the facing recto;
 *  - combined: p1 is the front cover (recto), the last page is the back cover (verso), and the total is even;
 *  - separate: the inside PDF starts on a recto and has an even total; the cover file is 2 pages.
 * Page counts come from the calendar and this builder, never from constants (G-03).
 */
export function buildPages(input: BookInput): BookLayout {
  const weeks = buildWeeks(input.year, input.startMonth);
  // A missing or non-numeric value falls back to the default of 4, then is clamped to 2 to 8.
  const wanted = Number.isFinite(input.notesPages)
    ? Math.floor(input.notesPages)
    : NOTES_PAGES_DEFAULT;
  const minNotes = Math.min(NOTES_PAGES_MAX, Math.max(NOTES_PAGES_MIN, wanted));
  const combined = input.coverMode === 'combined';

  const kinds: PageKind[] = [];
  if (combined) kinds.push({ kind: 'cover' }, { kind: 'belongs' }, { kind: 'birthdays' });
  else kinds.push({ kind: 'belongs-birthdays' });
  kinds.push({ kind: 'year-glance', half: 0 }, { kind: 'year-glance', half: 1 });

  let notesIndex = 0;
  const notes = (padding: boolean): PageKind => ({ kind: 'notes', index: notesIndex++, padding });

  // The first week's photo must land on a verso, which means an even page number.
  if ((kinds.length + 1) % 2 === 1) kinds.push(notes(true));
  for (const w of weeks)
    kinds.push({ kind: 'week-photo', week: w.n }, { kind: 'week-planner', week: w.n });

  for (let i = 0; i < minNotes; i++) kinds.push(notes(false));
  // Combined also holds the back cover, so its last page is the back; the inside-only total must be even too.
  const pagesAfterNotes = kinds.length + (combined ? 1 : 0);
  if (pagesAfterNotes % 2 === 1) kinds.push(notes(true));
  if (combined) kinds.push({ kind: 'back' });

  const inside = kinds.map((page, i): PageRef => ({ number: i + 1, side: sideOf(i + 1), page }));
  const cover: PageRef[] = combined
    ? []
    : [
        { number: 1, side: 'recto', page: { kind: 'cover' } },
        { number: 2, side: 'verso', page: { kind: 'back' } },
      ];
  return {
    mode: input.coverMode,
    inside,
    cover,
    weekCount: weeks.length,
    notesCount: notesIndex,
  };
}

/** The pages in print order for each PDF of a mode. */
export const pagesForFile = (layout: BookLayout, file: 'inside' | 'cover'): PageRef[] =>
  file === 'inside' ? layout.inside : layout.cover;
