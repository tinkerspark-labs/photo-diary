import { describe, expect, it } from 'vitest';
import { actYear, actYearsAvailable } from '../src/dates/act/index.js';
import { dstChangeOn, dstChangesInYear } from '../src/dates/dst.js';
import {
  dayItems,
  dayShading,
  eventLine,
  isTintedSchoolHoliday,
  type EventContext,
} from '../src/dates/events.js';
import { holidayDataGaps, holidayDataNotes, holidaysOn } from '../src/dates/holidays.js';
import { compareDates, isValidDate, isWeekend, weekdayIndex } from '../src/dates/local.js';
import {
  blankCalendar,
  differencesFromAct,
  importActCalendar,
  isSchoolHoliday,
  resetToAct,
  validateCalendar,
  type SchoolCalendar,
} from '../src/dates/schoolCalendars.js';
import { MAX_SCHOOL_CALENDARS, type Birthday } from '../src/model.js';

describe('built-in ACT data (G-12)', () => {
  it('covers 2026 to 2028 and records its source and a checked-on date', () => {
    expect(actYearsAvailable()).toEqual([2026, 2027, 2028]);
    for (const y of actYearsAvailable()) {
      const d = actYear(y)!;
      expect(d.year).toBe(y);
      expect(d.region).toBe('ACT');
      expect(d.source.holidays).toMatch(/^https:\/\/www\.act\.gov\.au\//);
      expect(d.source.schoolTerms).toMatch(/^https:\/\/www\.act\.gov\.au\//);
      expect(isValidDate(d.checkedOn)).toBe(true);
      expect(isValidDate(d.pageLastUpdated)).toBe(true);
    }
  });
  it('every date is real, in its own year, sorted, and not repeated', () => {
    for (const y of actYearsAvailable()) {
      const d = actYear(y)!;
      const dates = d.publicHolidays.map((h) => h.date);
      for (const date of dates) {
        expect(isValidDate(date), date).toBe(true);
        expect(date.startsWith(String(y)), date).toBe(true);
      }
      expect(dates).toEqual([...dates].sort());
      expect(new Set(dates).size).toBe(dates.length);
      for (const h of d.publicHolidays) expect(h.name.length).toBeGreaterThan(2);
    }
  });
  it("terms are in order, don't overlap, start on weekdays and end on Thursdays or Fridays", () => {
    for (const y of actYearsAvailable()) {
      const terms = actYear(y)!.schoolTerms;
      expect(terms.map((t) => t.term)).toEqual([1, 2, 3, 4]);
      terms.forEach((t, i) => {
        expect(compareDates(t.start, t.end)).toBeLessThan(0);
        expect(isWeekend(t.start)).toBe(false);
        expect([3, 4]).toContain(weekdayIndex(t.end));
        if (i > 0) expect(compareDates(terms[i - 1]!.end, t.start)).toBeLessThan(0);
        if (t.newStudentsStart)
          expect(compareDates(t.newStudentsStart, t.start)).toBeLessThanOrEqual(0);
      });
      for (const f of actYear(y)!.studentFreeDays) expect(isWeekend(f.date), f.date).toBe(false);
    }
  });
  it('2027 matches the figures on the ACT Government page (checked 14 Nov 2026)', () => {
    const hol = Object.fromEntries(actYear(2027)!.publicHolidays.map((h) => [h.date, h.name]));
    expect(hol['2027-01-01']).toBe("New Year's Day");
    expect(hol['2027-01-26']).toBe('Australia Day');
    expect(hol['2027-03-08']).toBe('Canberra Day');
    expect(hol['2027-03-26']).toBe('Good Friday');
    expect(hol['2027-04-25']).toBe('ANZAC Day');
    expect(hol['2027-04-26']).toBe('ANZAC Day (additional day)'); // Anzac Day is a Sunday
    expect(hol['2027-06-14']).toBe("King's Birthday");
    expect(hol['2027-12-27']).toBe('Christmas Day (additional day)');
    expect(hol['2027-12-28']).toBe('Boxing Day (additional day)');
    const t = actYear(2027)!.schoolTerms;
    expect(t.map((x) => [x.start, x.end])).toEqual([
      ['2027-02-02', '2027-04-09'],
      ['2027-04-28', '2027-07-02'],
      ['2027-07-20', '2027-09-24'],
      ['2027-10-12', '2027-12-17'],
    ]);
    expect(t[0]!.newStudentsStart).toBe('2027-02-01');
  });
  it('week 1 of the 2027 diary shows the 2026 Boxing Day holiday on Mon 28 Dec 2026', () => {
    expect(holidaysOn('2026-12-28').map((h) => h.name)).toEqual(['Boxing Day (additional day)']);
  });
  it('can hide a single holiday', () => {
    expect(holidaysOn('2027-03-08', ['2027-03-08'])).toEqual([]);
    expect(holidaysOn('2027-03-08')).toHaveLength(1);
  });
  it('never guesses: a year with no data says so', () => {
    expect(holidaysOn('2029-01-01')).toEqual([]);
    expect(holidayDataGaps('2028-12-25', '2029-01-07')).toEqual([
      { year: 2029, message: 'No holiday data for 2029' },
    ]);
    expect(holidayDataGaps('2026-12-28', '2028-01-02')).toEqual([]);
    expect(holidayDataNotes('2028-12-25', '2029-01-07')[1]).toBe('No holiday data for 2029');
    expect(holidayDataNotes('2027-01-01', '2027-12-31')).toEqual([
      '2026 holiday data checked on 2026-11-14',
      '2027 holiday data checked on 2026-11-14',
      '2028 holiday data checked on 2026-11-14',
    ]);
  });
});

describe('daylight saving rule (ACT)', () => {
  it('ends on the first Sunday in April and starts on the first Sunday in October, 2025 to 2050', () => {
    for (let y = 2025; y <= 2050; y++) {
      const [ends, starts] = dstChangesInYear(y);
      expect(ends!.kind).toBe('ends');
      expect(starts!.kind).toBe('starts');
      for (const [c, month] of [
        [ends!, '04'],
        [starts!, '10'],
      ] as const) {
        expect(weekdayIndex(c.date), c.date).toBe(6);
        expect(c.date.slice(0, 7)).toBe(`${y}-${month}`);
        expect(Number(c.date.slice(8))).toBeLessThanOrEqual(7);
      }
    }
  });
  it('matches the ACT page for 2026 (starts Sunday 4 October)', () => {
    expect(dstChangesInYear(2026)[1]!.date).toBe('2026-10-04');
    expect(dstChangeOn('2026-10-04')?.kind).toBe('starts');
    expect(dstChangeOn('2026-10-05')).toBeUndefined();
  });
});

describe('school calendars', () => {
  const meta = { id: 'c1', name: 'ACT public schools', colour: '#3366aa' };
  const act = () => importActCalendar(2027, meta)!;

  it('imports the ACT public terms and student-free days as a starting point', () => {
    const c = act();
    expect(c.importedFromAct).toBe(true);
    expect(c.terms).toHaveLength(4);
    expect(c.schoolDays).toHaveLength(4);
    expect(differencesFromAct(c)).toEqual([]);
    expect(validateCalendar(c).filter((i) => i.level === 'error')).toEqual([]);
  });
  it('has no import for a year with no data (G-12), and a blank calendar is allowed', () => {
    expect(importActCalendar(2030, meta)).toBeUndefined();
    expect(blankCalendar(2030, meta).terms).toEqual([]);
  });
  it('shows where it differs from ACT public, in plain words', () => {
    const c = act();
    c.terms[1] = { ...c.terms[1]!, start: '2027-04-29', end: '2027-06-30' };
    c.schoolDays.push({ date: '2027-03-12', name: 'Sports carnival' });
    c.schoolDays = c.schoolDays.filter((d) => d.date !== '2027-07-19');
    const diff = differencesFromAct(c);
    expect(diff).toContain('Term 2 starts 1 day later than ACT public');
    expect(diff).toContain('Term 2 ends 2 days earlier than ACT public');
    expect(diff).toContain('Extra school day: Sports carnival (Fri 12 Mar)');
    expect(diff).toContain('ACT public schools have a student-free day on Mon 19 Jul');
  });
  it('resets to the ACT dates, keeping its name and colour', () => {
    const c: SchoolCalendar = {
      ...act(),
      name: "Anna's school",
      terms: [{ term: 1, start: '2027-02-09', end: '2027-04-01' }],
    };
    const r = resetToAct(c)!;
    expect(r.name).toBe("Anna's school");
    expect(r.colour).toBe(c.colour);
    expect(r.id).toBe(c.id);
    expect(differencesFromAct(r)).toEqual([]);
  });
  it('validates order, overlap, year and real dates', () => {
    const c = act();
    c.terms = [
      { term: 1, start: '2027-04-09', end: '2027-02-02' },
      { term: 2, start: '2027-04-28', end: '2027-07-02' },
      { term: 3, start: '2027-06-30', end: '2027-09-24' },
      { term: 4, start: '2028-01-04', end: '2027-12-17' },
    ];
    const msgs = validateCalendar(c).map((i) => i.message);
    expect(msgs).toContain('Term 1 ends before it starts');
    expect(msgs).toContain('Term 3 overlaps Term 2');
    expect(msgs).toContain('Term 4 is outside 2027');
    expect(validateCalendar(c).every((i) => i.level === 'error' || i.level === 'warning')).toBe(
      true,
    );
    c.terms = [c.terms[1]!, { term: 1, start: '2027-02-02', end: '2027-04-09' }];
    expect(validateCalendar(c).map((i) => i.message)).toContain(
      'Term 1 is out of order (it should come after Term 2)',
    );
  });
  it('warns about weekends and public holidays', () => {
    const c = act();
    c.terms[0] = { ...c.terms[0]!, start: '2027-02-06' }; // Saturday
    c.schoolDays.push({ date: '2027-03-08', name: 'Pupil-free day' }); // Canberra Day
    const w = validateCalendar(c)
      .filter((i) => i.level === 'warning')
      .map((i) => i.message);
    expect(w).toContain('Term 1 starts (Sat 6 Feb) falls on a weekend');
    expect(w).toContain('"Pupil-free day" (Mon 8 Mar) falls on a public holiday, Canberra Day');
  });
  it('finds school holidays (outside every term)', () => {
    const c = act();
    expect(isSchoolHoliday('2027-01-20', c)).toBe(true); // summer holidays
    expect(isSchoolHoliday('2027-03-10', c)).toBe(false);
    expect(isSchoolHoliday('2027-04-15', c)).toBe(true); // between Term 1 and Term 2
    expect(isSchoolHoliday('2027-12-20', c)).toBe(true);
    expect(isSchoolHoliday('2026-12-28', c)).toBe(false); // other year: no data, so not guessed
  });
});

describe('event line', () => {
  const anna: Birthday = { id: 'b1', name: 'Anna', month: 1, day: 4, year: 2022 };
  const leap: Birthday = { id: 'b2', name: 'Leo', month: 2, day: 29, year: 2020 };
  const settings = {
    showPublicHolidays: true,
    hiddenHolidays: [],
    showDst: true,
    showSchoolHolidayTint: true,
  };
  const ctx = (extra: Partial<EventContext> = {}): EventContext => ({
    birthdays: [anna, leap],
    events: [],
    settings,
    schoolCalendars: [],
    ...extra,
  });

  it("shows a birthday with the age worked out from that day's year", () => {
    expect(eventLine(dayItems('2027-01-04', ctx()))).toBe('Anna turns 5');
    expect(eventLine(dayItems('2028-01-04', ctx()))).toBe('Anna turns 6');
  });
  it('shows a birthday without a birth year as "Name\'s birthday"', () => {
    const c = ctx({ birthdays: [{ id: 'x', name: 'Nan', month: 3, day: 9 }] });
    expect(eventLine(dayItems('2027-03-09', c))).toBe("Nan's birthday");
  });
  it('never shows a birthday before the year of birth', () => {
    expect(dayItems('2021-01-04', ctx())).toEqual([]);
    expect(dayItems('2022-01-04', ctx())).toEqual([]);
  });
  it('shows 29 Feb on 28 Feb in non-leap years and on 29 Feb in leap years', () => {
    expect(eventLine(dayItems('2027-02-28', ctx()))).toBe('Leo turns 7');
    expect(eventLine(dayItems('2028-02-28', ctx()))).toBe('');
    expect(eventLine(dayItems('2028-02-29', ctx()))).toBe('Leo turns 8');
  });
  it('shows birthdays on the adjacent-year days of the first and last weeks', () => {
    const b: Birthday = { id: 'b3', name: 'Tom', month: 12, day: 28, year: 2010 };
    expect(eventLine(dayItems('2026-12-28', ctx({ birthdays: [b] })))).toBe(
      'Tom turns 16 · Boxing Day (additional day)',
    );
  });
  it('puts events and birthdays before holidays, term markers and daylight saving', () => {
    const c = ctx({
      events: [{ id: 'e1', date: '2027-01-04', text: 'Dentist 3:30' }],
      schoolCalendars: [act2027()],
    });
    expect(eventLine(dayItems('2027-01-04', c))).toBe('Dentist 3:30 · Anna turns 5');
    expect(eventLine(dayItems('2027-03-08', c))).toBe('Canberra Day');
    expect(eventLine(dayItems('2027-04-04', c))).toBe('Daylight saving ends, clocks back 1 hr');
    expect(
      eventLine(dayItems('2027-04-04', ctx({ settings: { ...settings, showDst: false } }))),
    ).toBe('');
  });
  it('can hide public holidays altogether', () => {
    const c = ctx({ settings: { ...settings, showPublicHolidays: false } });
    expect(dayItems('2027-03-08', c)).toEqual([]);
  });
  it('marks term starts, ends and school days, naming the school only when several are shown', () => {
    const one = ctx({ schoolCalendars: [act2027()] });
    expect(eventLine(dayItems('2027-02-02', one))).toBe('Term 1 starts');
    expect(eventLine(dayItems('2027-02-01', one))).toBe('Term 1 starts (new students)');
    expect(eventLine(dayItems('2027-04-09', one))).toBe('Term 1 ends');
    expect(eventLine(dayItems('2027-04-27', one))).toBe('Student-free day (teachers start Term 2)');
    const two = ctx({
      schoolCalendars: [act2027(), { ...act2027(), id: 'c2', name: "Tom's school" }],
    });
    expect(eventLine(dayItems('2027-02-02', two))).toBe(
      "Term 1 starts · Anna's school, Tom's school",
    );
    const differs = {
      ...act2027(),
      id: 'c3',
      name: "Tom's school",
      terms: act2027().terms.map((t, i) => (i === 0 ? { ...t, start: '2027-02-03' } : t)),
    };
    const three = ctx({ schoolCalendars: [act2027(), differs] });
    expect(eventLine(dayItems('2027-02-02', three))).toBe("Term 1 starts · Anna's school");
    expect(eventLine(dayItems('2027-02-03', three))).toBe("Term 1 starts · Tom's school");
  });
  it('tints school holiday days only when the toggle is on', () => {
    const c = ctx({ schoolCalendars: [act2027()] });
    expect(isTintedSchoolHoliday('2027-01-20', c)).toBe(true);
    expect(isTintedSchoolHoliday('2027-03-10', c)).toBe(false);
    expect(
      isTintedSchoolHoliday(
        '2027-01-20',
        ctx({
          settings: { ...settings, showSchoolHolidayTint: false },
          schoolCalendars: [act2027()],
        }),
      ),
    ).toBe(false);
  });
  it('allows at most three school calendars on a diary', () => {
    expect(MAX_SCHOOL_CALENDARS).toBe(3);
  });
});

function act2027(): SchoolCalendar {
  return importActCalendar(2027, { id: 'c1', name: "Anna's school", colour: '#3366aa' })!;
}

describe('holiday data gaps cover the weeks a diary touches (G-12)', () => {
  it('a 2026 diary starts on Mon 29 Dec 2025, so 2025 with no data is reported', () => {
    expect(holidayDataGaps('2026-01-01', '2026-12-31').map((g) => g.year)).toEqual([2025]);
    expect(holidayDataNotes('2026-01-01', '2026-12-31')[0]).toBe('No holiday data for 2025');
  });
  it('a 2030 diary runs from December 2029 to January 2031, so all three years are reported', () => {
    expect(holidayDataGaps('2030-01-01', '2030-12-31').map((g) => g.year)).toEqual([
      2029, 2030, 2031,
    ]);
  });
  it('a 2027 diary needs only 2026, 2027 and 2028, which we have', () => {
    expect(holidayDataGaps('2027-01-01', '2027-12-31')).toEqual([]);
  });
});

describe('holiday shading (every public holiday the same way)', () => {
  const settings = {
    showPublicHolidays: true,
    hiddenHolidays: [],
    showDst: true,
    showSchoolHolidayTint: true,
  };
  const ctx = (o: Partial<EventContext> = {}): EventContext => ({
    birthdays: [],
    events: [],
    settings,
    schoolCalendars: [],
    ...o,
  });

  it('shades Mon 28 Dec 2026 (Boxing Day, additional day) exactly like Fri 1 Jan 2027, with no school calendar involved', () => {
    expect(dayShading('2026-12-28', ctx()).publicHoliday).toBe(true);
    expect(dayShading('2027-01-01', ctx()).publicHoliday).toBe(true);
    expect(dayShading('2026-12-28', ctx())).toEqual(dayShading('2027-01-01', ctx()));
  });
  it('does the same with a school calendar shown, where only one of the two falls in the school year', () => {
    const cals = [importActCalendar(2027, { id: 'c', name: 'ACT', colour: '#000000' })!];
    expect(dayShading('2026-12-28', ctx({ schoolCalendars: cals })).publicHoliday).toBe(true);
    expect(dayShading('2027-01-01', ctx({ schoolCalendars: cals })).publicHoliday).toBe(true);
    expect(dayShading('2027-01-01', ctx({ schoolCalendars: cals })).schoolHoliday).toBe(true);
    expect(dayShading('2026-12-28', ctx({ schoolCalendars: cals })).schoolHoliday).toBe(false);
  });
  it('shades every public holiday of every year we have data for', () => {
    for (const y of actYearsAvailable()) {
      for (const h of actYear(y)!.publicHolidays)
        expect(dayShading(h.date, ctx()).publicHoliday, h.date).toBe(true);
    }
  });
  it('shades nothing on an ordinary day, and honours the switches', () => {
    expect(dayShading('2027-03-10', ctx())).toEqual({ publicHoliday: false, schoolHoliday: false });
    expect(
      dayShading('2027-03-08', ctx({ settings: { ...settings, showPublicHolidays: false } }))
        .publicHoliday,
    ).toBe(false);
    expect(
      dayShading('2027-03-08', ctx({ settings: { ...settings, hiddenHolidays: ['2027-03-08'] } }))
        .publicHoliday,
    ).toBe(false);
  });
});
