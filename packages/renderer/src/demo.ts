import { buildWeeks } from './calendar.js';
import { addDays } from './dates/local.js';
import { importActCalendar } from './dates/schoolCalendars.js';
import {
  newBirthdayPhoto,
  newDayPhoto,
  type CoverMode,
  type DayContent,
  type DiaryDoc,
  type MonthContent,
  type PhotoPlacement,
  type PlannerLayout,
  type WeekContent,
} from './model.js';
import type { Orientation, Paper } from './print/geometry.js';
import { CLASSIC } from './theme/presets.js';
import type { Theme } from './theme/types.js';

/** Image ids the demo diary refers to; the host supplies pictures for them (see apps/server/src/dev/demoImages.ts). */
export const DEMO_PHOTO_IDS = [
  'demo-photo-1',
  'demo-photo-2',
  'demo-photo-3',
  'demo-photo-4',
  'demo-photo-5',
  'demo-photo-6',
];
export const DEMO_STICKER_ID = 'demo-sticker';

export interface DemoOptions {
  year?: number;
  startMonth?: number;
  orientation?: Orientation;
  coverMode?: CoverMode;
  plannerLayout?: PlannerLayout;
  /** Portrait: Saturday and Sunday side by side. */
  weekendTogether?: boolean;
  theme?: Theme;
  notesPages?: number;
  coverLayout?: DiaryDoc['settings']['cover']['layout'];
  backLayout?: DiaryDoc['settings']['back']['layout'];
  dayNames?: DiaryDoc['settings']['dayNames'];
}

const SAMPLE_TEXT = [
  "Swimming lesson after school, then tea at Nan and Pop's.",
  'Dentist at 3:30. Remember the library books!',
  'Parent-teacher night. Ask about the reading group and the excursion forms that are due next week.',
  'Quiet day at home. Baked banana bread and read the new book together.',
  'Picnic by the lake if the weather holds.',
  'Soccer practice 4pm, grocery shop, and a very long note that keeps going and going so that it fills every writing line in the day block and has to be cut off with an ellipsis at the end of the last line available to it.',
];

/**
 * A realistic 2027 demo diary (fake family details, generated photos) used by the tests, the
 * render CLI, `npm run seed` and the review sheets, so screens and exports can be checked
 * without her real photos (DD-27).
 */
export function buildDemoDoc(o: DemoOptions = {}): DiaryDoc {
  const year = o.year ?? 2027;
  const startMonth = o.startMonth ?? 1;
  const weeks: Record<number, WeekContent> = {};
  const all = buildWeeks(year, startMonth);
  all.forEach((w, i) => {
    const portrait = i % 3 === 1; // mix of portrait and landscape photos
    const photo: PhotoPlacement = {
      imageId: DEMO_PHOTO_IDS[i % DEMO_PHOTO_IDS.length]!,
      fit: i % 11 === 5 ? 'fit' : 'fill',
      focus: { x: portrait ? 50 : 40 + (i % 5) * 5, y: 45 },
    };
    const days: Record<number, DayContent> = {};
    // Fill most days of the first six weeks, and some days after that.
    [0, 1, 2, 3, 4, 5, 6].forEach((d) => {
      if (i < 6 ? (d + i) % 7 !== 6 : (d * 3 + i) % 5 === 0) {
        days[d] = { text: SAMPLE_TEXT[(d + i) % SAMPLE_TEXT.length]!, stickers: [] };
      }
    });
    if (i === 1)
      days[0] = { text: SAMPLE_TEXT[0]!, stickers: [{ id: 's1', imageId: DEMO_STICKER_ID }] };
    if (i === 4) {
      days[3] = {
        text: SAMPLE_TEXT[4]!,
        stickers: [newDayPhoto('p5', DEMO_PHOTO_IDS[5]!, 'square')],
      };
    }
    weeks[w.n] = {
      photo,
      caption:
        i % 4 === 0
          ? 'A lovely week at the lake'
          : i % 4 === 2
            ? "Anna's first day of swimming lessons, and a very long caption that will need to be cut off"
            : undefined,
      days,
    };
  });

  const school = importActCalendar(year, {
    id: 'cal-anna',
    name: "Anna's school",
    colour: '#3b6ea5',
  });
  if (school && school.terms[1])
    school.terms[1] = { ...school.terms[1], start: addDays(school.terms[1].start, 1) };

  return {
    year,
    startMonth,
    orientation: o.orientation ?? 'portrait',
    coverMode: o.coverMode ?? 'combined',
    notesPages: o.notesPages ?? 4,
    theme: o.theme ?? CLASSIC,
    settings: {
      title: 'Our Year at the Lake',
      subtitle: undefined,
      cover: {
        layout: o.coverLayout ?? 'full-photo',
        photo: { imageId: DEMO_PHOTO_IDS[0]!, fit: 'fill', focus: { x: 50, y: 50 } },
      },
      back: {
        layout: o.backLayout ?? 'text',
        text: 'Every week is a small adventure. Write it down, stick it in, and keep the photos that make you smile.',
        photo: { imageId: DEMO_PHOTO_IDS[3]!, fit: 'fill', focus: { x: 50, y: 50 } },
      },
      plannerLayout: o.plannerLayout ?? 'two-column',
      weekendTogether: o.weekendTogether ?? false,
      frontMatter: {
        owner: 'Jess Morgan',
        phone: '0400 000 000',
        address: ['12 Example Street', 'Canberra ACT 2600'],
        contactLines: 4,
      },
      showPublicHolidays: true,
      hiddenHolidays: [],
      showDst: true,
      showSchoolHolidayTint: true,
      dayNames: o.dayNames ?? 'short',
      showBirthdayPhotos: true,
    },
    weeks,
    events: [
      { id: 'e1', date: `${year}-01-07`, text: 'Dentist 3:30' },
      { id: 'e2', date: `${year}-03-20`, text: 'School fair' },
      { id: 'e3', date: `${year}-06-12`, text: 'Mum & Dad anniversary dinner' },
      { id: 'e4', date: `${year}-09-04`, text: 'Footy final at the oval' },
    ],
    birthdays: [
      {
        id: 'b1',
        name: 'Anna',
        month: 1,
        day: 4,
        year: year - 5,
        photo: newBirthdayPhoto(DEMO_PHOTO_IDS[4]!),
      },
      {
        id: 'b2',
        name: 'Tom',
        month: 5,
        day: 18,
        year: year - 8,
        photo: newBirthdayPhoto(DEMO_PHOTO_IDS[2]!, 'square'),
      },
      { id: 'b3', name: 'Nan', month: 8, day: 2 },
      { id: 'b4', name: 'Leo', month: 2, day: 29, year: 2020 },
      { id: 'b5', name: 'Alex', month: 12, day: 28, year: 1988 },
    ],
    schoolCalendars: school ? [school] : [],
  };
}

export interface DemoCalendarOptions {
  year?: number;
  /** The page size: A5 landscape pages on A4 sheets (the default), or A4 landscape pages on A3 sheets. */
  paper?: Paper;
  weekStart?: 0 | 1;
  theme?: Theme;
  notesPages?: number;
}

const MONTH_CAPTIONS = [
  'Summer at the lake',
  undefined,
  'Back to school',
  undefined,
  "Tom's birthday month",
  undefined,
  'Winter holidays',
  undefined,
  'Spring flowers',
  undefined,
  'Footy finals',
  "Christmas at Nan and Pop's, with a very long caption that has to be cut off",
];

/**
 * A realistic 2027 wall calendar (DD-33) for the tests, the render CLI and the review sheets: the demo diary's
 * birthdays, events and school calendar, a photo for every month, and some days with writing and small photos.
 */
export function buildDemoCalendar(o: DemoCalendarOptions = {}): DiaryDoc {
  const base = buildDemoDoc({
    year: o.year ?? 2027,
    orientation: 'landscape',
    theme: o.theme,
    coverMode: 'combined',
  });
  const months: Record<number, MonthContent> = {};
  for (let m = 1; m <= 12; m++) {
    const days: Record<number, DayContent> = {
      3: { text: SAMPLE_TEXT[(m + 1) % SAMPLE_TEXT.length]!, stickers: [] },
      9: { text: SAMPLE_TEXT[m % SAMPLE_TEXT.length]!, stickers: [] },
      17: {
        text: SAMPLE_TEXT[(m + 2) % SAMPLE_TEXT.length]!,
        stickers: [newDayPhoto(`p${m}`, DEMO_PHOTO_IDS[m % DEMO_PHOTO_IDS.length]!, 'round')],
      },
    };
    // The long note in every fifth month, to prove it is cut off and never shrunk.
    if (m % 5 === 0) days[24] = { text: SAMPLE_TEXT[5]!, stickers: [] };
    months[m] = {
      photo: {
        imageId: DEMO_PHOTO_IDS[(m - 1) % DEMO_PHOTO_IDS.length]!,
        fit: m % 7 === 3 ? 'fit' : 'fill',
        focus: { x: 40 + (m % 5) * 5, y: 45 },
      },
      caption: MONTH_CAPTIONS[m - 1],
      days,
    };
  }
  return {
    ...base,
    startMonth: 1,
    orientation: 'landscape',
    notesPages: o.notesPages ?? 2,
    weeks: {},
    calendar: { paper: o.paper ?? 'A5', weekStart: o.weekStart ?? 0, months },
  };
}
