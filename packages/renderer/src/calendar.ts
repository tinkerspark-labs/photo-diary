import {
  MONTHS,
  MONTHS_SHORT,
  addDays,
  diffDays,
  formatDate,
  formatDayMonth,
  mondayOnOrBefore,
  parseDate,
  type LocalDate,
} from './dates/local.js';

export interface DiarySpan {
  /** First day of the diary: the 1st of its start month. */
  first: LocalDate;
  /** Last day: the day before the same date a year later. */
  last: LocalDate;
}

export interface Week {
  /** Our own numbering, 1..N (DD-13). */
  n: number;
  monday: LocalDate;
  /** Monday to Sunday. */
  days: LocalDate[];
}

export function diarySpan(year: number, startMonth = 1): DiarySpan {
  if (!Number.isInteger(year) || year < 1900 || year > 2200)
    throw new Error(`Year ${year} is out of range.`);
  if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12) {
    throw new Error(`Start month ${startMonth} must be 1 to 12.`);
  }
  const first = formatDate({ y: year, m: startMonth, d: 1 });
  const last = addDays(formatDate({ y: year + 1, m: startMonth, d: 1 }), -1);
  return { first, last };
}

/**
 * Week 1 is the Monday-start week containing the diary's first day, and the last week contains
 * its last day (DD-13). The count is worked out here and never hard-coded (G-03).
 */
export function buildWeeks(year: number, startMonth = 1): Week[] {
  const { first, last } = diarySpan(year, startMonth);
  const weeks: Week[] = [];
  for (
    let monday = mondayOnOrBefore(first), n = 1;
    diffDays(last, monday) >= 0;
    monday = addDays(monday, 7), n++
  ) {
    weeks.push({ n, monday, days: Array.from({ length: 7 }, (_, i) => addDays(monday, i)) });
  }
  return weeks;
}

/** "January 2027", or "Dec 2026 – Jan 2027" / "January – February 2027" when the week spans months. */
export function weekMonthLabel(week: Week): string {
  const a = parseDate(week.days[0]!);
  const b = parseDate(week.days[6]!);
  if (a.y === b.y && a.m === b.m) return `${MONTHS[a.m - 1]} ${a.y}`;
  if (a.y === b.y) return `${MONTHS[a.m - 1]} – ${MONTHS[b.m - 1]} ${a.y}`;
  return `${MONTHS_SHORT[a.m - 1]} ${a.y} – ${MONTHS_SHORT[b.m - 1]} ${b.y}`;
}

/** "28 Dec – 3 Jan", or "4 – 10 Jan" when the week stays in one month. */
export function weekRangeLabel(week: Week): string {
  const a = parseDate(week.days[0]!);
  const b = parseDate(week.days[6]!);
  if (a.y === b.y && a.m === b.m) return `${a.d} – ${formatDayMonth(week.days[6]!)}`;
  return `${formatDayMonth(week.days[0]!)} – ${formatDayMonth(week.days[6]!)}`;
}

/** The file-name label: "2027", or "Jul 2027-Jun 2028" for a diary that doesn't start in January. */
export function diaryFileLabel(year: number, startMonth = 1): string {
  if (startMonth === 1) return String(year);
  const { first, last } = diarySpan(year, startMonth);
  const a = parseDate(first);
  const b = parseDate(last);
  return `${MONTHS_SHORT[a.m - 1]} ${a.y}-${MONTHS_SHORT[b.m - 1]} ${b.y}`;
}
