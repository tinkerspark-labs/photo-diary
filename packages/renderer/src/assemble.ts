import type { SchoolCalendar } from './dates/schoolCalendars.js';
import {
  MAX_SCHOOL_CALENDARS,
  defaultSettings,
  type Birthday,
  type CoverMode,
  type DiaryDoc,
  type DiaryEvent,
  type DiarySettings,
  type MonthContent,
  type WeekContent,
} from './model.js';
import type { Orientation, Paper } from './print/geometry.js';
import { CLASSIC, getPreset } from './theme/presets.js';

/** The diary's own row (what the diaries table holds), as far as drawing it needs. */
export interface DiaryRowForDoc {
  id: string;
  title: string;
  year: number;
  startMonth: number;
  orientation: Orientation;
  coverMode: CoverMode;
  notesPages: number;
  themeId: string;
  /** `calendar` for a wall calendar (DD-33). Left out means a diary. */
  kind?: 'diary' | 'calendar';
  /** A wall calendar's page size. */
  paper?: Paper;
}

/**
 * Puts a diary's stored documents back together as the DiaryDoc the renderer draws. The server's export and the
 * browser's preview both use this, so what she sees is built from the same pieces as what prints (DD-08).
 * `docs` maps a document key to its saved data; a document that has never been saved reads as empty.
 */
export function assembleDiaryDoc(
  diary: DiaryRowForDoc,
  docs: ReadonlyMap<string, unknown>,
  /** Which lists the diary shows (document key `list:<id>`). Without it, the older single `birthdays` and `schoolCalendars:<year>` documents are read. */
  lists?: { birthdays: readonly string[]; schools: readonly string[] },
): DiaryDoc {
  const data = <T>(key: string): T | undefined => docs.get(key) as T | undefined;
  const weekPrefix = `diary:${diary.id}:week:`;
  const weeks: Record<number, WeekContent> = {};
  for (const [key, value] of docs)
    if (key.startsWith(weekPrefix))
      weeks[Number(key.slice(weekPrefix.length))] = value as WeekContent;
  const settings =
    data<DiarySettings>(`diary:${diary.id}:settings`) ?? defaultSettings(diary.title);
  const isCalendar = diary.kind === 'calendar';
  const monthPrefix = `diary:${diary.id}:month:`;
  const months: Record<number, MonthContent> = {};
  if (isCalendar)
    for (const [key, value] of docs)
      if (key.startsWith(monthPrefix))
        months[Number(key.slice(monthPrefix.length))] = value as MonthContent;
  return {
    year: diary.year,
    // A wall calendar runs January to December and has landscape pages.
    startMonth: isCalendar ? 1 : diary.startMonth,
    orientation: isCalendar ? 'landscape' : diary.orientation,
    coverMode: diary.coverMode,
    notesPages: diary.notesPages,
    theme: getPreset(diary.themeId) ?? CLASSIC,
    settings,
    weeks: isCalendar ? {} : weeks,
    ...(isCalendar
      ? {
          calendar: {
            paper: diary.paper ?? 'A5',
            weekStart: settings.calendarWeekStart ?? 0,
            months,
          },
        }
      : {}),
    events: data<{ items: DiaryEvent[] }>(`diary:${diary.id}:events`)?.items ?? [],
    birthdays: lists
      ? uniqueById(
          lists.birthdays.flatMap((id) => data<{ items: Birthday[] }>(`list:${id}`)?.items ?? []),
        )
      : (data<{ items: Birthday[] }>('birthdays')?.items ?? []),
    // A diary that doesn't start in January also covers part of the next year, so that year's calendars come too.
    schoolCalendars: chosenCalendars(
      lists
        ? lists.schools
            .flatMap((id) => data<{ calendars: SchoolCalendar[] }>(`list:${id}`)?.calendars ?? [])
            .filter(
              (c) => c.year === diary.year || (diary.startMonth !== 1 && c.year === diary.year + 1),
            )
        : [diary.year, ...(diary.startMonth === 1 ? [] : [diary.year + 1])].flatMap(
            (y) => data<{ calendars: SchoolCalendar[] }>(`schoolCalendars:${y}`)?.calendars ?? [],
          ),
      data<DiarySettings>(`diary:${diary.id}:settings`)?.schoolCalendarIds,
    ),
  };
}

/** The calendars a diary shows: the ones she chose (in the order she chose them), else the first few of its years. */
export function chosenCalendars(
  all: SchoolCalendar[],
  ids: string[] | undefined,
): SchoolCalendar[] {
  const picked = ids ? ids.flatMap((id) => all.filter((c) => c.id === id)) : all;
  return picked.slice(0, MAX_SCHOOL_CALENDARS);
}

const uniqueById = <T extends { id: string }>(items: T[]): T[] => {
  const seen = new Set<string>();
  return items.filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
};
