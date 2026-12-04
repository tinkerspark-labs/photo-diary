import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { DiaryDoc, MonthContent, PageRef, WeekContent } from '@photo-diary/renderer';
import { docs } from '../api/docs.js';
import { listVersions, readVersion, whenLabel, type Version } from '../api/history.js';
import { panels } from '../api/panelsInstance.js';
import { monthSpread, weekSpread } from '../api/spreads.js';
import { PagePreview } from './PagePreview.js';
import { SpreadPreview } from './SpreadPreview.js';
import { Sheet } from './Sheet.js';
import { useVanilla } from './useStore.js';

export const historySheetId = (key: string) => `history-${key}`;

/** A "History" button that opens the panel for one document. */
export function HistoryButton({ docKey, label = 'History' }: { docKey: string; label?: string }) {
  return (
    <button
      type="button"
      className="btn needs-edit"
      onClick={() => panels.open(historySheetId(docKey))}
    >
      {label}
    </button>
  );
}

/**
 * Every saved version of one document, newest first. Choosing one shows what it held (the planner page for a week);
 * "Bring this version back" makes it the newest version, so it can be undone too (DD-23, G-11).
 */
export function HistoryPanel({
  docKey,
  title,
  doc,
  week,
  month,
}: {
  docKey: string;
  title: string;
  doc?: DiaryDoc;
  week?: number;
  /** A wall calendar's month: the version is shown as that month's photo and grid pages. */
  month?: number;
}) {
  return (
    <Sheet id={historySheetId(docKey)} title={title}>
      <Versions docKey={docKey} doc={doc} week={week} month={month} />
    </Sheet>
  );
}

function Versions({
  docKey,
  doc,
  week,
  month,
}: {
  docKey: string;
  doc?: DiaryDoc;
  week?: number;
  month?: number;
}) {
  const rev = useVanilla(docs.store, (s) => s.docs[docKey]?.rev ?? 0);
  const [versions, setVersions] = useState<Version[]>();
  const [error, setError] = useState('');
  const [chosen, setChosen] = useState<number>();
  const [data, setData] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');

  useEffect(() => {
    let live = true;
    listVersions(docKey)
      .then((v) => live && setVersions(v))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [docKey, rev]);

  useEffect(() => {
    if (chosen === undefined) return;
    let live = true;
    setData(undefined);
    readVersion(docKey, chosen)
      .then((d) => live && setData(d))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [docKey, chosen]);

  const bringBack = async () => {
    if (chosen === undefined) return;
    setBusy(true);
    setError('');
    const r = await docs.restore(docKey, chosen);
    setBusy(false);
    if (r.ok) {
      setDone('That version is back.');
      setChosen(undefined);
    } else setError(r.message);
  };

  if (error && !versions)
    return (
      <p className="error" role="alert">
        {error}
      </p>
    );
  if (!versions) return <p>Looking for earlier versions…</p>;
  if (versions.length === 0) return <p>Nothing has been saved here yet.</p>;
  return (
    <div className="history">
      {done && (
        <p className="notice notice--info" role="status">
          {done}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <ul className="history__list">
        {versions.map((v, i) => (
          <li key={v.rev}>
            <button
              type="button"
              className="history__item"
              aria-pressed={chosen === v.rev}
              onClick={() => {
                setDone('');
                setChosen(chosen === v.rev ? undefined : v.rev);
              }}
            >
              <span>{whenLabel(v.savedAt)}</span>
              <span className="hint">
                {i === 0 ? 'Now' : v.device ? `from the ${v.device.toLowerCase()}` : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {chosen !== undefined && (
        <div className="history__preview">
          <Preview data={data} doc={doc} week={week} month={month} />
          <button
            type="button"
            className="btn btn--primary needs-edit"
            disabled={busy || data === undefined || chosen === versions[0]!.rev}
            onClick={() => void bringBack()}
          >
            {chosen === versions[0]!.rev
              ? 'This is the current version'
              : 'Bring this version back'}
          </button>
        </div>
      )}
    </div>
  );
}

function Preview({
  data,
  doc,
  week,
  month,
}: {
  data: unknown;
  doc?: DiaryDoc;
  week?: number;
  month?: number;
}): ReactNode {
  const shown = useMemo(() => {
    if (data !== undefined && doc?.calendar && month !== undefined) {
      // A wall calendar's month: the grid page, with that version's writing in it.
      const old = {
        ...doc,
        calendar: {
          ...doc.calendar,
          months: { ...doc.calendar.months, [month]: data as MonthContent },
        },
      };
      const spread = monthSpread(old, month);
      return spread ? { doc: old, spread } : undefined;
    }
    if (data === undefined || !doc || week === undefined) return undefined;
    const old = { ...doc, weeks: { ...doc.weeks, [week]: data as WeekContent } };
    const spread = weekSpread(old, week);
    return spread?.right ? { doc: old, page: spread.right as PageRef } : undefined;
  }, [data, doc, week, month]);
  if (data === undefined) return <p>Opening that version…</p>;
  if (!shown) return <SummaryOf data={data} />;
  // A wall calendar's month shows both pages, so a version that only changed the photo or the caption can be told apart.
  if ('spread' in shown && shown.spread)
    return <SpreadPreview doc={shown.doc} spread={shown.spread} stacked />;
  if (!('page' in shown) || !shown.page) return <SummaryOf data={data} />;
  return (
    <PagePreview
      doc={shown.doc}
      page={shown.page}
      label="The planner page as it was in this version"
    />
  );
}

/** For documents with no page of their own to show: a few plain words about what was in the version. */
function SummaryOf({ data }: { data: unknown }) {
  const o = data as Record<string, unknown> | null;
  const items = o && Array.isArray(o.items) ? o.items.length : undefined;
  return (
    <p className="hint">
      {items !== undefined
        ? `This version had ${items} ${items === 1 ? 'entry' : 'entries'}.`
        : 'Bring it back to see it on the page.'}
    </p>
  );
}
