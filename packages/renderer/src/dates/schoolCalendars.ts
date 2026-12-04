import { actYear } from './act/index.js';
import { holidaysOn } from './holidays.js';
import {
  compareDates,
  diffDays,
  formatShort,
  isValidDate,
  isWeekend,
  parseDate,
  type LocalDate,
} from './local.js';
import type { SchoolDay, Term } from './types.js';

/**
 * An editable school calendar (DD-22). Stored globally per year as `schoolCalendars:<year>`.
 * Everything here is a pure function: the app asks for confirmation and saves a new revision
 * around `resetToAct` (G-11).
 */
export interface SchoolCalendar {
  id: string;
  name: string;
  colour: string;
  year: number;
  terms: Term[];
  /** Pupil-free and student-free days, and other single school days (a sports carnival). */
  schoolDays: SchoolDay[];
  /** True when it started as a copy of the ACT public dates. */
  importedFromAct: boolean;
}

export interface CalendarIssue {
  level: 'error' | 'warning';
  message: string;
}

/** Starts a calendar from the ACT public school dates, or undefined when there's no data for that year (G-12). */
export function importActCalendar(
  year: number,
  meta: { id: string; name: string; colour: string },
): SchoolCalendar | undefined {
  const data = actYear(year);
  if (!data) return undefined;
  return {
    ...meta,
    year,
    terms: data.schoolTerms.map((t) => ({ ...t })),
    schoolDays: data.studentFreeDays.map((d) => ({ ...d })),
    importedFromAct: true,
  };
}

export function blankCalendar(
  year: number,
  meta: { id: string; name: string; colour: string },
): SchoolCalendar {
  return { ...meta, year, terms: [], schoolDays: [], importedFromAct: false };
}

/** Back to the ACT dates, keeping the calendar's id, name and colour. */
export function resetToAct(cal: SchoolCalendar): SchoolCalendar | undefined {
  return importActCalendar(cal.year, { id: cal.id, name: cal.name, colour: cal.colour });
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Where a calendar differs from the ACT public dates, as plain sentences ("Term 2 starts 1 day later than ACT public"). */
export function differencesFromAct(cal: SchoolCalendar): string[] {
  const act = actYear(cal.year);
  if (!act) return [];
  const out: string[] = [];
  const when = (n: number) => (n > 0 ? 'later' : 'earlier');
  for (const a of act.schoolTerms) {
    const t = cal.terms.find((x) => x.term === a.term);
    if (!t) {
      out.push(`Term ${a.term} is missing (ACT public schools have it)`);
      continue;
    }
    const ds = diffDays(t.start, a.start);
    const de = diffDays(t.end, a.end);
    if (ds !== 0)
      out.push(
        `Term ${a.term} starts ${plural(Math.abs(ds), 'day', 'days')} ${when(ds)} than ACT public`,
      );
    if (de !== 0)
      out.push(
        `Term ${a.term} ends ${plural(Math.abs(de), 'day', 'days')} ${when(de)} than ACT public`,
      );
  }
  for (const t of cal.terms) {
    if (!act.schoolTerms.some((a) => a.term === t.term))
      out.push(`Term ${t.term} isn't in the ACT public dates`);
  }
  const actDays = new Set(act.studentFreeDays.map((d) => d.date));
  const calDays = new Set(cal.schoolDays.map((d) => d.date));
  for (const d of cal.schoolDays)
    if (!actDays.has(d.date)) out.push(`Extra school day: ${d.name} (${formatShort(d.date)})`);
  for (const d of act.studentFreeDays) {
    if (!calDays.has(d.date))
      out.push(`ACT public schools have a student-free day on ${formatShort(d.date)}`);
  }
  return out;
}

/** Errors stop the dates making sense; warnings are worth a look (weekends and public holidays). */
export function validateCalendar(cal: SchoolCalendar): CalendarIssue[] {
  const issues: CalendarIssue[] = [];
  const err = (message: string) => issues.push({ level: 'error', message });
  const warn = (message: string) => issues.push({ level: 'warning', message });

  const ordered: Term[] = [];
  for (const t of cal.terms) {
    if (!isValidDate(t.start) || !isValidDate(t.end)) {
      err(`Term ${t.term} has a date that isn't a real date`);
      continue;
    }
    if (compareDates(t.end, t.start) < 0) err(`Term ${t.term} ends before it starts`);
    if (parseDate(t.start).y !== cal.year || parseDate(t.end).y !== cal.year) {
      err(`Term ${t.term} is outside ${cal.year}`);
    }
    if (t.newStudentsStart) {
      if (!isValidDate(t.newStudentsStart))
        err(`Term ${t.term}'s new-student start isn't a real date`);
      else if (compareDates(t.newStudentsStart, t.start) > 0)
        err(`Term ${t.term}'s new-student start is after the term starts`);
    }
    ordered.push(t);
  }
  for (let i = 1; i < ordered.length; i++) {
    const prev = ordered[i - 1]!;
    const cur = ordered[i]!;
    if (cur.term <= prev.term || compareDates(cur.start, prev.start) <= 0) {
      err(`Term ${cur.term} is out of order (it should come after Term ${prev.term})`);
    } else if (compareDates(cur.start, prev.end) <= 0) {
      err(`Term ${cur.term} overlaps Term ${prev.term}`);
    }
  }

  const check = (label: string, d: LocalDate) => {
    if (!isValidDate(d)) return;
    if (isWeekend(d)) warn(`${label} (${formatShort(d)}) falls on a weekend`);
    const h = holidaysOn(d)[0];
    if (h) warn(`${label} (${formatShort(d)}) falls on a public holiday, ${h.name}`);
  };
  for (const t of cal.terms) {
    check(`Term ${t.term} starts`, t.start);
    check(`Term ${t.term} ends`, t.end);
  }
  for (const d of cal.schoolDays) {
    if (!isValidDate(d.date)) err(`"${d.name}" has a date that isn't a real date`);
    else {
      if (parseDate(d.date).y !== cal.year) err(`"${d.name}" is outside ${cal.year}`);
      check(`"${d.name}"`, d.date);
    }
  }
  return issues;
}

/** True when a date is outside every term of the calendar for its year, so it's a school holiday. */
export function isSchoolHoliday(date: LocalDate, cal: SchoolCalendar): boolean {
  if (cal.terms.length === 0 || parseDate(date).y !== cal.year) return false;
  return !cal.terms.some((t) => compareDates(date, t.start) >= 0 && compareDates(date, t.end) <= 0);
}
