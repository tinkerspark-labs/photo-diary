import { useEffect, useState } from 'react';
import {
  people as loadPeople,
  removeShare,
  setShare,
  shares as loadShares,
  type Person,
  type ShareRole,
  type ShareRow,
} from '../api/sharingApi.js';

const ROLE_WORDS: Record<ShareRole, string> = { view: 'Can look', edit: 'Can edit' };

/** The owner's "Share this diary" section: who has it, what they can do, and adding or removing people. */
export function SharePanel({ diaryId }: { diaryId: string }) {
  const [rows, setRows] = useState<ShareRow[]>([]);
  const [everyone, setEveryone] = useState<Person[]>([]);
  const [who, setWho] = useState('');
  const [role, setRole] = useState<ShareRole>('edit');
  const [error, setError] = useState('');

  useEffect(() => {
    void (async () => {
      const [s, p] = await Promise.all([loadShares(diaryId), loadPeople()]);
      if (s.ok) setRows(s.shares);
      else setError(s.message);
      if (p.ok) setEveryone(p.people);
    })();
  }, [diaryId]);

  const available = everyone.filter((p) => !rows.some((r) => r.accountId === p.id));

  async function change(accountId: string, next: ShareRole) {
    setError('');
    const r = await setShare(diaryId, accountId, next);
    if (r.ok) setRows(r.shares);
    else setError(r.message);
  }
  async function stop(accountId: string) {
    setError('');
    const r = await removeShare(diaryId, accountId);
    if (r.ok) setRows(r.shares);
    else setError(r.message);
  }

  return (
    <section aria-labelledby={`share-${diaryId}`}>
      <h3 id={`share-${diaryId}`}>Share this diary</h3>
      <p>
        <strong>Can look</strong> lets someone see it and make a PDF. <strong>Can edit</strong> also
        lets them change it. It stays yours either way.
      </p>
      {rows.length === 0 && <p>You haven’t shared it with anyone yet.</p>}
      <ul className="rows">
        {rows.map((r) => (
          <li key={r.accountId} className="rows__item">
            <span>
              <strong>{r.name}</strong>
            </span>
            <span className="rows__buttons">
              <select
                aria-label={`What ${r.name} can do`}
                value={r.role}
                onChange={(e) => void change(r.accountId, e.target.value as ShareRole)}
              >
                {(Object.keys(ROLE_WORDS) as ShareRole[]).map((k) => (
                  <option key={k} value={k}>
                    {ROLE_WORDS[k]}
                  </option>
                ))}
              </select>
              <button type="button" className="btn" onClick={() => void stop(r.accountId)}>
                Stop sharing with {r.name}
              </button>
            </span>
          </li>
        ))}
      </ul>
      {available.length > 0 && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (who) void change(who, role).then(() => setWho(''));
          }}
        >
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor={`share-who-${diaryId}`}>Share with</label>
            <select
              id={`share-who-${diaryId}`}
              value={who}
              onChange={(e) => setWho(e.target.value)}
            >
              <option value="">Choose a person</option>
              {available.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor={`share-role-${diaryId}`}>They can</label>
            <select
              id={`share-role-${diaryId}`}
              value={role}
              onChange={(e) => setRole(e.target.value as ShareRole)}
            >
              <option value="edit">Can edit</option>
              <option value="view">Can look</option>
            </select>
          </div>
          <button type="submit" className="btn btn--primary" disabled={!who}>
            Share
          </button>
        </form>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
