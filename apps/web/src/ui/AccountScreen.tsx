import { useEffect, useState, type FormEvent } from 'react';
import {
  changePassword,
  myDevices,
  renameMyDevice,
  signOutMyDevice,
  when,
  type DeviceRow,
} from '../api/accountsApi.js';
import {
  myEmail,
  removeMyEmail,
  setMyEmail,
  verifyMyEmail,
  type MyEmail,
} from '../api/emailApi.js';
import { logout } from '../api/session.js';
import { session } from '../api/sessionStore.js';
import { ConfirmButton } from './ConfirmButton.js';
import { MfaPanel } from './MfaPanel.js';
import { useVanilla } from './useStore.js';

/** The password form. Used on My account, and on its own when a person has to choose a new password first. */
export function PasswordForm({ onDone, heading }: { onDone?: () => void; heading?: string }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setDone(false);
    if (next !== again) {
      setError('The two new passwords are different. Type the new password again.');
      return;
    }
    setBusy(true);
    const r = await changePassword(current, next);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setCurrent('');
    setNext('');
    setAgain('');
    setDone(true);
    session.getState().setMustChange(false);
    onDone?.();
  }

  return (
    <form onSubmit={submit} className="panel">
      <h2>{heading ?? 'Change your password'}</h2>
      <div className="field">
        <label htmlFor="cur-pw">Your password now</label>
        <input
          id="cur-pw"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="new-pw">New password</label>
        <input
          id="new-pw"
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          aria-describedby="new-pw-hint"
        />
        <span id="new-pw-hint" className="hint">
          At least 10 characters. Your other devices will need the new password.
        </span>
      </div>
      <div className="field">
        <label htmlFor="again-pw">Type the new password again</label>
        <input
          id="again-pw"
          type="password"
          autoComplete="new-password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
        />
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {done && <p role="status">Your password was changed.</p>}
      <button
        type="submit"
        className="btn btn--primary needs-edit"
        disabled={busy || !current || !next || !again}
      >
        {busy ? 'Saving…' : 'Change password'}
      </button>
    </form>
  );
}

/** Shown on its own, in place of the diary, until a new password has been chosen. */
export function MustChangePassword() {
  const who = useVanilla(session, (s) => s.account?.name);
  return (
    <div className="login">
      <div className="login__card">
        <h1>Choose your own password</h1>
        <p>
          {who ? `${who}, the` : 'The'} admin gave you a temporary password. Choose one of your own
          to carry on.
        </p>
        <PasswordForm heading="Your new password" />
        <button type="button" className="btn btn--quiet" onClick={() => void logout()}>
          Log out
        </button>
      </div>
    </div>
  );
}

/** My account: the devices signed in as me, and my password. */
export function AccountScreen() {
  const me = useVanilla(session, (s) => s.account);
  const [devices, setDevices] = useState<DeviceRow[]>();
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<string>();
  const [draft, setDraft] = useState('');

  async function load() {
    const r = await myDevices();
    if (r.ok) setDevices(r.devices);
    else setError(r.message);
  }
  useEffect(() => {
    void load();
  }, []);

  async function rename(d: DeviceRow) {
    const name = draft.trim();
    if (!name) return;
    const r = await renameMyDevice(d.id, name);
    if (!r.ok) return setError(r.message);
    if (d.current) session.getState().setDeviceName(name);
    setEditing(undefined);
    setError('');
    await load();
  }
  async function signOut(d: DeviceRow) {
    const r = await signOutMyDevice(d.id);
    if (!r.ok) return setError(r.message);
    if (d.current) return void logout();
    await load();
  }

  return (
    <>
      <h1>My account</h1>
      <p>
        You are logged in as <strong>{me?.name}</strong>
        {me?.isAdmin ? ' (admin)' : ''}.
      </p>

      <section className="panel" aria-labelledby="devices-h">
        <h2 id="devices-h">My devices</h2>
        <p className="hint">
          Each device you log in on. Its name shows beside your changes in History. If one is lost,
          log it out here.
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {!devices && !error && <p>Loading…</p>}
        <ul className="rows">
          {devices?.map((d) => (
            <li key={d.id} className="rows__item">
              {editing === d.id ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void rename(d);
                  }}
                >
                  <div className="field" style={{ margin: 0 }}>
                    <label htmlFor={`dn-${d.id}`}>Device name</label>
                    <input
                      id={`dn-${d.id}`}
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
                <>
                  <div>
                    <strong>{d.name || 'Not named yet'}</strong>
                    {d.current && <span className="tag"> This device</span>}
                    <br />
                    <span className="hint">Last used {when(d.lastSeenAt)}</span>
                  </div>
                  <div>
                    <button
                      type="button"
                      className="btn needs-edit"
                      onClick={() => {
                        setEditing(d.id);
                        setDraft(d.name);
                      }}
                    >
                      Rename
                    </button>
                    <ConfirmButton
                      className="btn btn--danger needs-edit"
                      confirm={d.current ? 'Tap again to log out' : 'Tap again to log it out'}
                      onConfirm={() => void signOut(d)}
                    >
                      {d.current ? 'Log out' : 'Log this device out'}
                    </ConfirmButton>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      </section>

      <MfaPanel />

      <EmailPanel />

      <PasswordForm />
    </>
  );
}

/**
 * An email address, for getting back in if the password is forgotten. The address is only used once a code sent to it
 * has been typed back. Left out when the diary has no mail account set up.
 */
function EmailPanel() {
  const [mine, setMine] = useState<MyEmail>();
  const [draft, setDraft] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    const r = await myEmail();
    if (r.ok) setMine(r);
  }
  useEffect(() => {
    void load();
  }, []);

  if (!mine?.enabled) return null;

  async function save(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNote('');
    setBusy(true);
    const r = await setMyEmail(draft.trim(), password);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setNote(r.message ?? 'A code has been sent. Type it below.');
    setDraft('');
    setPassword('');
    await load();
  }
  async function confirm(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNote('');
    setBusy(true);
    const r = await verifyMyEmail(code.trim());
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setCode('');
    setNote('Your email address is confirmed.');
    await load();
  }
  async function remove() {
    setError('');
    setNote('');
    const r = await removeMyEmail(password);
    if (!r.ok) return setError(r.message);
    setPassword('');
    setNote('Your email address was removed.');
    await load();
  }

  const waiting = mine.pending ?? (mine.email && !mine.verified ? mine.email : undefined);
  return (
    <section className="panel" aria-labelledby="email-h">
      <h2 id="email-h">My email address</h2>
      <p className="hint">
        If you forget your password, a code sent to this address lets you choose a new one. We only
        use it for that, and to tell you about a log-in on a device you haven’t used before.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {note && <p role="status">{note}</p>}
      {mine.email && (
        <p>
          <strong>{mine.email}</strong> {mine.verified ? '(confirmed)' : '(not confirmed yet)'}
        </p>
      )}
      {waiting && (
        <form onSubmit={confirm}>
          <div className="field">
            <label htmlFor="email-code">The 6-digit code we sent to {waiting}</label>
            <input
              id="email-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </div>
          <button
            type="submit"
            className="btn btn--primary needs-edit"
            disabled={busy || code.trim().length !== 6}
          >
            Confirm the address
          </button>
        </form>
      )}
      <form onSubmit={save}>
        <div className="field">
          <label htmlFor="email-new">
            {mine.email ? 'Use a different address' : 'Your email address'}
          </label>
          <input
            id="email-new"
            type="email"
            autoComplete="email"
            maxLength={120}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="email-pw">Your password</label>
          <input
            id="email-pw"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-describedby="email-pw-hint"
          />
          <span id="email-pw-hint" className="hint">
            Needed to change or remove an address, so nobody else can do it for you.
          </span>
        </div>
        <button
          type="submit"
          className="btn needs-edit"
          disabled={busy || !draft.trim() || !password}
        >
          Send me a code
        </button>
        {mine.email && (
          <ConfirmButton
            className="btn btn--quiet needs-edit"
            confirm="Tap again to remove it"
            disabled={!password}
            onConfirm={() => void remove()}
          >
            Remove my address
          </ConfirmButton>
        )}
      </form>
    </section>
  );
}
