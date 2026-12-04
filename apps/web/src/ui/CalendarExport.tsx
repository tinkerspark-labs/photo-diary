import { useEffect, useRef, useState } from 'react';
import { MONTHS, buildCalendarPages, proofMonthsFor, type DiaryDoc } from '@photo-diary/renderer';
import { docs } from '../api/docs.js';
import {
  calendarInstruction,
  describeSize,
  estimateBytes,
  fileUrl,
  listExports,
  startExport,
  watchExport,
  type ExportKind,
  type ExportView,
} from '../api/exports.js';
import { Done, when } from './ExportDone.js';
import { hrefOf } from './useRoute.js';

type ProofPages = 4 | 6 | 8;

/**
 * Making the files for a wall calendar (DD-33): a proof to look at, every page in order, and the print file with the
 * pages placed on the folded sheets, ready to print double-sided, fold in half and staple in the middle.
 */
export function CalendarExport({ id, doc }: { id: string; doc: DiaryDoc }) {
  const [kind, setKind] = useState<ExportKind>('sheets');
  const [proofPages, setProofPages] = useState<ProofPages>(6);
  const [months, setMonths] = useState<number[]>([]);
  const [job, setJob] = useState<ExportView>();
  const [recent, setRecent] = useState<ExportView[]>([]);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const stop = useRef<() => void>();

  const sheet = doc.calendar?.paper === 'A4' ? 'A3' : 'A4';
  const book = buildCalendarPages({ notesPages: doc.notesPages });
  const spreads = (proofPages - 2) / 2;
  const chosen = proofMonthsFor(months, spreads);
  const duplicate = new Set(chosen).size !== chosen.length;
  // A sheet has two faces: the sheets file has one PDF page for each.
  const pageCount =
    kind === 'proof' ? proofPages : kind === 'sheets' ? book.sheets * 2 : book.pages.length;
  const busy = starting || job?.status === 'queued' || job?.status === 'running';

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
        profileId: 'calendar-stapled',
        ...(kind === 'proof' ? { proofPages, proofMonths: chosen } : {}),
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

  const choice = (value: ExportKind, title: string, hint: string) => (
    <label className="choice-card">
      <input
        type="radio"
        name="export-kind"
        checked={kind === value}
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
          <a className="btn btn--quiet" href={hrefOf({ name: 'help', topic: 'calendar' })}>
            How to print a wall calendar
          </a>
          <a className="btn" href={hrefOf({ name: 'diary', id })}>
            All months
          </a>
        </span>
      </div>
      <div className="export-grid" style={{ marginTop: '1rem' }}>
        <div>
          <section className="panel">
            <h2>What to make</h2>
            <div className="choice-cards" role="radiogroup" aria-label="What to make">
              {choice(
                'sheets',
                'The sheets to print',
                `${book.sheets} ${sheet} sheets, printed on both sides. Fold the stack in half and staple it in the middle.`,
              )}
              {choice(
                'full',
                'The pages in order',
                `All ${book.pages.length} pages, one after another, to look at.`,
              )}
              {choice(
                'proof',
                'A proof',
                'A few pages to look at first: the cover, some months and the back.',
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
                        onChange={() => setProofPages(n)}
                      />
                      {n} pages
                    </label>
                  ))}
                </div>
              </div>
              <p className="hint">
                The proof has the front cover, {spreads} {spreads === 1 ? 'month' : 'months'} and
                the back cover. Each month is its photo page and its grid page.
              </p>
              <div className="proof-weeks">
                {chosen.map((m, i) => (
                  <div className="field" key={i}>
                    <label htmlFor={`pm-${i}`}>
                      {spreads === 1 ? 'Month for the proof' : `Month ${i + 1} of the proof`}
                    </label>
                    <select
                      id={`pm-${i}`}
                      value={m}
                      onChange={(e) => {
                        const next = [...chosen];
                        next[i] = Number(e.target.value);
                        setMonths(next);
                      }}
                    >
                      {MONTHS.map((name, k) => (
                        <option key={name} value={k + 1}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
              {duplicate && (
                <p className="error" role="alert">
                  Each month can only be in the proof once.
                </p>
              )}
            </section>
          )}

          <section className="panel">
            <h2>Before you print</h2>
            <p className="notice notice--info">
              The print settings for a wall calendar haven’t been checked with Officeworks yet.
              Print and fold one test sheet first, and ask the staff if they can print on {sheet}{' '}
              paper, fold it and staple it.
            </p>
            <p>
              <a className="btn btn--quiet" href={hrefOf({ name: 'checklist', id })}>
                Check before printing
              </a>
            </p>
          </section>
        </div>

        <div className="export-side">
          <section className="panel">
            <h2>Make the file</h2>
            <p>
              {pageCount} {kind === 'sheets' ? 'faces' : 'pages'}, about{' '}
              {describeSize(estimateBytes(pageCount))}. {calendarInstruction(kind, sheet)}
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
                : kind === 'proof'
                  ? 'Make the proof'
                  : kind === 'sheets'
                    ? 'Make the sheets'
                    : 'Make the pages'}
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
              <Done job={job} instruction={calendarInstruction(job.kind, sheet)} />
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
