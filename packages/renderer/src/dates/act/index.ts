import y2026 from './2026.json' with { type: 'json' };
import y2027 from './2027.json' with { type: 'json' };
import y2028 from './2028.json' with { type: 'json' };
import type { ActYearData } from '../types.js';

/**
 * Built-in ACT data (DD-22). Adding a year means adding its JSON file (filled in from the ACT
 * Government page) and one line here. A year that isn't listed shows "No data" and is never
 * guessed (G-12).
 */
const YEARS: Record<number, ActYearData> = {
  2026: y2026 as ActYearData,
  2027: y2027 as ActYearData,
  2028: y2028 as ActYearData,
};

export const actYear = (year: number): ActYearData | undefined => YEARS[year];
export const actYearsAvailable = (): number[] => Object.keys(YEARS).map(Number).sort();
