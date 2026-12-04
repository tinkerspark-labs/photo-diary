import { useEffect, useRef, useState, type FormEvent } from 'react';
import { disableMfa, enableMfa, myMfa, newRecoveryCodes, startMfa } from '../api/mfaApi.js';
import { logout } from '../api/session.js';
import { session } from '../api/sessionStore.js';
import { useVanilla } from './useStore.js';

/** The key in groups of four, so it is easy to read out and type. */
const grouped = (key: string) => key.replace(/(.{4})/g, '$1 ').trim();

/** The recovery codes, shown once, with a way to copy them and a tick to say they are safe. */
function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const box = useRef<HTMLPreElement>(null);
  const [saved, setSaved] = useState(false);
  const [note, setNote] = useState('');
  // Over plain LAN HTTP the browser has no clipboard API (G-16), so select the text and use the older copy command.
  function copy() {
    const el = box.current;
    let ok = false;
    if (el) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
    }
    setNote(ok ? 'Copied.' : 'The codes are selected. Press and hold them, then choose Copy.');
  }
  return (
    <div role="group" aria-labelledby="rc-h">
      <h3 id="rc-h">Your recovery codes</h3>
      <p>
        Keep these somewhere safe, away from your phone. Each one works once, if you lose the phone
        with the app on it. <strong>They are shown only now.</strong>
      </p>
      <pre
        ref={box}
        tabIndex={0}
        aria-label="Recovery codes"
        style={{ whiteSpace: 'pre-wrap', userSelect: 'text', margin: '0 0 0.75rem' }}
      >
        {codes.join('\n')}
      </pre>
      <button type="button" className="btn" onClick={copy}>
        Copy the codes
      </button>
      {note && (
        <p role="status" className="hint">
          {note}
        </p>
      )}
      <label className="check-row">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        <span>I have saved my recovery codes somewhere safe</span>
      </label>
      <button type="button" className="btn btn--primary" disabled={!saved} onClick={onDone}>
        Done
      </button>
    </div>
  );
}

/**
 * Setting up an authenticator app: the key (and, on a phone, a link that opens the app with the key already in it), then
 * the first code to prove it works, then the recovery codes.
 */
export function MfaSetup({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState<'ready' | 'code' | 'codes'>('ready');
  const [key, setKey] = useState('');
  const [link, setLink] = useState('');
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function begin() {
    setError('');
    setBusy(true);
    const r = await startMfa();
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setKey(r.key);
    setLink(r.otpauth);
    setStep('code');
  }
  async function confirm(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    const r = await enableMfa(code.trim());
    setBusy(false);
    if (!r.ok) return setError(r.message);
    // Not marked as on yet: on the forced set-up screen that would close it before the recovery codes have been seen.
    setCodes(r.recoveryCodes);
    setStep('codes');
  }

  if (step === 'codes') return <RecoveryCodes codes={codes} onDone={onDone} />;
  return (
    <div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {step === 'ready' && (
        <>
          <p>
            You will need an authenticator app on your phone, such as Google Authenticator or
            Microsoft Authenticator. It shows a new 6-digit code every 30 seconds.
          </p>
          <button
            type="button"
            className="btn btn--primary"
            disabled={busy}
            onClick={() => void begin()}
          >
            Set up my authenticator app
          </button>
        </>
      )}
      {step === 'code' && (
        <form onSubmit={confirm}>
          <ol>
            <li>
              On your phone, open the authenticator app and choose to add an account.{' '}
              <a className="btn btn--small" href={link}>
                Open it with the key already in
              </a>{' '}
              (on a phone). Or choose “enter a setup key” and type this key, with the account name
              Photo Diary:
              <p>
                <strong style={{ fontFamily: 'monospace', userSelect: 'all' }}>
                  {grouped(key)}
                </strong>
              </p>
            </li>
            <li>Then type the 6 digits the app shows for Photo Diary now.</li>
          </ol>
          <div className="field">
            <label htmlFor="mfa-code">The 6-digit code</label>
            <input
              id="mfa-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={7}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoFocus
            />
          </div>
          <button
            type="submit"
            className="btn btn--primary"
            disabled={busy || code.replace(/\s/g, '').length !== 6}
          >
            Turn it on
          </button>
        </form>
      )}
    </div>
  );
}

/** My account: whether the authenticator app is on, and turning it off or getting new recovery codes. */
export function MfaPanel() {
  const [state, setState] = useState<{ enabled: boolean; recoveryLeft: number }>();
  const [setting, setSetting] = useState(false);
  const [managing, setManaging] = useState<'off' | 'codes'>();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [fresh, setFresh] = useState<string[]>();

  async function load() {
    const r = await myMfa();
    if (r.ok) setState(r);
  }
  useEffect(() => {
    void load();
  }, []);
  if (!state) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNote('');
    if (managing === 'off') {
      const r = await disableMfa(password, code.trim());
      if (!r.ok) return setError(r.message);
      session.getState().setMfa(false);
      setNote('Your authenticator app is turned off.');
    } else {
      const r = await newRecoveryCodes(password, code.trim());
      if (!r.ok) return setError(r.message);
      setFresh(r.recoveryCodes);
    }
    setManaging(undefined);
    setPassword('');
    setCode('');
    await load();
  }

  return (
    <section className="panel" aria-labelledby="mfa-h">
      <h2 id="mfa-h">My authenticator app</h2>
      <p className="hint">
        A second step when you log in: a 6-digit code from an app on your phone, as well as your
        password. It is needed to use the diary away from home.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {note && <p role="status">{note}</p>}
      {fresh && <RecoveryCodes codes={fresh} onDone={() => setFresh(undefined)} />}
      {!fresh && !state.enabled && !setting && (
        <button
          type="button"
          className="btn btn--primary needs-edit"
          onClick={() => setSetting(true)}
        >
          Set up an authenticator app
        </button>
      )}
      {!fresh && !state.enabled && setting && (
        <MfaSetup
          onDone={() => {
            session.getState().setMfa(true);
            setSetting(false);
            void load();
          }}
        />
      )}
      {!fresh && state.enabled && (
        <>
          <p>
            Your authenticator app is <strong>on</strong>. You have {state.recoveryLeft} recovery{' '}
            {state.recoveryLeft === 1 ? 'code' : 'codes'} left.
          </p>
          {!managing && (
            <p>
              <button type="button" className="btn needs-edit" onClick={() => setManaging('codes')}>
                Get new recovery codes
              </button>{' '}
              <button
                type="button"
                className="btn btn--quiet needs-edit"
                onClick={() => setManaging('off')}
              >
                Turn it off
              </button>
            </p>
          )}
          {managing && (
            <form onSubmit={submit}>
              <p>
                {managing === 'off'
                  ? 'To turn it off, type your password and a code from the app.'
                  : 'New recovery codes replace the old ones. Type your password and a code from the app.'}
              </p>
              <div className="field">
                <label htmlFor="mfa-pw">Your password</label>
                <input
                  id="mfa-pw"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="mfa-now">A code from the app now</label>
                <input
                  id="mfa-now"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={7}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </div>
              <button
                type="submit"
                className="btn btn--primary needs-edit"
                disabled={!password || !code.trim()}
              >
                {managing === 'off' ? 'Turn it off' : 'Get new codes'}
              </button>{' '}
              <button type="button" className="btn" onClick={() => setManaging(undefined)}>
                Cancel
              </button>
            </form>
          )}
        </>
      )}
    </section>
  );
}

/**
 * Shown on its own, in place of the diary, when someone is signed in away from home without an authenticator app yet:
 * nothing else works until it is set up (G-30).
 */
export function MustSetUpMfa() {
  const who = useVanilla(session, (s) => s.account?.name);
  return (
    <div className="login">
      <div className="login__card">
        <h1>Set up your authenticator app</h1>
        <p>
          {who ? `${who}, to` : 'To'} use the diary away from home you need a second step when you
          log in: a 6-digit code from an app on your phone. It takes a minute, and you only do it
          once.
        </p>
        <MfaSetup onDone={() => session.getState().setMfa(true)} />
        <button type="button" className="btn btn--quiet" onClick={() => void logout()}>
          Log out
        </button>
      </div>
    </div>
  );
}
