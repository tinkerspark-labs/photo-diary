import { useMemo } from 'react';
import {
  PRESETS,
  buildPages,
  defaultSettings,
  type DiaryDoc,
  type Orientation,
  type PageRef,
  type Theme,
} from '@photo-diary/renderer';
import { PagePreview } from './PagePreview.js';

/**
 * A small made-up diary in a given look, so the choice can be seen before it is made: a title-only cover and one
 * planner page with a couple of typed days. It has no photos, so nothing has to load but the fonts.
 */
export function sampleDoc(
  theme: Theme,
  orientation: Orientation,
  weekendTogether = false,
): DiaryDoc {
  const settings = {
    ...defaultSettings('Our Year'),
    cover: { layout: 'title-only' as const },
    weekendTogether,
  };
  return {
    year: 2027,
    startMonth: 1,
    orientation,
    coverMode: 'combined',
    notesPages: 4,
    theme,
    settings,
    weeks: {
      2: {
        days: {
          0: { text: 'Swimming lesson after school', stickers: [] },
          2: { text: 'Parent–teacher night at 6', stickers: [] },
          5: { text: 'Beach with Nan and Pop', stickers: [] },
        },
      },
    },
    events: [],
    birthdays: [],
    schoolCalendars: [],
  };
}

export function samplePages(doc: DiaryDoc): { cover: PageRef; planner: PageRef } {
  const inside = buildPages(doc).inside;
  return {
    cover: inside.find((p) => p.page.kind === 'cover')!,
    planner: inside.find((p) => p.page.kind === 'week-planner' && p.page.week === 2)!,
  };
}

/** The four looks, each shown as its cover and a planner page. */
export function LookPicker({
  value,
  onChange,
  orientation,
  name,
}: {
  value: string;
  onChange: (themeId: string) => void;
  orientation: Orientation;
  name: string;
}) {
  const looks = useMemo(
    () =>
      PRESETS.map((theme) => {
        const doc = sampleDoc(theme, orientation);
        return { theme, doc, ...samplePages(doc) };
      }),
    [orientation],
  );
  return (
    <div className="looks" role="radiogroup" aria-label="Look">
      {looks.map(({ theme, doc, cover, planner }) => (
        <label key={theme.id} className="look">
          <input
            type="radio"
            name={name}
            checked={value === theme.id}
            onChange={() => onChange(theme.id)}
          />
          <span className="look__pages" aria-hidden="true">
            <PagePreview doc={doc} page={cover} label={`${theme.name} cover`} />
            <PagePreview doc={doc} page={planner} label={`${theme.name} planner page`} />
          </span>
          <span className="look__name">{theme.name}</span>
        </label>
      ))}
    </div>
  );
}

/** The two ways to lay out the weekend, each shown on a planner page in the diary's own look. */
export function WeekendPicker({
  theme,
  value,
  onChange,
}: {
  theme: Theme;
  value: boolean;
  onChange: (together: boolean) => void;
}) {
  const options = useMemo(
    () =>
      [
        { together: false, title: 'Seven days in a column', hint: 'Every day the same size.' },
        {
          together: true,
          title: 'Saturday and Sunday side by side',
          hint: 'Weekdays get taller, with more room to write.',
        },
      ].map((o) => {
        const doc = sampleDoc(theme, 'portrait', o.together);
        return { ...o, doc, page: samplePages(doc).planner };
      }),
    [theme],
  );
  return (
    <div className="looks looks--two" role="radiogroup" aria-label="Weekend layout">
      {options.map((o) => (
        <label key={String(o.together)} className="look">
          <input
            type="radio"
            name="weekend-layout"
            checked={value === o.together}
            onChange={() => onChange(o.together)}
          />
          <span className="look__pages look__pages--one" aria-hidden="true">
            <PagePreview doc={o.doc} page={o.page} label={o.title} />
          </span>
          <span className="look__name">{o.title}</span>
          <span className="look__hint">{o.hint}</span>
        </label>
      ))}
    </div>
  );
}
