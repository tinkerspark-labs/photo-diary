import { useMemo } from 'react';
import { MONTHS, buildWeeks, weekRangeLabel, type DiaryDoc } from '@photo-diary/renderer';
import type { DiaryRow } from '../api/docs.js';
import { panels } from '../api/panelsInstance.js';
import { LIBRARY_SHEET, Library } from './Library.js';
import { PageTile } from './PageTile.js';
import { hrefOf } from './useRoute.js';
import { useDiary } from './useDiary.js';

/** A diary's page list: every week with a mark for whether it has a photo and some writing. */
export function DiaryHome({ id }: { id: string }) {
  const { diary, doc, status } = useDiary(id);
  const weeks = useMemo(() => (doc ? buildWeeks(doc.year, doc.startMonth) : []), [doc]);
  if (status === 'missing')
    return (
      <p className="error">
        That diary isn’t there. <a href={hrefOf({ name: 'diaries' })}>Back to My diaries</a>
      </p>
    );
  if (status === 'failed')
    return (
      <p className="error" role="alert">
        The diary couldn’t be loaded. Check you’re on home Wi-Fi, then reload the page.
      </p>
    );
  if (!doc || !diary) return <p>Loading the diary…</p>;
  if (doc.calendar) return <CalendarHome id={id} diary={diary} doc={doc} />;

  const marks = weeks.map((w) => {
    const c = doc.weeks[w.n];
    const photo = !!c?.photo;
    const text = Object.values(c?.days ?? {}).some(
      (d) =>
        d && (d.text.trim() !== '' || (d.stickers?.length ?? 0) > 0 || (d.marks?.length ?? 0) > 0),
    );
    return { w, photo, text, placement: c?.photo };
  });
  const withPhoto = marks.filter((m) => m.photo).length;
  const next = marks.find((m) => !m.photo) ?? marks[0];

  return (
    <>
      <h1>{diary.title || `${diary.year} diary`}</h1>
      <p>
        {withPhoto} of {weeks.length} weeks have a photo.
      </p>
      <div className="meter meter--wide" aria-hidden="true">
        <span style={{ width: `${(withPhoto / Math.max(1, weeks.length)) * 100}%` }} />
      </div>
      {next && (
        <p>
          <a className="btn btn--primary" href={hrefOf({ name: 'week', id, week: next.w.n })}>
            {withPhoto === 0 ? 'Start with week 1' : `Carry on with week ${next.w.n}`}
          </a>
        </p>
      )}
      <h2>The rest of the diary</h2>
      <ul className="tasks">
        {[
          { to: { name: 'cover', id } as const, title: 'Front cover', hint: 'Title and photo' },
          {
            to: { name: 'front', id } as const,
            title: 'Belongs to',
            hint: 'Name, phone and address',
          },
          { to: { name: 'back', id } as const, title: 'Back cover', hint: 'A closing message' },
          {
            to: { name: 'dates', id } as const,
            title: 'Dates',
            hint: 'Birthdays, events and holidays',
          },
          {
            to: { name: 'schools', id } as const,
            title: 'School terms',
            hint: 'Term dates for each school',
          },
          {
            to: { name: 'settings', id } as const,
            title: 'Look and layout',
            hint: 'Colours, fonts and the weekend',
          },
          {
            to: { name: 'export', id } as const,
            title: 'Print',
            hint: 'Make a proof, or the whole diary, as a PDF',
          },
          {
            to: { name: 'checklist', id } as const,
            title: 'Check before printing',
            hint: 'Find anything that won’t print well',
          },
        ].map((t) => (
          <li key={t.title}>
            <a className="task" href={hrefOf(t.to)}>
              <strong>{t.title}</strong>
              <span>{t.hint}</span>
            </a>
          </li>
        ))}
        <li>
          <button type="button" className="task" onClick={() => panels.open(LIBRARY_SHEET)}>
            <strong>Photos</strong>
            <span>Add photos and tidy the library</span>
          </button>
        </li>
      </ul>
      <h2>Weeks</h2>
      <div className="year">
        {groupByMonth(marks, doc.year).map((g) => (
          <section key={g.key} className="year__month" aria-labelledby={`m-${g.key}`}>
            <h3 id={`m-${g.key}`}>{g.label}</h3>
            <div className="year__tiles">
              {g.items.map(({ w, photo, text, placement }) => (
                <PageTile
                  key={w.n}
                  href={hrefOf({ name: 'week', id, week: w.n })}
                  photo={placement}
                  plate={String(w.n)}
                  caption={weekRangeLabel(w)}
                  name={`Week ${w.n} · ${weekRangeLabel(w)}`}
                  hasPhoto={photo}
                  hasWriting={text}
                  here={next?.w.n === w.n && !next.photo}
                  shape={doc.orientation === 'landscape' ? 'wide' : 'tall'}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
      <Library />
    </>
  );
}

/** A wall calendar's page list (DD-33): twelve months, each with a mark for whether it has a photo and some writing. */
function CalendarHome({ id, diary, doc }: { id: string; diary: DiaryRow; doc: DiaryDoc }) {
  const marks = MONTHS.map((name, i) => {
    const m = i + 1;
    const c = doc.calendar?.months[m];
    const photo = !!c?.photo;
    const text = Object.values(c?.days ?? {}).some(
      (d) =>
        d &&
        ((d.text ?? '').trim() !== '' ||
          (d.stickers?.length ?? 0) > 0 ||
          (d.marks?.length ?? 0) > 0),
    );
    return { m, name, photo, text, placement: c?.photo };
  });
  const withPhoto = marks.filter((x) => x.photo).length;
  const next = marks.find((x) => !x.photo) ?? marks[0]!;
  const tasks = [
    { to: { name: 'cover', id } as const, title: 'Front cover', hint: 'Title and photo' },
    { to: { name: 'back', id } as const, title: 'Back cover', hint: 'A closing message' },
    {
      to: { name: 'dates', id } as const,
      title: 'Dates',
      hint: 'Birthdays, events and holidays',
    },
    {
      to: { name: 'schools', id } as const,
      title: 'School terms',
      hint: 'Term dates for each school',
    },
    {
      to: { name: 'settings', id } as const,
      title: 'Look and layout',
      hint: 'Colours, fonts, sheet size and the first day of the week',
    },
    {
      to: { name: 'export', id } as const,
      title: 'Print',
      hint: 'Make a proof, or the pages for the folded sheets, as a PDF',
    },
    {
      to: { name: 'checklist', id } as const,
      title: 'Check before printing',
      hint: 'Find anything that won’t print well',
    },
  ];
  return (
    <>
      <h1>{diary.title || `${diary.year} wall calendar`}</h1>
      <p>
        {withPhoto} of {marks.length} months have a photo.
      </p>
      <div className="meter meter--wide" aria-hidden="true">
        <span style={{ width: `${(withPhoto / marks.length) * 100}%` }} />
      </div>
      <p>
        <a className="btn btn--primary" href={hrefOf({ name: 'month', id, month: next.m })}>
          {withPhoto === 0 ? 'Start with January' : `Carry on with ${next.name}`}
        </a>
      </p>
      <h2>The rest of the calendar</h2>
      <ul className="tasks">
        {tasks.map((t) => (
          <li key={t.title}>
            <a className="task" href={hrefOf(t.to)}>
              <strong>{t.title}</strong>
              <span>{t.hint}</span>
            </a>
          </li>
        ))}
        <li>
          <button type="button" className="task" onClick={() => panels.open(LIBRARY_SHEET)}>
            <strong>Photos</strong>
            <span>Add photos and tidy the library</span>
          </button>
        </li>
      </ul>
      <h2>Months</h2>
      <div className="year__tiles year__tiles--months">
        {marks.map(({ m, name, photo, text, placement }) => (
          <PageTile
            key={m}
            href={hrefOf({ name: 'month', id, month: m })}
            photo={placement}
            plate={name.slice(0, 3)}
            caption=""
            name={`${name} ${doc.year}`}
            hasPhoto={photo}
            hasWriting={text}
            here={next.m === m && !next.photo}
            shape="wide"
          />
        ))}
      </div>
      <Library />
    </>
  );
}

/**
 * Groups the weeks by the month most of their days fall in (the Thursday's month), so a week is never counted in two
 * places. The year is shown only when it isn't the diary's own ("December 2026").
 */
function groupByMonth<T extends { w: { days: string[] } }>(items: T[], year: number) {
  const groups: { key: string; label: string; items: T[] }[] = [];
  for (const item of items) {
    const thu = item.w.days[3]!;
    const key = thu.slice(0, 7);
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) {
      const y = Number(thu.slice(0, 4));
      g = {
        key,
        label: `${MONTHS[Number(thu.slice(5, 7)) - 1]}${y !== year ? ` ${y}` : ''}`,
        items: [],
      };
      groups.push(g);
    }
    g.items.push(item);
  }
  return groups;
}
