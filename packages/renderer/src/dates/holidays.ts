import { actYear } from './act/index.js';
import { addDays, mondayOnOrBefore, parseDate, type LocalDate } from './local.js';
import type { Holiday } from './types.js';

export interface DataGap {
  year: number;
  /** Plain-English line for the screen and the export warnings (G-12, G-23). */
  message: string;
}

/** All public holidays on a date. A year with no data returns none; use `holidayDataGaps` to say so. */
export function holidaysOn(date: LocalDate, hidden: readonly LocalDate[] = []): Holiday[] {
  if (hidden.includes(date)) return [];
  const data = actYear(parseDate(date).y);
  return data ? data.publicHolidays.filter((h) => h.date === date) : [];
}

/**
 * The first Monday and last Sunday of the weeks that cover a span: a January diary's first week
 * can start in December of the year before, and its last week can end in the next January.
 */
function weekBounds(first: LocalDate, last: LocalDate): [LocalDate, LocalDate] {
  return [mondayOnOrBefore(first), addDays(mondayOnOrBefore(last), 6)];
}

/** Every year the diary's weeks touch (spill-over days included) that has no holiday data. */
export function holidayDataGaps(first: LocalDate, last: LocalDate): DataGap[] {
  const [lo, hi] = weekBounds(first, last);
  const gaps: DataGap[] = [];
  for (let y = parseDate(lo).y; y <= parseDate(hi).y; y++) {
    if (!actYear(y)) gaps.push({ year: y, message: `No holiday data for ${y}` });
  }
  return gaps;
}

/** "Holiday data checked on 14 Nov 2026" for each year in the span, or the gap message. */
export function holidayDataNotes(first: LocalDate, last: LocalDate): string[] {
  const [lo, hi] = weekBounds(first, last);
  const notes: string[] = [];
  for (let y = parseDate(lo).y; y <= parseDate(hi).y; y++) {
    const data = actYear(y);
    notes.push(
      data ? `${y} holiday data checked on ${data.checkedOn}` : `No holiday data for ${y}`,
    );
  }
  return notes;
}
