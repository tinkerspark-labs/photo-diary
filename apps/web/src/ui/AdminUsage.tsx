import { useCallback, useEffect, useRef, useState } from 'react';
import { when } from '../api/accountsApi.js';
import { bytesWords } from '../api/galleryApi.js';
import {
  GB,
  loadUsage,
  removeAccount,
  setStorageLimit,
  whatTheyOwn,
  type UsageRow,
  type WhatTheyOwn,
} from '../api/adminExtrasApi.js';
import { session } from '../api/sessionStore.js';
import { ConfirmButton } from './ConfirmButton.js';
import { useVanilla } from './useStore.js';

/** The admin's table of what each person uses, their photo space limit, and removing a person. */
export function AdminUsage({ onChanged }: { onChanged: () => void }) {
  const me = useVanilla(session, (s) => s.account?.id);
  const [rows, setRows] = useState<UsageRow[]>();
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [limits, setLimits] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState<UsageRow>();
  const removeButton = useRef<HTMLButtonElement | null>(null);
  const reload = useCallback(async () => {
    const r = await loadUsage();
    if (r.ok) setRows(r.accounts);
    else setError(r.message);
  }, []);
  useEffect(() => void reload(), [reload]);

  async function saveLimit(a: UsageRow) {
    setError('');
    setNote('');
    const text = (limits[a.id] ?? '').trim();
    const gb = text === '' ? null : Number(text);
    if (gb !== null && (!Number.isFinite(gb) || gb < 0))
      return setError(
        'Type the space as a number of gigabytes, for example 5. Leave it empty for no limit.',
      );
    const r = await setStorageLimit(a.id, gb);
    if (!r.ok) return setError(r.message);
    setNote(
      r.limitBytes
        ? `${a.name} can now use up to ${bytesWords(r.limitBytes)} for photos.`
        : `${a.name} has no limit on photo space.`,
    );
    setLimits((l) => Object.fromEntries(Object.entries(l).filter(([k]) => k !== a.id)));
    await reload();
  }

  return (
    <section className="panel" aria-labelledby="usage-h">
      <h2 id="usage-h">What each person uses</h2>
      <p>
        Photo space counts every photo a person added, including ones deleted in the last 30 days. A
        person at their limit can’t add more photos until they delete some, or you raise it.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {note && (
        <p className="notice notice--info" role="status">
          {note}
        </p>
      )}
      {rows === undefined && !error && <p>Loading…</p>}
      {rows && (
        <div className="table-wrap">
          <table className="plain plain--stack">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Diaries</th>
                <th scope="col">Photos</th>
                <th scope="col">Space used</th>
                <th scope="col">Limit (GB)</th>
                <th scope="col">Last used</th>
                <th scope="col">
                  <span className="visually-hidden">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td data-label="Person">
                    <strong>{a.name}</strong>
                    {a.isAdmin && <span className="hint"> manages accounts</span>}
                    {a.disabled && <span className="hint"> turned off</span>}
                  </td>
                  <td data-label="Diaries">{a.diaries}</td>
                  <td data-label="Photos">{a.photos}</td>
                  <td data-label="Space used">{bytesWords(a.usedBytes)}</td>
                  <td data-label="Limit (GB)">
                    {a.isAdmin ? (
                      '—'
                    ) : (
                      <span className="row">
                        <input
                          type="text"
                          inputMode="decimal"
                          className="needs-edit"
                          style={{ width: '5rem' }}
                          aria-label={`Photo space limit for ${a.name}, in gigabytes (empty for none)`}
                          placeholder="None"
                          value={
                            limits[a.id] ??
                            (a.limitBytes ? String(+(a.limitBytes / GB).toFixed(2)) : '')
                          }
                          onChange={(e) => setLimits({ ...limits, [a.id]: e.target.value })}
                        />
                        <button
                          type="button"
                          className="btn needs-edit"
                          disabled={limits[a.id] === undefined}
                          onClick={() => void saveLimit(a)}
                        >
                          Save
                          <span className="visually-hidden"> limit for {a.name}</span>
                        </button>
                      </span>
                    )}
                  </td>
                  <td data-label="Last used">{when(a.lastSeenAt)}</td>
                  <td>
                    {a.id !== me && (
                      <button
                        type="button"
                        className="btn btn--danger needs-edit"
                        onClick={(e) => {
                          removeButton.current = e.currentTarget;
                          setRemoving(a);
                        }}
                      >
                        Remove <span className="visually-hidden">{a.name}</span>…
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {removing && (
        <RemovePerson
          person={removing}
          others={(rows ?? []).filter((r) => r.id !== removing.id && !r.isAdmin && !r.disabled)}
          onCancel={() => {
            setRemoving(undefined);
            removeButton.current?.focus();
          }}
          onDone={(message) => {
            setRemoving(undefined);
            setNote(message);
            void reload();
            onChanged();
          }}
        />
      )}
    </section>
  );
}

function RemovePerson({
  person,
  others,
  onCancel,
  onDone,
}: {
  person: UsageRow;
  others: UsageRow[];
  onCancel: () => void;
  onDone: (message: string) => void;
}) {
  const [own, setOwn] = useState<WhatTheyOwn>();
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [listsTo, setListsTo] = useState<string>('');
  const [error, setError] = useState('');
  useEffect(() => {
    void whatTheyOwn(person.id).then((r) => (r.ok ? setOwn(r) : setError(r.message)));
  }, [person.id]);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (own) heading.current?.focus();
  }, [own]);
  if (!own)
    return (
      <p role="status" aria-live="polite">
        {error || 'Checking what they own…'}
      </p>
    );
  const ready = own.diaries.every((d) => choice[d.id]) && (own.lists === 0 || listsTo !== '');
  const nobody = others.length === 0;

  return (
    <div className="panel" role="group" aria-labelledby="remove-h" style={{ marginTop: '1rem' }}>
      <h3 id="remove-h" ref={heading} tabIndex={-1}>
        Remove {person.name}
      </h3>
      <p>
        {person.name} won’t be able to log in again. Choose where their things go first.
        {own.photos > 0 &&
          ` Their ${own.photos} ${own.photos === 1 ? 'photo' : 'photos'} go with the diaries that use them, and the rest are deleted for good after 30 days.`}
      </p>
      {own.diaries.length === 0 && <p>They don’t own any diaries.</p>}
      {own.diaries.map((d) => (
        <div className="field" key={d.id}>
          <label htmlFor={`rm-${d.id}`}>
            {d.title || 'Diary'} {d.year}
          </label>
          <select
            id={`rm-${d.id}`}
            value={choice[d.id] ?? ''}
            onChange={(e) => setChoice({ ...choice, [d.id]: e.target.value })}
          >
            <option value="">Choose…</option>
            {others.map((o) => (
              <option key={o.id} value={o.id}>
                Give it to {o.name}
              </option>
            ))}
            <option value="bin">Move it to your Recently deleted (removed after 30 days)</option>
          </select>
        </div>
      ))}
      {own.lists > 0 && (
        <div className="field">
          <label htmlFor="rm-lists">
            Their {own.lists} {own.lists === 1 ? 'list' : 'lists'} of birthdays and school terms
          </label>
          <select id="rm-lists" value={listsTo} onChange={(e) => setListsTo(e.target.value)}>
            <option value="">Choose…</option>
            {others.map((o) => (
              <option key={o.id} value={o.id}>
                Give them to {o.name}
              </option>
            ))}
            <option value="none">Delete them</option>
          </select>
        </div>
      )}
      {nobody && own.diaries.length > 0 && (
        <p className="hint">
          Nobody else can take a diary, so it can only go to your Recently deleted.
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="row">
        <ConfirmButton
          className="btn btn--danger"
          confirm={`Tap again to remove ${person.name}`}
          disabled={!ready}
          onConfirm={async () => {
            const r = await removeAccount(person.id, {
              diaries: choice,
              listsTo: listsTo === '' || listsTo === 'none' ? null : listsTo,
            });
            if (!r.ok) return setError(r.message);
            onDone(
              [
                `Removed ${person.name}.`,
                r.diaries > 0 &&
                  `${r.diaries} ${r.diaries === 1 ? 'diary was' : 'diaries were'} given away.`,
                r.binned > 0 && `${r.binned} moved to Recently deleted.`,
              ]
                .filter(Boolean)
                .join(' '),
            );
          }}
        >
          Remove {person.name}
        </ConfirmButton>
        <button type="button" className="btn" onClick={onCancel}>
          Keep {person.name}
        </button>
      </div>
    </div>
  );
}
