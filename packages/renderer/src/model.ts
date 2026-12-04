import type { Orientation, Paper } from './print/geometry.js';
import type { SchoolCalendar } from './dates/schoolCalendars.js';
import type { LocalDate } from './dates/local.js';
import type { StickerTint } from './stickers/types.js';
import type { FontOverrides, Theme } from './theme/types.js';

/** Birthdays are month/day plus an optional year, with the age worked out for each day's own year. */
export interface Birthday {
  id: string;
  name: string;
  month: number;
  day: number;
  year?: number;
  /**
   * A small photo of the person. It appears in their birthday's day block every year, in every
   * diary (birthdays are shared, DD-21), unless the diary switches birthday photos off.
   */
  photo?: BirthdayPhoto;
}

/** How a small photo in a day is cut: round for a face, or a square crop. Both fill the shape around `focus`. */
export type DayPhotoShape = 'round' | 'square';

export interface BirthdayPhoto {
  imageId: string;
  shape: DayPhotoShape;
  /** 0–100, where the photo's focus sits inside the crop. */
  focus: { x: number; y: number };
}

export interface DiaryEvent {
  id: string;
  date: LocalDate;
  text: string;
}

/** Phase 1 has uploaded-image stickers only; the built-in vector set arrives in Phase 5. */
/** A small picture in a day block. */
export interface DayImage {
  imageId: string;
  /**
   * `round` or `square` crop the picture to fill that shape around `focus`, which is right for a
   * photo of a person. Left out, the picture is shown whole and fitted in the space (right for a
   * transparent sticker).
   */
  shape?: DayPhotoShape;
  focus?: { x: number; y: number };
}

/** A picture she added to a day by hand (an uploaded sticker, or a photo). */
export interface Sticker extends DayImage {
  id: string;
}

/** A small photo placed in a day by hand: round by default, with the focus in the middle. */
export function newDayPhoto(id: string, imageId: string, shape: DayPhotoShape = 'round'): Sticker {
  return { id, imageId, shape, focus: { x: 50, y: 50 } };
}

/** A photo attached to a birthday: round by default, with the focus in the middle. */
export function newBirthdayPhoto(imageId: string, shape: DayPhotoShape = 'round'): BirthdayPhoto {
  return { imageId, shape, focus: { x: 50, y: 50 } };
}

/** A built-in sticker placed in a day (DD-25): which one, and how it is coloured. It uses no photo from the library. */
export interface DayMark {
  id: string;
  /** The sticker's id in the built-in set (stickers/catalogue.ts). */
  sticker: string;
  tint: StickerTint;
}

export const MAX_DAY_PICTURES = 3;

export interface DayContent {
  /** Typed text, in the entry font, on the writing lines (never shrunk, G-05). */
  text: string;
  /** Her own pictures: photos and uploaded stickers, by library id. */
  stickers: Sticker[];
  /** Built-in stickers, drawn as vectors. Weeks saved before these existed have none. */
  marks?: DayMark[];
}

/**
 * A new photo starts as `fill` with the focus in the middle: the photo covers the frame and she can
 * drag the focus point to choose what stays in view. `fit` (show all of it) is one tap away.
 */
export const DEFAULT_PHOTO_FIT = 'fill' as const;
export const DEFAULT_PHOTO_FOCUS = { x: 50, y: 50 } as const;

export function newPhotoPlacement(imageId: string): PhotoPlacement {
  return { imageId, fit: DEFAULT_PHOTO_FIT, focus: { ...DEFAULT_PHOTO_FOCUS } };
}

export interface PhotoPlacement {
  imageId: string;
  fit: 'fill' | 'fit';
  /** 0–100 */
  focus: { x: number; y: number };
}

export interface WeekContent {
  photo?: PhotoPlacement;
  caption?: string;
  /** Monday to Sunday; a missing entry is an empty day. */
  days?: Partial<Record<number, DayContent>>;
}

export type CoverLayout = 'full-photo' | 'framed' | 'title-only';
export type BackLayout = 'text' | 'photo-text';
export type PlannerLayout = 'two-column' | 'seven-column';

export interface DiarySettings {
  title: string;
  subtitle?: string;
  cover: { layout: CoverLayout; photo?: PhotoPlacement };
  back: { layout: BackLayout; text: string; photo?: PhotoPlacement };
  /** Landscape only (DD-11). */
  plannerLayout: PlannerLayout;
  /**
   * Portrait only: Saturday and Sunday sit side by side in the last row, so the weekdays get taller blocks. Off by
   * default, so a diary keeps its 7 equal day blocks unless she chooses this (DD-12).
   */
  weekendTogether?: boolean;
  frontMatter: {
    owner: string;
    phone: string;
    address: string[];
    /** Writable lines under "Key contacts". */
    contactLines: number;
  };
  /**
   * Which school calendars this diary shows (up to three, DD-22). Not set means the first three of its year,
   * so a diary made before this choice existed keeps what it showed.
   */
  schoolCalendarIds?: string[];
  /** Which birthday lists and school-calendar lists the diary shows, by list id. Not set means every list its owner owns. */
  birthdayListIds?: string[];
  schoolListIds?: string[];
  /** Fonts she picked in the settings, on top of the look's own (a missing role keeps the look's font). */
  fontOverrides?: FontOverrides;
  showPublicHolidays: boolean;
  /** Single holidays she has hidden in this diary. */
  hiddenHolidays: LocalDate[];
  showDst: boolean;
  showSchoolHolidayTint: boolean;
  /** Day names in the planner: "Mon" or "Monday". A name that doesn't fit a narrow day stays short. */
  dayNames: DayNameStyle;
  /** Show birthday photos in the planner (a photo attached to a birthday appears on that day). */
  showBirthdayPhotos: boolean;
  /** A wall calendar's first day of the week: 0 = Sunday (the default), 1 = Monday (DD-33). */
  calendarWeekStart?: 0 | 1;
}

export type DayNameStyle = 'short' | 'full';

/** The fonts she picked for a diary: `fontOverrides` on the document when set (tests, tools), else the saved setting. */
export const fontOverridesOf = (doc: Pick<DiaryDoc, 'fontOverrides' | 'settings'>) =>
  doc.fontOverrides ?? doc.settings.fontOverrides;

/** A new diary's settings: a full-photo cover, a text back cover, blank front matter, everything shown. */
export function defaultSettings(title: string): DiarySettings {
  return {
    title,
    cover: { layout: 'full-photo' },
    back: { layout: 'text', text: '' },
    plannerLayout: 'two-column',
    frontMatter: { owner: '', phone: '', address: [], contactLines: 4 },
    showPublicHolidays: true,
    hiddenHolidays: [],
    showDst: true,
    showSchoolHolidayTint: true,
    dayNames: 'short',
    showBirthdayPhotos: true,
  };
}

export type CoverMode = 'combined' | 'separate';

/** One month of a wall calendar (DD-33): its photo, an optional caption, and the days people wrote on. */
export interface MonthContent {
  photo?: PhotoPlacement;
  caption?: string;
  /** Keyed by day of the month, 1 to 31; a missing entry is an empty day. */
  days?: Partial<Record<number, DayContent>>;
}

/** What makes a diary a wall calendar (DD-33). A calendar is a DiaryDoc with this set, landscape pages and January as its start month. */
export interface CalendarOptions {
  /** The page size: A5 landscape pages on A4 sheets, A4 landscape pages on A3 sheets. */
  paper: Paper;
  /** 0 = the week starts on Sunday (the default), 1 = Monday. */
  weekStart: 0 | 1;
  /** Keyed by month, 1 to 12. */
  months: Record<number, MonthContent>;
}

export const MAX_SCHOOL_CALENDARS = 3;
export const NOTES_PAGES_DEFAULT = 4;
export const NOTES_PAGES_MIN = 2;
export const NOTES_PAGES_MAX = 8;

/** Everything the renderer needs to draw any page of one diary. */
export interface DiaryDoc {
  year: number;
  startMonth: number;
  orientation: Orientation;
  coverMode: CoverMode;
  /** Minimum notes pages; padding may add one more to keep sides and parity right (DD-14). */
  notesPages: number;
  theme: Theme;
  fontOverrides?: FontOverrides;
  settings: DiarySettings;
  /** Keyed by week number (1..N). */
  weeks: Record<number, WeekContent>;
  events: DiaryEvent[];
  birthdays: Birthday[];
  /** The calendars this diary shows (at most MAX_SCHOOL_CALENDARS distinct names). */
  schoolCalendars: SchoolCalendar[];
  /** Set for a wall calendar (DD-33); a diary leaves it out. */
  calendar?: CalendarOptions;
}
