import type { FontOverrides, FontRef, FontRole, Theme } from '@photo-diary/renderer';
import { api } from './client.js';

export type FontCategory = 'sans-serif' | 'serif' | 'display' | 'handwriting' | 'monospace';

export interface CatalogueEntry {
  family: string;
  category: FontCategory;
  /** Ships with the diary (so it needs no download). */
  preset: boolean;
}

/** The four places a font is used, in the words she sees. */
export const FONT_ROLES: { role: FontRole; name: string; hint: string }[] = [
  { role: 'heading', name: 'Headings', hint: 'The week number, month and big numbers.' },
  { role: 'label', name: 'Day names', hint: 'Mon, Tue and the small labels.' },
  { role: 'body', name: 'Printed text', hint: 'Events, holidays and the dates.' },
  { role: 'entry', name: 'What you type', hint: 'The words you write on each day.' },
];

export const CATEGORY_NAMES: Record<FontCategory | 'all', string> = {
  all: 'All',
  'sans-serif': 'Plain',
  serif: 'With serifs',
  display: 'Decorative',
  handwriting: 'Handwriting',
  monospace: 'Typewriter',
};

/** Bold where text is a heading or a label; regular for what is read in a line or written by hand. */
export const roleWeight = (role: FontRole): number =>
  role === 'heading' || role === 'label' ? 700 : 400;

export const fontFor = (theme: Theme, overrides: FontOverrides | undefined, role: FontRole) =>
  overrides?.[role] ?? theme.fonts[role];

/** A plain warning when a font is likely to be hard to read where it would be used, or nothing. */
export function fontWarning(role: FontRole, category: FontCategory): string | undefined {
  if (category === 'display' && role !== 'heading')
    return 'This is a decorative font. It can be hard to read in small print, so it suits headings better.';
  if (category === 'handwriting' && (role === 'body' || role === 'label'))
    return 'Handwriting fonts can be hard to read in small print. They look best for what you type.';
  if (category === 'monospace' && role === 'entry')
    return 'This one looks like a typewriter. It is fine to read, but it takes up more room on each line.';
  return undefined;
}

/** The category a search starts on for a role: handwriting fonts suit the words she writes. */
export const suggestedCategory = (role: FontRole): FontCategory | 'all' =>
  role === 'entry' ? 'handwriting' : 'all';

export function withOverride(
  overrides: FontOverrides | undefined,
  role: FontRole,
  ref: FontRef | undefined,
): FontOverrides | undefined {
  const next: FontOverrides = { ...overrides };
  if (ref) next[role] = ref;
  else delete next[role];
  return Object.keys(next).length > 0 ? next : undefined;
}

export async function searchFonts(
  q: string,
  category: FontCategory | 'all',
): Promise<{ source: 'google' | 'bundled'; fonts: CatalogueEntry[] }> {
  const params = new URLSearchParams();
  if (q.trim()) params.set('q', q.trim());
  if (category !== 'all') params.set('category', category);
  const res = await api(`/api/fonts/catalogue?${params}`);
  if (!res.ok) throw new Error('The list of fonts couldn’t be loaded.');
  return res.json() as Promise<{ source: 'google' | 'bundled'; fonts: CatalogueEntry[] }>;
}
