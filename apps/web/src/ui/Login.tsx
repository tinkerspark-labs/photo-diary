import { useEffect, useState, type FormEvent } from 'react';
import { emailRecoveryOn, recoverFinish, recoverStart } from '../api/emailApi.js';
import { forgotPassword, login, needsSetup, setup } from '../api/session.js';
import { session } from '../api/sessionStore.js';
import { useVanilla } from './useStore.js';

type Mode = 'login' | 'setup' | 'forgot' | 'email' | 'code';

/** The sign-in screen's picture: a diary cover with its coil, and a ruled planner page peeking out behind it. */
export function LoginHero() {
  return (
    <div className="login__hero" aria-hidden="true">
      <div className="login__page" />
      <div className="login__book">
        <span className="login__book-title">Our year</span>
        <span className="login__book-year">2027</span>
      </div>
    </div>
  );
}

/** The sign-in screen. Also shown over the top when a session ends, so what she typed isn't lost. */
export function LoginForm({ expired }: { expired?: boolean }) {
  const lastName = useVanilla(session, (s) => s.account?.name) ?? '';
  const [mode, setMode] = useState<Mode>('login');
  const [first, setFirst] = useState(false);
  const [name, setName] = useState(expired ? lastName : '');
  const [password, setPassword] = useState('');
  const [oldPassword, setOldPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');
  const [busy, setBusy] = useState(false);
  const [canEmail, setCanEmail] = useState(false);
  const [code, setCode] = useState('');
  /** The code from the authenticator app: asked for after a right password when the account has one. */
  const [needApp, setNeedApp] = useState(false);
  const [appCode, setAppCode] = useState('');
  /** On the email recovery step, for an account that has an authenticator (G-29). */
  const [second, setSecond] = useState('');

  // A diary with no accounts yet starts with the old shared password, once.
  useEffect(() => {
    void emailRecoveryOn().then(setCanEmail);
  }, []);
  useEffect(() => {
    if (expired) return;
    void needsSetup().then((n) => {
      if (n) {
        setFirst(true);
        setMode('setup');
      }
    });
  }, [expired]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (mode === 'setup' && password !== again) {
      setError('The two passwords are different. Type the new password again.');
      return;
    }
    setBusy(true);
    if (mode === 'email') {
      // The answer is the same for every name and address, so the next step is always the same.
      const r = await recoverStart(name);
      setBusy(false);
      if (r.ok) {
        setSent('');
        setMode('code');
      } else setError(r.message);
      return;
    }
    if (mode === 'code') {
      if (password !== again) {
        setBusy(false);
        setError('The two passwords are different. Type the new password again.');
        return;
      }
      const r = await recoverFinish(name, code.trim(), password, second.trim() || undefined);
      setBusy(false);
      if (r.ok) {
        setSent(r.message ?? 'Your password has been changed. Log in with it.');
        setPassword('');
        setAgain('');
        setCode('');
        setSecond('');
      } else setError(r.message);
      return;
    }
    if (mode === 'forgot') {
      const r = await forgotPassword(name);
      setBusy(false);
      if (r.ok) setSent(r.message);
      else setError(r.message);
      return;
    }
    const r =
      mode === 'setup'
        ? await setup(oldPassword, name, password)
        : await login(name, password, needApp ? appCode.trim() : undefined);
    setBusy(false);
    if (!r.ok) {
      setError(r.message);
      if (r.mfaRequired) setNeedApp(true);
    } else {
      setAppCode('');
      setNeedApp(false);
      setPassword('');
      setAgain('');
      setOldPassword('');
    }
  }

  const title =
    mode === 'setup'
      ? 'Set up Photo Diary'
      : mode === 'forgot' || mode === 'email' || mode === 'code'
        ? 'Forgot your password?'
        : expired
          ? 'Log in again'
          : 'Photo Diary';

  if (sent)
    return (
      <div className="login__card">
        <h1>{title}</h1>
        <p role="status">{sent}</p>
        <button
          className="btn btn--block"
          type="button"
          onClick={() => {
            setSent('');
            setMode('login');
          }}
        >
          Back to log in
        </button>
      </div>
    );

  return (
    <form className="login__card" onSubmit={submit}>
      <h1>{title}</h1>
      {mode === 'setup' && (
        <p>
          The diary now has a name and password for each person. Use the diary’s old password this
          once, then choose your own name and password. You will be the admin.
        </p>
      )}
      {mode === 'forgot' && <p>Type your name. The admin is asked to give you a new password.</p>}
      {mode === 'email' && (
        <p>
          Type your name or your email address. If it matches an account with a confirmed email
          address, we send a 6-digit code to it.
        </p>
      )}
      {mode === 'code' && (
        <p>
          If that matched an account with a confirmed email address, a code has been sent. It works
          for 10 minutes. Type it here and choose a new password.
        </p>
      )}
      {mode === 'login' && (
        <p>
          {expired
            ? 'You were logged out. Your changes are kept and will be saved as soon as you log in.'
            : 'Log in with your name and password.'}
        </p>
      )}

      {mode === 'setup' && (
        <div className="field">
          <label htmlFor="old-pw">The diary’s old password</label>
          <input
            id="old-pw"
            type="password"
            autoComplete="off"
            value={oldPassword}
            onChange={(e) => setOldPassword(e.target.value)}
            autoFocus
          />
        </div>
      )}
      <div className="field">
        <label htmlFor="who">
          {mode === 'setup'
            ? 'Your name'
            : mode === 'email' || mode === 'code'
              ? 'Name or email'
              : 'Name'}
        </label>
        <input
          id="who"
          type="text"
          autoComplete="username"
          maxLength={mode === 'email' || mode === 'code' ? 120 : 40}
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus={mode !== 'setup' && !(expired && lastName)}
        />
      </div>
      {mode === 'code' && (
        <div className="field">
          <label htmlFor="email-code">The 6-digit code</label>
          <input
            id="email-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoFocus
          />
        </div>
      )}
      {mode !== 'forgot' && mode !== 'email' && (
        <div className="field">
          <label htmlFor="pw">
            {mode === 'setup' || mode === 'code' ? 'Choose a password' : 'Password'}
          </label>
          <input
            id="pw"
            type="password"
            autoComplete={mode === 'setup' || mode === 'code' ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-describedby={error ? 'login-error' : mode === 'setup' ? 'pw-hint' : undefined}
            aria-invalid={error ? true : undefined}
            autoFocus={expired && !!lastName}
          />
          {(mode === 'setup' || mode === 'code') && (
            <span id="pw-hint" className="hint">
              At least 10 characters.
            </span>
          )}
        </div>
      )}
      {mode === 'login' && needApp && (
        <div className="field">
          <label htmlFor="app-code">The code from your authenticator app</label>
          <input
            id="app-code"
            type="text"
            inputMode="text"
            autoComplete="one-time-code"
            maxLength={20}
            value={appCode}
            onChange={(e) => setAppCode(e.target.value)}
            aria-describedby="app-code-hint"
            autoFocus
          />
          <span id="app-code-hint" className="hint">
            The 6 digits the app shows now. If you’ve lost your phone, type one of your recovery
            codes instead.
          </span>
        </div>
      )}
      {mode === 'code' && (
        <div className="field">
          <label htmlFor="second-code">Code from your authenticator app (if you use one)</label>
          <input
            id="second-code"
            type="text"
            autoComplete="off"
            maxLength={20}
            value={second}
            onChange={(e) => setSecond(e.target.value)}
          />
          <span className="hint">
            If you have set up an authenticator app, an emailed code is not enough on its own.
          </span>
        </div>
      )}
      {(mode === 'setup' || mode === 'code') && (
        <div className="field">
          <label htmlFor="pw2">Type it again</label>
          <input
            id="pw2"
            type="password"
            autoComplete="new-password"
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
        </div>
      )}
      {error && (
        <p id="login-error" className="error" role="alert">
          {error}
        </p>
      )}
      <button
        className="btn btn--primary btn--block"
        type="submit"
        disabled={
          busy ||
          name.trim() === '' ||
          (mode !== 'forgot' && mode !== 'email' && password === '') ||
          (mode === 'setup' && (oldPassword === '' || again === '')) ||
          (mode === 'code' && (code.trim().length !== 6 || again === '')) ||
          (mode === 'login' && needApp && appCode.trim() === '')
        }
      >
        {busy
          ? 'Checking…'
          : mode === 'setup'
            ? 'Set up the diary'
            : mode === 'forgot'
              ? 'Ask the admin'
              : mode === 'email'
                ? 'Email me a code'
                : mode === 'code'
                  ? 'Choose the new password'
                  : 'Log in'}
      </button>
      {mode === 'login' && !first && (
        <p style={{ marginTop: '0.75rem' }}>
          <button
            type="button"
            className="btn btn--quiet"
            onClick={() => {
              setError('');
              setMode('forgot');
            }}
          >
            Forgot your password?
          </button>
        </p>
      )}
      {mode === 'forgot' && canEmail && (
        <p style={{ marginTop: '0.75rem' }}>
          <button
            type="button"
            className="btn btn--quiet"
            onClick={() => {
              setError('');
              setMode('email');
            }}
          >
            Email me a code instead
          </button>
        </p>
      )}
      {(mode === 'forgot' || mode === 'email' || mode === 'code') && (
        <p style={{ marginTop: '0.75rem' }}>
          <button
            type="button"
            className="btn btn--quiet"
            onClick={() => {
              setError('');
              setMode('login');
            }}
          >
            Back to log in
          </button>
        </p>
      )}
    </form>
  );
}
