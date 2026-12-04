import type { Birthday, DiaryEvent, DiarySettings } from '@photo-diary/renderer';
import type { DatesFile } from './csv.js';

export interface ImportPlan {
  add: { birthdays: Omit<Birthday, 'id'>[]; events: Omit<DiaryEvent, 'id'>[] };
  /** Already in the diary, so left exactly as they are. */
  skipped: { birthdays: Omit<Birthday, 'id'>[]; events: Omit<DiaryEvent, 'id'>[] };
  /** Details that are blank in the diary and will be filled in. Anything already typed is never replaced. */
  set: { title?: string; owner?: string; phone?: string; address?: string[] };
  /** Details in the file that were left alone because the diary already has its own. */
  keptOwn: string[];
}

const same = (a: Omit<Birthday, 'id'>, b: Omit<Birthday, 'id'>) =>
  a.name.trim().toLowerCase() === b.name.trim().toLowerCase() &&
  a.month === b.month &&
  a.day === b.day;

/**
 * Works out what an import would do, without doing it. It only ever adds: it never deletes and never
 * overwrites what she has typed. `defaultTitle` is the title a new diary starts with, which counts as blank.
 */
export function planImport(
  file: DatesFile,
  have: {
    birthdays: Birthday[];
    events: DiaryEvent[];
    settings: DiarySettings | undefined;
    defaultTitle: string;
  },
): ImportPlan {
  const plan: ImportPlan = {
    add: { birthdays: [], events: [] },
    skipped: { birthdays: [], events: [] },
    set: {},
    keptOwn: [],
  };
  const seenB = [...have.birthdays];
  for (const b of file.birthdays) {
    if (seenB.some((x) => same(x, b))) plan.skipped.birthdays.push(b);
    else {
      plan.add.birthdays.push(b);
      seenB.push({ id: '', ...b });
    }
  }
  const seenE = [...have.events];
  for (const e of file.events) {
    if (
      seenE.some(
        (x) => x.date === e.date && x.text.trim().toLowerCase() === e.text.trim().toLowerCase(),
      )
    )
      plan.skipped.events.push(e);
    else {
      plan.add.events.push(e);
      seenE.push({ id: '', ...e });
    }
  }
  const s = have.settings;
  const blank = (v: string | undefined) => !v || !v.trim();
  if (file.title) {
    if (!s || blank(s.title) || s.title === have.defaultTitle) plan.set.title = file.title;
    else plan.keptOwn.push('title');
  }
  if (file.owner) {
    if (!s || blank(s.frontMatter.owner)) plan.set.owner = file.owner;
    else plan.keptOwn.push('owner');
  }
  if (file.phone) {
    if (!s || blank(s.frontMatter.phone)) plan.set.phone = file.phone;
    else plan.keptOwn.push('phone');
  }
  if (file.address.length) {
    if (!s || s.frontMatter.address.length === 0) plan.set.address = file.address;
    else plan.keptOwn.push('address');
  }
  return plan;
}
