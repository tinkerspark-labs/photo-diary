import type { LocalDate } from './local.js';

export interface Holiday {
  date: LocalDate;
  name: string;
}

export interface Term {
  term: number;
  /** The day continuing students return. This is the day the planner marks "Term n starts". */
  start: LocalDate;
  end: LocalDate;
  /** An earlier first day for new students, where the school year has one. */
  newStudentsStart?: LocalDate;
}

export interface SchoolDay {
  date: LocalDate;
  name: string;
}

/** The shape of dates/act/<year>.json. */
export interface ActYearData {
  year: number;
  region: 'ACT';
  publicHolidays: Holiday[];
  schoolTerms: Term[];
  studentFreeDays: SchoolDay[];
  source: { holidays: string; schoolTerms: string; studentFreeDays: string; note: string };
  pageLastUpdated: string;
  /** G-12: when the data was last checked against its source. */
  checkedOn: LocalDate;
  checkedBy: string;
}
