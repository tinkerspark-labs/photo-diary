import { describe, expect, it } from 'vitest';
import {
  buildWeeks,
  diaryFileLabel,
  diarySpan,
  weekMonthLabel,
  weekRangeLabel,
} from '../src/calendar.js';
import { addDays, diffDays, weekdayIndex } from '../src/dates/local.js';

describe('weeks (DD-13, G-03)', () => {
  it('every year 2025 to 2050 (any start month): Monday starts, no gaps, covers the whole span', () => {
    for (let year = 2025; year <= 2050; year++) {
      for (let startMonth = 1; startMonth <= 12; startMonth++) {
        const { first, last } = diarySpan(year, startMonth);
        const weeks = buildWeeks(year, startMonth);
        expect(weeks[0]!.days[0]).toBeDefined();
        weeks.forEach((w, i) => {
          expect(w.n).toBe(i + 1);
          expect(weekdayIndex(w.monday), `${year}/${startMonth} week ${w.n}`).toBe(0);
          expect(w.days).toHaveLength(7);
          if (i > 0) expect(diffDays(w.monday, weeks[i - 1]!.monday)).toBe(7);
        });
        const firstWeek = weeks[0]!;
        const lastWeek = weeks[weeks.length - 1]!;
        expect(diffDays(first, firstWeek.monday)).toBeGreaterThanOrEqual(0);
        expect(diffDays(first, firstWeek.monday)).toBeLessThan(7);
        expect(diffDays(last, lastWeek.monday)).toBeGreaterThanOrEqual(0);
        expect(diffDays(last, lastWeek.monday)).toBeLessThan(7);
      }
    }
  });
  it('January diaries 2025 to 2050 have 53 weeks, except 2040 which has 54, and never 52', () => {
    const counts = new Map<number, number>();
    for (let y = 2025; y <= 2050; y++) counts.set(y, buildWeeks(y).length);
    for (const [y, n] of counts) expect([53, 54], String(y)).toContain(n);
    expect(counts.get(2040)).toBe(54);
    expect([...counts].filter(([, n]) => n === 54).map(([y]) => y)).toEqual([2040]);
    expect([...counts.values()]).not.toContain(52);
  });
  it('2027 starts on Mon 28 Dec 2026 and has 53 weeks', () => {
    const w = buildWeeks(2027);
    expect(w).toHaveLength(53);
    expect(w[0]!.monday).toBe('2026-12-28');
    expect(w[52]!.days[6]).toBe('2028-01-02');
  });
  it('a July 2027 start begins on Mon 28 Jun 2027', () => {
    const w = buildWeeks(2027, 7);
    expect(w[0]!.monday).toBe('2027-06-28');
    expect(diarySpan(2027, 7).last).toBe('2028-06-30');
  });
  it('labels a week that spans months and years', () => {
    const w = buildWeeks(2027);
    expect(weekMonthLabel(w[0]!)).toBe('Dec 2026 – Jan 2027');
    expect(weekRangeLabel(w[0]!)).toBe('28 Dec – 3 Jan');
    expect(weekMonthLabel(w[1]!)).toBe('January 2027');
    expect(weekRangeLabel(w[1]!)).toBe('4 – 10 Jan');
  });
  it('rejects an impossible start month', () => {
    expect(() => buildWeeks(2027, 13)).toThrow();
  });
  it('names files by span when the diary does not start in January', () => {
    expect(diaryFileLabel(2027)).toBe('2027');
    expect(diaryFileLabel(2027, 7)).toBe('Jul 2027-Jun 2028');
  });
  it('local date maths agrees with the platform calendar over many years', () => {
    for (let n = 0; n < 40000; n += 37) {
      const d = new Date(Date.UTC(2000, 0, 1) + n * 86400000);
      const s = d.toISOString().slice(0, 10);
      expect(addDays('2000-01-01', n)).toBe(s);
      expect(weekdayIndex(s)).toBe((d.getUTCDay() + 6) % 7);
    }
  });
});
