import {
  isValidDate,
  type SchoolCalendar,
  type Birthday,
  type DiaryEvent,
} from '@photo-diary/renderer';
import { validateCalendar } from '@photo-diary/renderer';

export type ParsedKey =
  | { kind: 'settings' | 'events'; diaryId: string }
  | { kind: 'week'; diaryId: string; week: number }
  /** A wall calendar's month, 1 to 12 (DD-33). */
  | { kind: 'month'; diaryId: string; month: number }
  | { kind: 'list'; listId: string };

/** Only these document keys can be written, so a stray key can't make a mess (section 3 of the plan). */
export function parseKey(key: string): ParsedKey | undefined {
  let m = /^diary:(d_[a-z0-9]{1,32}):(settings|events)$/.exec(key);
  if (m) return { kind: m[2] as 'settings' | 'events', diaryId: m[1]! };
  m = /^diary:(d_[a-z0-9]{1,32}):week:([1-9]\d{0,2})$/.exec(key);
  if (m) return { kind: 'week', diaryId: m[1]!, week: Number(m[2]) };
  m = /^diary:(d_[a-z0-9]{1,32}):month:([1-9]|1[0-2])$/.exec(key);
  if (m) return { kind: 'month', diaryId: m[1]!, month: Number(m[2]) };
  m = /^list:(l_[a-z0-9]{1,32})$/.exec(key);
  if (m) return { kind: 'list', listId: m[1]! };
  return undefined;
}

export const MAX_DOC_BYTES = 1_000_000;

/** A photo placement: a library photo, shown filling the frame or fitted, with a focus point (0 to 100 each way). */
function validPhoto(p: unknown): boolean {
  if (typeof p !== 'object' || p === null || Array.isArray(p)) return false;
  const o = p as Record<string, unknown>;
  const f = o.focus as Record<string, unknown> | undefined;
  return (
    typeof o.imageId === 'string' &&
    (o.fit === 'fill' || o.fit === 'fit') &&
    typeof f === 'object' &&
    f !== null &&
    typeof f.x === 'number' &&
    typeof f.y === 'number' &&
    f.x >= 0 &&
    f.x <= 100 &&
    f.y >= 0 &&
    f.y <= 100
  );
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Checks a document's content with the rules the renderer already knows. Errors refuse the save; warnings come back with it. */
type Checked = { errors: string[]; warnings: string[] };

export function validateContent(p: ParsedKey, data: unknown): Checked {
  try {
    return check(p, data);
  } catch {
    return { errors: ['That is not a diary document the app can read.'], warnings: [] };
  }
}

function check(p: ParsedKey, data: unknown): Checked {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isObj(data)) return { errors: ['That is not a diary document.'], warnings };
  if (p.kind === 'list') {
    // A birthday list holds {items}; a school-calendar list holds {calendars} (the route checks it matches the list's kind).
    if (Array.isArray(data.items)) {
      for (const b of data.items as Birthday[]) {
        const leap = 2024; // 29 Feb is a real birthday
        if (
          !b ||
          typeof b.name !== 'string' ||
          !isValidDate(
            `${leap}-${String(b.month).padStart(2, '0')}-${String(b.day).padStart(2, '0')}`,
          )
        )
          errors.push(`"${b?.name ?? 'A birthday'}" doesn't have a real date.`);
      }
    } else if (Array.isArray(data.calendars)) {
      for (const c of data.calendars as SchoolCalendar[])
        for (const i of validateCalendar(c))
          (i.level === 'error' ? errors : warnings).push(`${c.name}: ${i.message}`);
    } else errors.push('A list needs birthdays or school calendars.');
  } else if (p.kind === 'month') {
    // A month holds an optional photo and caption and, by day of the month, what was written in each day.
    if (data.caption !== undefined && typeof data.caption !== 'string')
      errors.push('A month’s caption needs to be words.');
    if (data.photo !== undefined && !validPhoto(data.photo))
      errors.push('The photo chosen for this month isn’t one the calendar can use.');
    if (data.days !== undefined) {
      if (!isObj(data.days)) errors.push('A month’s days need to be a list.');
      else
        for (const [day, content] of Object.entries(data.days)) {
          // The day is its plain number: "1", not "01" or "1.0", because the page looks a day up by that exact key.
          if (!/^([1-9]|[12]\d|3[01])$/.test(day) || !isObj(content))
            errors.push(`Day "${day}" isn't a day of the month.`);
          else if (
            (content.text !== undefined && typeof content.text !== 'string') ||
            (content.stickers !== undefined && !Array.isArray(content.stickers)) ||
            (content.marks !== undefined && !Array.isArray(content.marks))
          )
            errors.push(`What was written on day ${day} isn't something the calendar can use.`);
        }
    }
  } else if (p.kind === 'events') {
    if (!Array.isArray(data.items)) errors.push('Events need a list.');
    else
      for (const e of data.items as DiaryEvent[])
        if (!e || typeof e.date !== 'string' || !isValidDate(e.date))
          errors.push(`The event "${e?.text ?? ''}" doesn't have a real date.`);
  } else if (p.kind === 'settings') {
    const o = data.fontOverrides;
    if (o !== undefined) {
      if (!isObj(o)) errors.push('The chosen fonts need to be a list of roles.');
      else
        for (const [role, f] of Object.entries(o))
          if (
            !['heading', 'label', 'body', 'entry'].includes(role) ||
            !isObj(f) ||
            typeof f.family !== 'string' ||
            !/^[A-Za-z0-9][A-Za-z0-9 ]{0,60}$/.test(f.family) ||
            !Number.isInteger(f.weight) ||
            (f.weight as number) < 100 ||
            (f.weight as number) > 900
          )
            errors.push(`The font chosen for "${role}" isn't one the diary can use.`);
    }
    if (
      data.calendarWeekStart !== undefined &&
      data.calendarWeekStart !== 0 &&
      data.calendarWeekStart !== 1
    )
      errors.push('A calendar’s week starts on Sunday or Monday.');
    for (const k of ['birthdayListIds', 'schoolListIds'] as const) {
      const v = data[k];
      if (v === undefined) continue;
      if (
        !Array.isArray(v) ||
        v.length > (k === 'schoolListIds' ? 3 : 20) ||
        !v.every((x) => typeof x === 'string' && /^l_[a-z0-9]{1,32}$/.test(x))
      )
        errors.push(
          k === 'schoolListIds'
            ? 'A diary can show at most 3 school calendar lists.'
            : "The chosen birthday lists aren't ones the diary can use.",
        );
    }
  }
  return { errors, warnings };
}
