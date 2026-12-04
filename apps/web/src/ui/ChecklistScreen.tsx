import { useEffect, useState } from 'react';
import { actYear } from '@photo-diary/renderer';
import { loadLibrary, photoStore } from '../api/assets.js';
import { groupFindings, type Group } from '../api/checklist.js';
import { findProblems } from './preflight.js';
import { useDiary } from './useDiary.js';
import { hrefOf } from './useRoute.js';

export function ChecklistScreen({ id }: { id: string }) {
  const { diary, doc, status } = useDiary(id);
  const [groups, setGroups] = useState<Group[]>();
  const [progress, setProgress] = useState({ done: 0, total: 1 });
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!doc) return;
    let stop = false;
    setGroups(undefined);
    setError('');
    // Photo sizes come from the library: wait until the library has been read.
    // Photo sizes come from the library, so read it fresh first.
    loadLibrary()
      .then(() =>
        findProblems(
          doc,
          photoStore.getState().photos,
          (done, total) => !stop && setProgress({ done, total }),
          () => stop,
        ),
      )
      .then((found) => !stop && setGroups(groupFindings(found, id)))
      .catch((e: Error) => !stop && setError(e.message));
    return () => {
      stop = true;
    };
    // Checks again when she presses "Check again", not on every keystroke.
  }, [diary?.id, round, doc === undefined]);

  if (status === 'missing')
    return (
      <p className="error">
        That diary isn’t there. <a href={hrefOf({ name: 'diaries' })}>Back to My diaries</a>
      </p>
    );
  if (!diary || !doc) return <p>Loading the diary…</p>;

  const holidayYears = [doc.year, ...(doc.startMonth === 1 ? [] : [doc.year + 1])];
  const noData = holidayYears.filter((y) => !actYear(y));
  const total = (groups ?? []).reduce((n, g) => n + g.items.length, 0) + noData.length;

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>Check before printing</h1>
        <a className="btn" href={hrefOf({ name: 'diary', id })}>
          {doc.calendar ? 'All months' : 'All weeks'}
        </a>
      </div>
      <p style={{ marginTop: '0.75rem' }}>
        Looks at every page for things that won’t print as you’d expect. Nothing here stops you
        printing: it’s a list to work through.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!groups && !error && (
        <p role="status">
          Checking page {progress.done} of {progress.total}…
        </p>
      )}
      {groups && (
        <div
          role="status"
          className={`notice ${total === 0 ? 'notice--info' : ''}`}
          style={{ marginTop: '1rem' }}
        >
          <p>
            {total === 0
              ? 'Everything looks ready.'
              : `${total} thing${total === 1 ? '' : 's'} to look at.`}
          </p>
          <button type="button" className="btn" onClick={() => setRound((r) => r + 1)}>
            Check again
          </button>
        </div>
      )}
      {noData.length > 0 && groups && (
        <section className="panel">
          <h2>Dates we don’t have</h2>
          <p>
            There is no built-in holiday data for {noData.join(' and ')}, so public holidays and
            school terms won’t show for {noData.length === 1 ? 'that year' : 'those years'}. Events
            and birthdays still do.
          </p>
        </section>
      )}
      {(groups ?? []).map((g) => (
        <section key={g.id} className="panel">
          <h2>
            {g.title} ({g.items.length})
          </h2>
          {g.hint && <p className="hint">{g.hint}</p>}
          <ul className="check-list">
            {g.items.map((f, i) => (
              <li key={i}>
                <a href={hrefOf(f.route)}>
                  <strong>{f.where}</strong>
                  {f.message ? ` · ${f.message}` : ''}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
