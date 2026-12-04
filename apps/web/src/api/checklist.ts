import {
  MONTHS,
  type CalendarPageRef,
  type LayoutWarning,
  type PageRef,
  type WarningKind,
} from '@photo-diary/renderer';
import type { Route } from './router.js';

/** One problem found on one page, in words for her (G-23). */
export interface Finding {
  /** "Week 3", "Front cover". */
  where: string;
  message: string;
  kind: WarningKind;
  /** Where to fix it. */
  route: Route;
}

export type GroupId = 'no-photo' | 'shape' | 'small' | 'writing' | 'missing' | 'room' | 'other';

export interface Group {
  id: GroupId;
  title: string;
  hint: string;
  items: Finding[];
}

const META: Record<GroupId, { title: string; hint: string }> = {
  'no-photo': {
    title: 'Pages with no photo',
    hint: 'These photo pages will print as a plain page.',
  },
  shape: {
    title: 'Photos that are cut off',
    hint: 'A lot of the photo is hidden. Choose what shows, or fit the whole photo.',
  },
  small: {
    title: 'Photos that may print soft',
    hint: 'These photos are small for the page. A bigger copy from the phone will print sharper.',
  },
  writing: {
    title: 'Writing that doesn’t fit',
    hint: 'The end is cut off with “…” in the printed diary. Write less, or move some to another day.',
  },
  missing: {
    title: 'Photos that can’t be found',
    hint: 'A photo was removed or is no longer in the library. Choose another.',
  },
  room: {
    title: 'Pictures that don’t fit',
    hint: 'A day only has room for so many small pictures.',
  },
  other: { title: 'Other things to look at', hint: '' },
};

const GROUP_OF: Partial<Record<WarningKind, GroupId>> = {
  'missing-photo': 'no-photo',
  'orientation-mismatch': 'shape',
  'photo-cropped': 'shape',
  'low-resolution': 'small',
  'text-truncated': 'writing',
  'event-truncated': 'writing',
  'caption-truncated': 'writing',
  'missing-image': 'missing',
  'sticker-too-small': 'room',
  'sticker-unknown': 'missing',
};
const ORDER: GroupId[] = ['no-photo', 'shape', 'small', 'writing', 'missing', 'room', 'other'];

/** What the page is called, and where it is edited. Pages with no editor of their own point at the page list. */
export function whereOf(
  ref: PageRef | CalendarPageRef,
  diaryId: string,
): { where: string; route: Route } {
  const k = ref.page;
  switch (k.kind) {
    case 'month-photo':
    case 'month-grid':
      return {
        where: MONTHS[k.month - 1] ?? 'A month',
        route: { name: 'month', id: diaryId, month: k.month },
      };
    case 'week-photo':
    case 'week-planner':
      return { where: `Week ${k.week}`, route: { name: 'week', id: diaryId, week: k.week } };
    case 'cover':
      return { where: 'Front cover', route: { name: 'cover', id: diaryId } };
    case 'back':
      return { where: 'Back cover', route: { name: 'back', id: diaryId } };
    case 'belongs':
      return { where: 'Belongs to', route: { name: 'front', id: diaryId } };
    case 'birthdays':
    case 'belongs-birthdays':
    case 'year-glance':
      return { where: 'Birthdays and key dates', route: { name: 'dates', id: diaryId } };
    default:
      return { where: 'Notes', route: { name: 'diary', id: diaryId } };
  }
}

/**
 * Turns the warnings found on each page into the checklist: grouped by what is wrong, each one pointing at the
 * place to fix it. A warning that only says the same thing again (a week's photo page and planner page both
 * mentioning the same problem) is listed once.
 */
export function groupFindings(
  found: { ref: PageRef | CalendarPageRef; warnings: LayoutWarning[] }[],
  diaryId: string,
): Group[] {
  const groups = new Map<GroupId, Group>();
  const seen = new Set<string>();
  for (const { ref, warnings } of found) {
    const { where, route } = whereOf(ref, diaryId);
    for (const w of warnings) {
      const id = GROUP_OF[w.kind] ?? 'other';
      // Only a page name is dropped (it is shown beside the item); a date such as "Mon 4 Jan: " says which day.
      const message = w.message.replace(
        new RegExp(`^(Week \\d+|${MONTHS.join('|')}|Front cover|Cover|Back cover|Belongs to): `),
        '',
      );
      const key = `${id}|${where}|${message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let g = groups.get(id);
      if (!g) groups.set(id, (g = { id, ...META[id], items: [] }));
      g.items.push({ where, message, kind: w.kind, route });
    }
  }
  return ORDER.flatMap((id) => (groups.has(id) ? [groups.get(id)!] : []));
}
