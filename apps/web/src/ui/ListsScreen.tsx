import { useCallback, useEffect, useState } from 'react';
import {
  deleteList,
  KIND_WORDS,
  loadListShares,
  loadLists,
  makeList,
  renameList,
  shareList,
  unshareList,
  type ListKind,
  type ListRow,
  type ListShareRow,
} from '../api/listsApi.js';
import { people as loadPeople, type Person, type ShareRole } from '../api/sharingApi.js';
import { session } from '../api/sessionStore.js';
import { ConfirmButton } from './ConfirmButton.js';

const ROLE_WORDS: Record<ShareRole, string> = { view: 'Can look', edit: 'Can edit' };

/**
 * My lists (accounts phase 4): the named birthday lists and school calendar lists a person keeps, who they are
 * shared with, and the ones shared with them. What goes in a list is added from a diary's Dates and School terms
 * pages; which lists a diary shows is chosen in its settings.
 */
export function ListsScreen() {
  const [rows, setRows] = useState<ListRow[]>();
  const [error, setError] = useState('');
  const [kind, setKind] = useState<ListKind>('birthdays');
  const [name, setName] = useState('');
  const reload = useCallback(async () => {
    const r = await loadLists();
    if (r.ok) {
      setRows(r.lists);
      setError('');
    } else setError(r.message);
  }, []);
  useEffect(() => void reload(), [reload]);

  const mine = (rows ?? []).filter((l) => l.role === 'owner');
  const theirs = (rows ?? []).filter((l) => l.role !== 'owner');

  return (
    <div className="lists-screen">
      <h1>My lists</h1>
      <p>
        A list keeps birthdays, or school terms, under a name. A diary shows the lists you choose in
        its settings. Anyone you share a list with as Can edit can change it too.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <form
        className="row"
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await makeList(kind, name.trim());
          if (!r.ok) return setError(r.message);
          setName('');
          await reload();
        }}
      >
        <div className="field">
          <label htmlFor="list-kind">Kind of list</label>
          <select id="list-kind" value={kind} onChange={(e) => setKind(e.target.value as ListKind)}>
            <option value="birthdays">Birthdays</option>
            <option value="schools">School calendars</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="list-name">Name</label>
          <input
            id="list-name"
            value={name}
            maxLength={60}
            placeholder="For example, Family birthdays"
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn--primary needs-edit" disabled={!name.trim()}>
          Make list
        </button>
      </form>

      {rows === undefined && !error && <p role="status">Loading your lists…</p>}
      {rows && mine.length === 0 && <p>You haven’t made a list yet.</p>}
      {(['birthdays', 'schools'] as const).map((k) => {
        const these = mine.filter((l) => l.kind === k);
        return these.length ? (
          <section key={k} aria-label={KIND_WORDS[k]}>
            <h2>{KIND_WORDS[k]}</h2>
            <ul className="item-list">
              {these.map((l) => (
                <ListCard key={l.id} list={l} onChanged={reload} onError={setError} />
              ))}
            </ul>
          </section>
        ) : null;
      })}
      {theirs.length > 0 && (
        <section aria-label="Shared with me">
          <h2>Shared with me</h2>
          <ul className="item-list">
            {theirs.map((l) => (
              <li key={l.id} className="item-card">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span>
                    <strong>{l.name}</strong>{' '}
                    <span className="hint">
                      {KIND_WORDS[l.kind].replace(' lists', ' list')} · {l.ownerName}’s ·{' '}
                      {l.role === 'edit' ? 'Can edit' : 'Can look'}
                    </span>
                  </span>
                  <ConfirmButton
                    className="btn btn--quiet needs-edit"
                    confirm="Tap again to stop seeing it"
                    onConfirm={async () => {
                      const me = session.getState().account;
                      if (me) await unshareList(l.id, me.id);
                      await reload();
                    }}
                  >
                    Stop seeing this list
                    <span className="visually-hidden"> {l.name}</span>
                  </ConfirmButton>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ListCard({
  list,
  onChanged,
  onError,
}: {
  list: ListRow;
  onChanged: () => void;
  onError: (m: string) => void;
}) {
  const [name, setName] = useState(list.name);
  const [shares, setShares] = useState<ListShareRow[]>([]);
  const [everyone, setEveryone] = useState<Person[]>([]);
  const [who, setWho] = useState('');
  const [role, setRole] = useState<ShareRole>('edit');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    void Promise.all([loadListShares(list.id), loadPeople()]).then(([s, p]) => {
      if (s.ok) setShares(s.shares);
      if (p.ok) setEveryone(p.people);
    });
  }, [open, list.id]);
  const free = everyone.filter((p) => !shares.some((s) => s.accountId === p.id));

  return (
    <li className="item-card">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <strong>{list.name}</strong>
        <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Close' : 'Rename, share or delete'}
          <span className="visually-hidden"> {list.name}</span>
        </button>
      </div>
      {open && (
        <div className="stack" style={{ marginTop: '0.75rem' }}>
          <form
            className="row"
            onSubmit={async (e) => {
              e.preventDefault();
              const r = await renameList(list.id, name.trim());
              if (r.ok) onChanged();
              else onError(r.message);
            }}
          >
            <div className="field">
              <label htmlFor={`rn-${list.id}`}>Name</label>
              <input
                id={`rn-${list.id}`}
                value={name}
                maxLength={60}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <button
              type="submit"
              className="btn needs-edit"
              disabled={!name.trim() || name === list.name}
            >
              Rename
            </button>
          </form>

          <p className="visually-hidden" role="status">
            {shares.length === 0
              ? 'Not shared with anyone.'
              : `Shared with ${shares.map((s) => s.name).join(', ')}.`}
          </p>
          <h3>Shared with</h3>
          {shares.length === 0 && <p>Nobody yet.</p>}
          <ul className="rows">
            {shares.map((s) => (
              <li key={s.accountId} className="rows__item">
                <span>
                  <strong>{s.name}</strong> <span className="hint">{ROLE_WORDS[s.role]}</span>
                </span>
                <span className="rows__buttons">
                  <button
                    type="button"
                    className="btn btn--quiet needs-edit"
                    onClick={async () => {
                      const r = await shareList(
                        list.id,
                        s.accountId,
                        s.role === 'edit' ? 'view' : 'edit',
                      );
                      if (r.ok) setShares(r.shares);
                      else onError(r.message);
                    }}
                  >
                    Change to {s.role === 'edit' ? 'Can look' : 'Can edit'}
                    <span className="visually-hidden"> for {s.name}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn--quiet needs-edit"
                    onClick={async () => {
                      const r = await unshareList(list.id, s.accountId);
                      if (r.ok) setShares(r.shares);
                      else onError(r.message);
                    }}
                  >
                    Stop sharing
                    <span className="visually-hidden"> with {s.name}</span>
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {free.length > 0 && (
            <div className="row">
              <div className="field">
                <label htmlFor={`sw-${list.id}`}>Share with</label>
                <select id={`sw-${list.id}`} value={who} onChange={(e) => setWho(e.target.value)}>
                  <option value="">Choose a person…</option>
                  {free.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor={`sr-${list.id}`}>They can</label>
                <select
                  id={`sr-${list.id}`}
                  value={role}
                  onChange={(e) => setRole(e.target.value as ShareRole)}
                >
                  <option value="edit">Can edit</option>
                  <option value="view">Can look</option>
                </select>
              </div>
              <button
                type="button"
                className="btn needs-edit"
                disabled={!who}
                onClick={async () => {
                  const r = await shareList(list.id, who, role);
                  if (r.ok) {
                    setShares(r.shares);
                    setWho('');
                  } else onError(r.message);
                }}
              >
                Share
              </button>
            </div>
          )}
          <p>
            <ConfirmButton
              className="btn btn--danger needs-edit"
              confirm="Tap again to delete the list"
              onConfirm={async () => {
                const r = await deleteList(list.id);
                if (r.ok) onChanged();
                else onError(r.message);
              }}
            >
              Delete this list
              <span className="visually-hidden"> {list.name}</span>
            </ConfirmButton>{' '}
            <span className="hint">
              Diaries using it will stop showing it. This can’t be undone. A list that is shared, or
              used in someone else’s diary, can’t be deleted until you stop sharing it.
            </span>
          </p>
        </div>
      )}
    </li>
  );
}
