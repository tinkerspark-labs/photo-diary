import { buildPages, sideOf, type BookInput, type PageRef } from './pages.js';

export interface ProofInput extends BookInput {
  /** 4, 6 or 8 pages (DD-17). */
  pages: 4 | 6 | 8;
  /** The week spreads to include, in order. One fewer than the spread slots when the print check is on. */
  weeks: number[];
  /** Put the print-check spread in the last spread slot, in place of a week spread. */
  printCheck?: boolean;
}

/**
 * The pages of a proof, with their true sides (DD-17). The proof is a short run of the real book,
 * numbered from 1 so each page keeps the side it has in the diary:
 *  - combined: the front cover (right), spreads (photo left, planner right), the back cover (left);
 *  - separate: the first inside page (right), spreads, then a notes page (left) to make the count even.
 * Which weeks to pick automatically (week 1, the busiest, one whose photo shape differs) is
 * Phase 4's job; here the caller names them.
 */
export function buildProofPages(input: ProofInput): PageRef[] {
  if (![4, 6, 8].includes(input.pages)) throw new Error('A proof has 4, 6 or 8 pages.');
  const book = buildPages(input);
  for (const w of input.weeks) {
    if (!Number.isInteger(w)) throw new Error(`"${w}" isn't a week number.`);
  }
  if (new Set(input.weeks).size !== input.weeks.length)
    throw new Error('Each week can only be in the proof once.');
  const spreads = (input.pages - 2) / 2;
  const weekSlots = spreads - (input.printCheck ? 1 : 0);
  if (input.weeks.length !== weekSlots) {
    throw new Error(
      `A ${input.pages}-page proof${input.printCheck ? ' with the print check' : ''} has room for ${weekSlots} week spread${weekSlots === 1 ? '' : 's'}, not ${input.weeks.length}.`,
    );
  }
  const find = (kind: string, week?: number): PageRef => {
    const ref = book.inside.find(
      (p) =>
        p.page.kind === kind && (week === undefined || ('week' in p.page && p.page.week === week)),
    );
    if (!ref)
      throw new Error(
        week === undefined
          ? `This diary has no ${kind} page.`
          : `Week ${week} isn't in this diary (it has ${book.weekCount} weeks).`,
      );
    return ref;
  };

  const pages: Omit<PageRef, 'number' | 'side'>[] = [];
  pages.push(book.mode === 'combined' ? find('cover') : find('belongs-birthdays'));
  for (const w of input.weeks) pages.push(find('week-photo', w), find('week-planner', w));
  if (input.printCheck)
    pages.push(
      { page: { kind: 'print-check', part: 0 } },
      { page: { kind: 'print-check', part: 1 } },
    );
  pages.push(book.mode === 'combined' ? find('back') : find('notes'));
  return pages.map((p, i) => ({ page: p.page, number: i + 1, side: sideOf(i + 1) }));
}
