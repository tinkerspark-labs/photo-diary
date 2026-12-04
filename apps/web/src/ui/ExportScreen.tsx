import { useEffect, useMemo, useRef, useState } from 'react';
import {
  actYear,
  buildWeeks,
  suggestProofWeeks,
  weekFacts,
  weekRangeLabel,
} from '@photo-diary/renderer';
import { loadLibrary, photoStore } from '../api/assets.js';
import { groupFindings, type Group } from '../api/checklist.js';
import { docs } from '../api/docs.js';
import {
  describeSize,
  estimateBytes,
  fileUrl,
  listExports,
  printInstruction,
  startExport,
  watchExport,
  type ExportKind,
  type ExportView,
} from '../api/exports.js';
import { bookOf } from '../api/spreads.js';
import { findProblems } from './preflight.js';
import { useDiary, type DiaryState } from './useDiary.js';
import { CalendarExport } from './CalendarExport.js';
import { Done, when } from './ExportDone.js';
import { hrefOf } from './useRoute.js';
import { useVanilla } from './useStore.js';

type ProofPages = 4 | 6 | 8;

/**
 * Making the PDFs to print: a proof (4, 6 or 8 pages, to test the printing and binding), the whole diary, or
 * the separate cover file. The pages are checked first (the same list as Check before printing) but nothing
 * stops her: "make it anyway" always works (DD-17).
 */
export function ExportScreen({ id }: { id: string }) {
  const state = useDiary(id);
  // A wall calendar has its own print screen: months, a proof of spreads, and the file for the folded sheets (DD-33).
  if (state.doc?.calendar && state.diary) return <CalendarExport id={id} doc={state.doc} />;
  return <DiaryExport id={id} state={state} />;
}

function DiaryExport({ id, state }: { id: string; state: DiaryState }) {
  const { diary, doc, status } = state;
  const photos = useVanilla(photoStore, (s) => s.photos);
  const [kind, setKind] = useState<ExportKind>('proof');
  const [proofPages, setProofPages] = useState<ProofPages>(8);
  const [printCheck, setPrintCheck] = useState(false);
  const [weeks, setWeeks] = useState<number[]>();
  const [groups, setGroups] = useState<Group[]>();
  const [checking, setChecking] = useState({ done: 0, total: 1 });
  const [job, setJob] = useState<ExportView>();
  const [recent, setRecent] = useState<ExportView[]>([]);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const stop = useRef<() => void>();

  const spreads = (proofPages - 2) / 2;
  const slots = spreads - (printCheck ? 1 : 0);
  const allWeeks = useMemo(() => (doc ? buildWeeks(doc.year, doc.startMonth) : []), [doc]);

  // The weeks suggested for the proof, until she changes them herself.
  const suggested = useMemo(
    () =>
      doc
        ? suggestProofWeeks(
            weekFacts(doc, (i) => photos[i]),
            slots,
          )
        : [],
    [doc, photos, slots],
  );
  const chosen = weeks && weeks.length === slots ? weeks : suggested;
  const duplicate = new Set(chosen).size !== chosen.length;

  // Check the pages once when the screen opens, and again on request.
  const [round, setRound] = useState(0);
  const hasDoc = !!doc;
  useEffect(() => {
    if (!doc) return;
    let stopped = false;
    setGroups(undefined);
    loadLibrary()
      .then(() =>
        findProblems(
          doc,
          photoStore.getState().photos,
          (done, total) => !stopped && setChecking({ done, total }),
          () => stopped,
        ),
      )
      .then((found) => !stopped && setGroups(groupFindings(found, id)))
      .catch(() => !stopped && setGroups([]));
    return () => {
      stopped = true;
    };
  }, [hasDoc, round]);

  // Pick up an export that is already running (she left the screen and came back), and the recent ones.
  async function refreshRecent(): Promise<ExportView[]> {
    const all = await listExports(id).catch(() => []);
    setRecent(all.filter((e) => e.status === 'done'));
    return all;
  }
  function follow(jobId: string) {
    stop.current?.();
    stop.current = watchExport(jobId, (v) => {
      setJob(v);
      if (v && (v.status === 'done' || v.status === 'failed')) void refreshRecent();
    });
  }
  useEffect(() => {
    void refreshRecent().then((all) => {
      const active = all.find((e) => e.status === 'running' || e.status === 'queued');
      if (active) follow(active.id);
    });
    return () => stop.current?.();
  }, [id]);

  if (status === 'missing')
    return (
      <p className="error">
        That diary isn’t there. <a href={hrefOf({ name: 'diaries' })}>Back to My diaries</a>
      </p>
    );
  if (!diary || !doc) return <p>Loading the diary…</p>;

  const separate = doc.coverMode === 'separate';
  const book = bookOf(doc);
  const pageCount = kind === 'proof' ? proofPages : kind === 'cover' ? 2 : book.inside.length;
  const busy = starting || job?.status === 'queued' || job?.status === 'running';
  const total = (groups ?? []).reduce((n, g) => n + g.items.length, 0);
  const noData = [doc.year, ...(doc.startMonth === 1 ? [] : [doc.year + 1])].filter(
    (y) => !actYear(y),
  );

  async function make() {
    setError('');
    setStarting(true);
    try {
      // Everything typed is saved first, so it is in the file. If it can't be saved, don't make a file without it.
      if (!(await docs.flush())) {
        setError(
          'Your latest changes haven’t finished saving yet, so the file wasn’t made. Wait a moment and try again.',
        );
        return;
      }
      const r = await startExport(id, {
        kind,
        ...(kind === 'proof'
          ? { proofPages, proofWeeks: chosen, includePrintCheck: printCheck }
          : {}),
      });
      if ('error' in r) setError(r.error);
      else {
        setJob(undefined);
        follow(r.jobId);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStarting(false);
    }
  }

  const choice = (value: ExportKind, title: string, hint: string, disabled = false) => (
    <label className={disabled ? 'choice-card choice-card--off' : 'choice-card'}>
      <input
        type="radio"
        name="export-kind"
        checked={kind === value}
        disabled={disabled}
        onChange={() => setKind(value)}
      />
      <strong>{title}</strong>
      <span>{hint}</span>
    </label>
  );

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>Print</h1>
        <span className="row">
          <a className="btn btn--quiet" href={hrefOf({ name: 'help' })}>
            How to print at Officeworks
          </a>
          <a className="btn" href={hrefOf({ name: 'diary', id })}>
            All weeks
          </a>
        </span>
      </div>
      <div className="export-grid" style={{ marginTop: '1rem' }}>
        <div>
          <section className="panel">
            <h2>What to make</h2>
            <div className="choice-cards" role="radiogroup" aria-label="What to make">
              {choice(
                'proof',
                'A proof',
                'A few pages to test how it prints and binds. Do this first.',
              )}
              {choice(
                'full',
                separate ? 'The inside pages' : 'The whole diary',
                `${book.inside.length} pages, ready to print.`,
              )}
              {choice(
                'cover',
                'The cover file',
                separate
                  ? '2 pages for the card cover.'
                  : 'Only when the cover is printed on its own (see Look and layout).',
                !separate,
              )}
            </div>
          </section>

          {kind === 'proof' && (
            <section className="panel">
              <h2>The proof</h2>
              <div className="field">
                <span id="proof-pages-label" style={{ fontWeight: 600 }}>
                  How many pages
                </span>
                <div className="choice" role="radiogroup" aria-labelledby="proof-pages-label">
                  {([4, 6, 8] as const).map((n) => (
                    <label key={n}>
                      <input
                        type="radio"
                        name="proof-pages"
                        checked={proofPages === n}
                        onChange={() => {
                          setProofPages(n);
                          setWeeks(undefined);
                        }}
                      />
                      {n} pages
                    </label>
                  ))}
                </div>
              </div>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={printCheck}
                  onChange={(e) => {
                    setPrintCheck(e.target.checked);
                    setWeeks(undefined);
                  }}
                />
                <span>
                  Add the print check pages
                  <span className="hint">
                    Colour swatches, rulers and a size bar, to measure how Officeworks prints it.
                  </span>
                </span>
              </label>
              <p className="hint">
                The proof has the cover or first page, {slots} week{slots === 1 ? '' : 's'}
                {printCheck ? ', the print check' : ''} and{' '}
                {separate ? 'a notes page' : 'the back cover'}. Each week is a photo page and its
                planner page.
              </p>
              <div className="proof-weeks">
                {chosen.map((w, i) => (
                  <div className="field" key={i}>
                    <label htmlFor={`pw-${i}`}>Week {i + 1} of the proof</label>
                    <select
                      id={`pw-${i}`}
                      value={w}
                      onChange={(e) => {
                        const next = [...chosen];
                        next[i] = Number(e.target.value);
                        setWeeks(next);
                      }}
                    >
                      {allWeeks.map((x) => (
                        <option key={x.n} value={x.n}>
                          Week {x.n} · {weekRangeLabel(x)}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
              {duplicate && (
                <p className="error" role="alert">
                  Each week can only be in the proof once.
                </p>
              )}
              <p className="hint">
                Chosen for you: week 1, your busiest week and a week with a different shape of
                photo. Change any of them.
              </p>
            </section>
          )}

          <section className="panel">
            <h2>Before you make it</h2>
            {!groups && (
              <p role="status">
                Checking page {checking.done} of {checking.total}…
              </p>
            )}
            {groups && total + noData.length === 0 && <p role="status">Everything looks ready.</p>}
            {groups && total + noData.length > 0 && (
              <div role="status">
                <p>
                  {total + noData.length} thing{total + noData.length === 1 ? '' : 's'} to look at.
                  You can still make the file now and fix them later.
                </p>
                <ul className="check-list">
                  {groups.map((g) => (
                    <li key={g.id}>
                      <a href={hrefOf({ name: 'checklist', id })}>
                        <strong>{g.title}</strong> · {g.items.length}
                      </a>
                    </li>
                  ))}
                  {noData.length > 0 && (
                    <li>
                      <a href={hrefOf({ name: 'checklist', id })}>
                        <strong>No holiday dates for {noData.join(' and ')}</strong>
                      </a>
                    </li>
                  )}
                </ul>
              </div>
            )}
            <p>
              <button
                type="button"
                className="btn btn--quiet"
                onClick={() => setRound((r) => r + 1)}
              >
                Check again
              </button>
            </p>
          </section>
        </div>

        <div className="export-side">
          <section className="panel">
            <h2>Make the file</h2>
            <p>
              {pageCount} pages, about {describeSize(estimateBytes(pageCount))}.{' '}
              {printInstruction(doc.orientation)}
            </p>
            {error && (
              <p className="notice" role="alert">
                {error}
              </p>
            )}
            <button
              type="button"
              className="btn btn--primary btn--block needs-edit"
              disabled={busy || duplicate}
              onClick={() => void make()}
            >
              {busy
                ? 'Making the file…'
                : groups && total + noData.length > 0
                  ? kind === 'proof'
                    ? 'Make the proof anyway'
                    : 'Make it anyway'
                  : kind === 'proof'
                    ? 'Make the proof'
                    : kind === 'cover'
                      ? 'Make the cover file'
                      : 'Make the diary'}
            </button>
            {job && (job.status === 'queued' || job.status === 'running') && (
              <div role="status" style={{ marginTop: '1rem' }}>
                <p>
                  {job.status === 'queued'
                    ? 'Waiting for another export to finish…'
                    : `Page ${Math.min(job.page + 1, job.total)} of ${job.total}…`}
                </p>
                <div className="meter" aria-hidden="true">
                  <span style={{ width: `${job.total ? (job.page / job.total) * 100 : 0}%` }} />
                </div>
                <p className="hint">You can leave this page. The file is kept for you.</p>
              </div>
            )}
            {job?.status === 'failed' && (
              <p className="notice" role="alert" style={{ marginTop: '1rem' }}>
                {job.error}
              </p>
            )}
            {job?.status === 'done' && (
              <Done job={job} instruction={printInstruction(doc.orientation)} />
            )}
          </section>

          {recent.length > 0 && (
            <section className="panel">
              <h2>Made recently</h2>
              <ul className="check-list">
                {recent.map((e) => (
                  <li key={e.id}>
                    <a href={fileUrl(e.id)} download>
                      <strong>{e.fileName}</strong> · {describeSize(e.bytes)} · {when(e.finishedAt)}
                    </a>
                  </li>
                ))}
              </ul>
              <p className="hint">The last five are kept. Older ones are removed.</p>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
