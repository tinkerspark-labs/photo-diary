import type { LayoutWarning } from '@photo-diary/renderer';

/** The same list of warnings, by content. Every draw makes a new array, so comparing the arrays would never match. */
export const sameWarnings = (a: LayoutWarning[], b: LayoutWarning[]): boolean =>
  a.length === b.length && a.every((w, i) => w.kind === b[i]!.kind && w.message === b[i]!.message);
