import type { Birthday, DayPhotoShape, DiaryEvent, DiarySettings } from '../model.js';
import { dstChangeOn } from './dst.js';
import { holidaysOn } from './holidays.js';
import { parseDate, daysInMonth, isLeapYear, type LocalDate } from './local.js';
import { isSchoolHoliday, type SchoolCalendar } from './schoolCalendars.js';

export type DayItemKind = 'event' | 'birthday' | 'holiday' | 'term' | 'schoolday' | 'dst';

export interface DayItem {
  kind: DayItemKind;
  text: string;
}

export interface EventContext {
  birthdays: readonly Birthday[];
  events: readonly DiaryEvent[];
  settings: Pick<
    DiarySettings,
    'showPublicHolidays' | 'hiddenHolidays' | 'showDst' | 'showSchoolHolidayTint'
  > &
    Partial<Pick<DiarySettings, 'showBirthdayPhotos'>>;
  schoolCalendars: readonly SchoolCalendar[];
}

/**
 * Where a birthday falls in a given year. 29 Feb shows on 28 Feb in non-leap years, and
 * a birthday never appears before the year it was born.
 */
export function birthdayDate(b: Birthday, year: number): LocalDate | undefined {
  if (b.year !== undefined && year <= b.year) return undefined;
  const { month } = b;
  let { day } = b;
  if (month === 2 && day === 29 && !isLeapYear(year)) day = 28;
  if (day > daysInMonth(year, month)) return undefined;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** "Anna turns 5" when the year of birth is known, otherwise "Anna's birthday". */
export function birthdayText(b: Birthday, year: number): string {
  return b.year !== undefined ? `${b.name} turns ${year - b.year}` : `${b.name}'s birthday`;
}

const distinctNames = (cals: readonly SchoolCalendar[]) => new Set(cals.map((c) => c.name)).size;

/** Everything printed in a day's event line, most personal first (the line is cut off with "…" when it's full). */
export function dayItems(date: LocalDate, ctx: EventContext): DayItem[] {
  const items: DayItem[] = [];
  const year = parseDate(date).y;

  for (const e of ctx.events) if (e.date === date) items.push({ kind: 'event', text: e.text });
  for (const b of ctx.birthdays) {
    if (birthdayDate(b, year) === date)
      items.push({ kind: 'birthday', text: birthdayText(b, year) });
  }
  if (ctx.settings.showPublicHolidays) {
    for (const h of holidaysOn(date, ctx.settings.hiddenHolidays))
      items.push({ kind: 'holiday', text: h.name });
  }

  // Term markers and school days, grouped so two schools with the same date print one marker
  // naming both ("Term 1 starts · Anna, Tom"). The school is named only when several are shown.
  const cals = ctx.schoolCalendars.filter((c) => c.year === year);
  const named = distinctNames(ctx.schoolCalendars) > 1;
  const grouped = new Map<string, { kind: DayItemKind; schools: string[] }>();
  const add = (kind: DayItemKind, text: string, school: string) => {
    const g = grouped.get(`${kind}|${text}`) ?? { kind, schools: [] };
    if (!g.schools.includes(school)) g.schools.push(school);
    grouped.set(`${kind}|${text}`, g);
  };
  for (const c of cals) {
    for (const t of c.terms) {
      if (t.newStudentsStart && t.newStudentsStart === date && t.newStudentsStart !== t.start) {
        add('term', `Term ${t.term} starts (new students)`, c.name);
      }
      if (t.start === date) add('term', `Term ${t.term} starts`, c.name);
      if (t.end === date) add('term', `Term ${t.term} ends`, c.name);
    }
    for (const d of c.schoolDays) if (d.date === date) add('schoolday', d.name, c.name);
  }
  for (const [key, g] of grouped) {
    const text = key.slice(key.indexOf('|') + 1);
    items.push({ kind: g.kind, text: named ? `${text} · ${g.schools.join(', ')}` : text });
  }

  if (ctx.settings.showDst) {
    const change = dstChangeOn(date);
    if (change) items.push({ kind: 'dst', text: change.note });
  }
  return items;
}

export interface BirthdayPhotoOnDay {
  name: string;
  imageId: string;
  shape: DayPhotoShape;
  focus: { x: number; y: number };
}

/**
 * The photos of people whose birthday is on this date, in birthday-list order. A birthday photo
 * appears every year the birthday does (never before the year of birth), and not at all when the
 * diary has birthday photos switched off.
 */
export function birthdayPhotosOn(date: LocalDate, ctx: EventContext): BirthdayPhotoOnDay[] {
  if (ctx.settings.showBirthdayPhotos === false) return [];
  const year = parseDate(date).y;
  const out: BirthdayPhotoOnDay[] = [];
  for (const b of ctx.birthdays) {
    if (b.photo && birthdayDate(b, year) === date) {
      out.push({
        name: b.name,
        imageId: b.photo.imageId,
        shape: b.photo.shape,
        focus: b.photo.focus,
      });
    }
  }
  return out;
}

/** One line, items separated by a middle dot. */
export function eventLine(items: readonly DayItem[]): string {
  return items.map((i) => i.text).join(' · ');
}

export interface DayShading {
  /** A public holiday that is switched on and not hidden for this diary. Also gets an accent-coloured label. */
  publicHoliday: boolean;
  /** A school holiday in a shown calendar, with the tint switched on. */
  schoolHoliday: boolean;
}

/**
 * How a day is marked. Every public holiday is shaded the same way, whether or not any school
 * calendar covers its date (so Boxing Day's additional day on Mon 28 Dec 2026 is shaded like New
 * Year's Day), and school holidays share that shading. Weekends have their own, separate tint.
 */
export function dayShading(date: LocalDate, ctx: EventContext): DayShading {
  return {
    publicHoliday:
      ctx.settings.showPublicHolidays && holidaysOn(date, ctx.settings.hiddenHolidays).length > 0,
    schoolHoliday: isTintedSchoolHoliday(date, ctx),
  };
}

/** True when the day is a school holiday in at least one shown calendar, and the tint is switched on. */
export function isTintedSchoolHoliday(date: LocalDate, ctx: EventContext): boolean {
  if (!ctx.settings.showSchoolHolidayTint) return false;
  return ctx.schoolCalendars.some((c) => isSchoolHoliday(date, c));
}
