import { firstSundayOf, type LocalDate } from './local.js';

/**
 * Daylight saving in the ACT, worked out by rule rather than from data: it ends at 3am on the
 * first Sunday in April and starts at 2am on the first Sunday in October.
 */
export interface DstChange {
  date: LocalDate;
  kind: 'ends' | 'starts';
  /** Plain-English note for the planner, for example "Daylight saving ends: clocks back 1 hour". */
  note: string;
}

export function dstChangesInYear(year: number): DstChange[] {
  return [
    { date: firstSundayOf(year, 4), kind: 'ends', note: 'Daylight saving ends, clocks back 1 hr' },
    {
      date: firstSundayOf(year, 10),
      kind: 'starts',
      note: 'Daylight saving starts, clocks forward 1 hr',
    },
  ];
}

export function dstChangeOn(date: LocalDate): DstChange | undefined {
  const year = Number(date.slice(0, 4));
  return dstChangesInYear(year).find((c) => c.date === date);
}
