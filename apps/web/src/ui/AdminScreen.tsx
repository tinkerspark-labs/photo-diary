import { useEffect, useState, type FormEvent } from 'react';
import {
  adminAccounts,
  adminAddAccount,
  adminApprove,
  adminDevices,
  adminDismiss,
  adminPatchAccount,
  adminRequests,
  adminSignOutDevice,
  adminSignins,
  adminTemporaryPassword,
  when,
  type AccountRow,
  type DeviceRow,
  type RequestRow,
  type SigninRow,
} from '../api/accountsApi.js';
import { adminResetMfa } from '../api/mfaApi.js';
import { handOver, unclaimed, type Unclaimed } from '../api/sharingApi.js';
import { session } from '../api/sessionStore.js';
import { AdminUsage } from './AdminUsage.js';
import { ConfirmButton } from './ConfirmButton.js';
import { hrefOf } from './useRoute.js';
import { useVanilla } from './useStore.js';

/** A temporary password is shown once. Select it so it can be copied or read out. */
function TemporaryPassword({
  who,
  password,
  onClose,
}: {
  who: string;
  password: string;
  onClose: () => void;
}) {
  return (
    <div className="notice notice--info" role="status">
      <p>
        Temporary password for <strong>{who}</strong>. It is only shown now. They choose their own
        when they log in.
      </p>
      <input
        readOnly
        aria-label={`Temporary password for ${who}`}
        value={password}
        onFocus={(e) => e.currentTarget.select()}
        style={{ fontFamily: 'ui-monospace, monospace', fontSize: '1.1rem' }}
      />
      <button type="button" className="btn" onClick={onClose}>
        Done
      </button>
    </div>
  );
}

/** Manage accounts. Only the admin gets here; the server checks it again on every call. */
export function AdminScreen() {
  const me = useVanilla(session, (s) => s.account);
  const [accounts, setAccounts] = useState<AccountRow[]>();
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [signins, setSignins] = useState<SigninRow[]>([]);
  const [devices, setDevices] = useState<{ id: string; list: DeviceRow[] }>();
  const [error, setError] = useState('');
  const [temp, setTemp] = useState<{ who: string; password: string }>();
  const [newName, setNewName] = useState('');
  const [newAdmin, setNewAdmin] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [draft, setDraft] = useState('');
  const [left, setLeft] = useState<Unclaimed>();
  const [giveTo, setGiveTo] = useState('');
  const [handed, setHanded] = useState('');

  async function load() {
    const [a, r, s, u] = await Promise.all([
      adminAccounts(),
      adminRequests(),
      adminSignins(),
      unclaimed(),
    ]);
    if (u.ok) setLeft(u);
    if (a.ok) setAccounts(a.accounts);
    else setError(a.message);
    if (r.ok) setRequests(r.requests);
    if (s.ok) setSignins(s.signins);
  }
  useEffect(() => {
    void load();
  }, []);

  if (me && !me.isAdmin) return <p>Only the admin can manage accounts.</p>;

  const fail = (m: string) => setError(m);

  async function add(e: FormEvent) {
    e.preventDefault();
    setError('');
    const r = await adminAddAccount(newName.trim(), newAdmin);
    if (!r.ok) return fail(r.message);
    setTemp({ who: r.account.name, password: r.temporaryPassword });
    setNewName('');
    setNewAdmin(false);
    await load();
  }
  async function patch(a: AccountRow, p: { name?: string; isAdmin?: boolean; disabled?: boolean }) {
    setError('');
    const r = await adminPatchAccount(a.id, p);
    if (!r.ok) return fail(r.message);
    setEditing(undefined);
    await load();
  }
  async function reset(a: AccountRow) {
    setError('');
    const r = await adminTemporaryPassword(a.id);
    if (!r.ok) return fail(r.message);
    setTemp({ who: a.name, password: r.temporaryPassword });
    await load();
  }
  async function showDevices(a: AccountRow) {
    if (devices?.id === a.id) return setDevices(undefined);
    const r = await adminDevices(a.id);
    if (r.ok) setDevices({ id: a.id, list: r.devices });
    else fail(r.message);
  }
  async function approve(r: RequestRow) {
    setError('');
    const a = await adminApprove(r.id);
    if (!a.ok) return fail(a.message);
    setTemp({ who: a.accountName, password: a.temporaryPassword });
    await load();
  }

  return (
    <>
      <h1>Manage accounts</h1>
      <p>
        Add the people who use the diary, give a new password to someone who has forgotten theirs,
        and log a lost device out. <a href={hrefOf({ name: 'backup' })}>Backup and restore</a> is
        here too, because it covers everyone’s diaries.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {temp && <TemporaryPassword {...temp} onClose={() => setTemp(undefined)} />}

      {requests.length > 0 && (
        <section className="panel" aria-labelledby="req-h">
          <h2 id="req-h">Asked for a new password ({requests.length})</h2>
          <ul className="rows">
            {requests.map((r) => (
              <li key={r.id} className="rows__item">
                <div>
                  <strong>{r.accountName}</strong>
                  <br />
                  <span className="hint">Asked {when(r.requestedAt)}</span>
                </div>
                <div>
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => void approve(r)}
                  >
                    Give a new password
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void adminDismiss(r.id).then(load)}
                  >
                    Ignore
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="panel" aria-labelledby="acc-h">
        <h2 id="acc-h">People</h2>
        {!accounts && !error && <p>Loading…</p>}
        <ul className="rows">
          {accounts?.map((a) => (
            <li key={a.id} className="rows__item rows__item--col">
              {editing === a.id ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void patch(a, { name: draft.trim() });
                  }}
                >
                  <div className="field" style={{ margin: 0 }}>
                    <label htmlFor={`an-${a.id}`}>Name</label>
                    <input
                      id={`an-${a.id}`}
                      type="text"
                      maxLength={40}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      autoFocus
                    />
                  </div>
                  <button type="submit" className="btn btn--primary" disabled={!draft.trim()}>
                    Save
                  </button>
                  <button type="button" className="btn" onClick={() => setEditing(undefined)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <div>
                  <strong>{a.name}</strong>
                  {a.isAdmin && <span className="tag"> Admin</span>}
                  {a.disabledAt && <span className="tag"> Turned off</span>}
                  {a.id === me?.id && <span className="tag"> You</span>}
                  <br />
                  <span className="hint">
                    Last used {when(a.lastSeenAt)}
                    {a.mustChangePassword ? ' · has a temporary password' : ''}
                    {a.mfaEnabled ? ' · authenticator on' : ''}
                    {a.emailConfirmed ? ' · email confirmed' : ''}
                  </span>
                </div>
              )}
              <div className="rows__buttons">
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() => {
                    setEditing(a.id);
                    setDraft(a.name);
                  }}
                >
                  Rename
                </button>
                <ConfirmButton
                  className="btn btn--small"
                  confirm="Tap again: new password"
                  onConfirm={() => void reset(a)}
                >
                  New password
                </ConfirmButton>
                {a.mfaEnabled && (
                  <ConfirmButton
                    className="btn btn--small"
                    confirm="Tap again: clear their authenticator"
                    onConfirm={() => void adminResetMfa(a.id).then(() => load())}
                  >
                    Reset authenticator
                  </ConfirmButton>
                )}
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() => void showDevices(a)}
                >
                  {devices?.id === a.id ? 'Hide devices' : 'Devices'}
                </button>
                <ConfirmButton
                  className="btn btn--small"
                  confirm={a.isAdmin ? 'Tap again: make not admin' : 'Tap again: make admin'}
                  onConfirm={() => void patch(a, { isAdmin: !a.isAdmin })}
                >
                  {a.isAdmin ? 'Make not admin' : 'Make admin'}
                </ConfirmButton>
                {a.disabledAt ? (
                  <button
                    type="button"
                    className="btn btn--small"
                    onClick={() => void patch(a, { disabled: false })}
                  >
                    Turn back on
                  </button>
                ) : (
                  <ConfirmButton
                    className="btn btn--small btn--danger"
                    confirm="Tap again to turn off"
                    onConfirm={() => void patch(a, { disabled: true })}
                  >
                    Turn off
                  </ConfirmButton>
                )}
              </div>
              {devices?.id === a.id && (
                <ul className="rows" style={{ width: '100%' }}>
                  {devices.list.length === 0 && <li className="hint">No devices are logged in.</li>}
                  {devices.list.map((d) => (
                    <li key={d.id} className="rows__item">
                      <span>
                        {d.name || 'Not named yet'}{' '}
                        <span className="hint">· last used {when(d.lastSeenAt)}</span>
                      </span>
                      <ConfirmButton
                        className="btn btn--small btn--danger"
                        confirm="Tap again to log it out"
                        onConfirm={() =>
                          void adminSignOutDevice(d.id).then(async () => {
                            const r = await adminDevices(a.id);
                            if (r.ok) setDevices({ id: a.id, list: r.devices });
                          })
                        }
                      >
                        Log it out
                      </ConfirmButton>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </section>

      <form className="panel" onSubmit={add} aria-labelledby="add-h">
        <h2 id="add-h">Add a person</h2>
        <div className="field">
          <label htmlFor="add-name">Name</label>
          <input
            id="add-name"
            type="text"
            maxLength={40}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={newAdmin}
            onChange={(e) => setNewAdmin(e.target.checked)}
          />{' '}
          They can manage accounts too
        </label>
        <p className="hint">You will be given a temporary password to pass on.</p>
        <button type="submit" className="btn btn--primary" disabled={!newName.trim()}>
          Add
        </button>
      </form>

      {left && (left.diaries.length > 0 || left.photos > 0 || left.lists > 0) && (
        <section className="panel" aria-labelledby="unclaimed-h">
          <h2 id="unclaimed-h">Not given to anyone yet</h2>
          <p>
            These were here before everyone had their own login. Nobody can see them until you give
            them to someone.
          </p>
          <ul className="rows">
            {left.diaries.map((d) => (
              <li key={d.id} className="rows__item">
                <strong>{d.title || `${d.year} diary`}</strong> <span>{d.year}</span>
              </li>
            ))}
          </ul>
          <p>
            {left.photos} {left.photos === 1 ? 'photo' : 'photos'}, {left.lists}{' '}
            {left.lists === 1
              ? 'list of birthdays or school terms'
              : 'lists of birthdays or school terms'}
          </p>
          <div className="row">
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor="give-to">Give all of it to</label>
              <select id="give-to" value={giveTo} onChange={(e) => setGiveTo(e.target.value)}>
                <option value="">Choose a person</option>
                {(accounts ?? [])
                  .filter((a) => !a.disabledAt)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </div>
            <ConfirmButton
              className="btn btn--primary"
              confirm="Tap again to give it"
              disabled={!giveTo}
              onConfirm={() =>
                void (async () => {
                  setError('');
                  const r = await handOver(giveTo);
                  if (!r.ok) return fail(r.message);
                  setHanded(
                    `Gave ${r.diaries} ${r.diaries === 1 ? 'diary' : 'diaries'}, ${r.photos} ${r.photos === 1 ? 'photo' : 'photos'} and ${r.lists} ${r.lists === 1 ? 'list' : 'lists'} to ${(accounts ?? []).find((a) => a.id === giveTo)?.name ?? 'them'}.`,
                  );
                  setGiveTo('');
                  await load();
                })()
              }
            >
              Give it
            </ConfirmButton>
          </div>
        </section>
      )}
      {handed && (
        <p className="notice notice--info" role="status">
          {handed}
        </p>
      )}
      <AdminUsage onChanged={() => void load()} />

      <section className="panel" aria-labelledby="log-h">
        <h2 id="log-h">Recent log-ins</h2>
        <div style={{ overflowX: 'auto' }}>
          <table className="plain plain--stack">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Name</th>
                <th scope="col">Device</th>
                <th scope="col">What happened</th>
              </tr>
            </thead>
            <tbody>
              {signins.slice(0, 30).map((s, i) => (
                <tr key={i}>
                  <td data-label="When">{when(s.at)}</td>
                  <td data-label="Name">{s.nameTried}</td>
                  <td data-label="Device">{s.deviceName || '—'}</td>
                  <td data-label="Result">
                    {s.result === 'ok'
                      ? 'Logged in'
                      : s.result === 'setup'
                        ? 'Set up the diary'
                        : s.result === 'blocked-remote'
                          ? 'Refused: home Wi-Fi only'
                          : 'Wrong name or password'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
