/**
 * Local-date maths. A date is the string "YYYY-MM-DD" and is never turned into a UTC `Date`
 * (conventions): everything goes through a day number, the days since 1970-01-01 in the civil
 * calendar, so time zones and daylight saving cannot shift a date.
 */
export type LocalDate = string;

const RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;
export const MONTHS_SHORT = MONTHS.map((m) => m.slice(0, 3));
/** Index 0 = Monday, as the diary week runs Monday to Sunday. */
export const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;
export const WEEKDAYS_SHORT = WEEKDAYS.map((d) => d.slice(0, 3));

/** "Mon" or "Monday" for a day index (0 = Monday). */
export function dayName(index: number, style: 'short' | 'full'): string {
  const list = style === 'full' ? WEEKDAYS : WEEKDAYS_SHORT;
  const name = list[index];
  if (name === undefined) throw new Error(`There is no day number ${index}.`);
  return name;
}

export interface Ymd {
  y: number;
  m: number; // 1–12
  d: number; // 1–31
}

export const isLeapYear = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

export function daysInMonth(y: number, m: number): number {
  return [31, isLeapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!;
}

export function parseDate(s: LocalDate): Ymd {
  const m = RE.exec(s);
  if (!m) throw new Error(`"${s}" is not a date in the form YYYY-MM-DD.`);
  const ymd = { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
  if (ymd.m < 1 || ymd.m > 12 || ymd.d < 1 || ymd.d > daysInMonth(ymd.y, ymd.m)) {
    throw new Error(`"${s}" is not a real date.`);
  }
  return ymd;
}

export function isValidDate(s: string): boolean {
  try {
    parseDate(s);
    return true;
  } catch {
    return false;
  }
}

export function formatDate({ y, m, d }: Ymd): LocalDate {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Days from 1970-01-01 (Howard Hinnant's civil-from-days algorithm; no Date involved). */
export function toDayNumber(s: LocalDate): number {
  const { y: y0, m, d } = parseDate(s);
  const y = m <= 2 ? y0 - 1 : y0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function fromDayNumber(n: number): LocalDate {
  const z = n + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  const y = yoe + era * 400 + (m <= 2 ? 1 : 0);
  return formatDate({ y, m, d });
}

export const addDays = (s: LocalDate, n: number): LocalDate => fromDayNumber(toDayNumber(s) + n);
export const diffDays = (a: LocalDate, b: LocalDate): number => toDayNumber(a) - toDayNumber(b);
export const compareDates = (a: LocalDate, b: LocalDate): number => (a < b ? -1 : a > b ? 1 : 0);

/** 0 = Monday … 6 = Sunday. 1970-01-01 was a Thursday (index 3). */
export function weekdayIndex(s: LocalDate): number {
  return (((toDayNumber(s) + 3) % 7) + 7) % 7;
}

/** The Monday on or before the date. */
export const mondayOnOrBefore = (s: LocalDate): LocalDate => addDays(s, -weekdayIndex(s));

export const isWeekend = (s: LocalDate): boolean => weekdayIndex(s) >= 5;

/** The first Sunday of a month, as a date. */
export function firstSundayOf(y: number, m: number): LocalDate {
  const first = formatDate({ y, m, d: 1 });
  return addDays(first, (6 - weekdayIndex(first)) % 7);
}

/** "Mon 4 Jan" (Australian format; used for the planner and the print date labels). */
export function formatShort(s: LocalDate): string {
  const { m, d } = parseDate(s);
  return `${WEEKDAYS_SHORT[weekdayIndex(s)]} ${d} ${MONTHS_SHORT[m - 1]}`;
}

/** "4 Jan" */
export function formatDayMonth(s: LocalDate): string {
  const { m, d } = parseDate(s);
  return `${d} ${MONTHS_SHORT[m - 1]}`;
}
