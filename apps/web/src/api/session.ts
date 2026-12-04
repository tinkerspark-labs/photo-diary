import { api } from './client.js';
import { session, type Identity } from './sessionStore.js';
import { docs } from './docs.js';
import { getDeviceHint, setDeviceHint } from './deviceHint.js';

/** Asks the server whether the cookie is still good, and who it belongs to. */
export async function checkSession(): Promise<void> {
  try {
    const res = await api('/api/session');
    if (res.ok) {
      const who = (await res.json()) as Identity;
      setDeviceHint(who.device.id);
      session.getState().markIn(who);
    } else session.getState().markOut();
  } catch {
    // Unreachable: the banner says so; leave the phase alone.
  }
}

export type LoginResult = { ok: true } | { ok: false; message: string; mfaRequired?: boolean };

const FAILED = "That didn't work. Try again.";

/**
 * Everything that was typed under another account is dropped when a different person signs in over the top of an
 * ended session: it must never be saved into someone else's diary.
 */
function arrived(who: Identity): void {
  setDeviceHint(who.device.id);
  const before = session.getState();
  const someoneElse =
    before.phase === 'expired' && before.account && before.account.id !== who.account.id;
  session.getState().markIn(who);
  if (someoneElse) {
    docs.reset();
    window.location.hash = '#/';
    window.location.reload();
  }
}

async function send(path: string, body: unknown): Promise<LoginResult> {
  try {
    const res = await api(path, { method: 'POST', body });
    if (res.ok) {
      arrived((await res.json()) as Identity);
      return { ok: true };
    }
    const answer = (await res.json().catch(() => ({}))) as {
      error?: string;
      mfaRequired?: boolean;
    };
    return { ok: false, message: answer.error ?? FAILED, mfaRequired: answer.mfaRequired };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export const login = (name: string, password: string, code?: string) =>
  send('/api/login', { name, password, code, deviceId: getDeviceHint() });

/** The first start: the diary's old password, plus the first admin's own name and password. */
export const setup = (bootstrapPassword: string, name: string, password: string) =>
  send('/api/setup', { bootstrapPassword, name, password });

export async function needsSetup(): Promise<boolean> {
  try {
    const res = await api('/api/setup-state');
    return res.ok ? ((await res.json()) as { needsSetup: boolean }).needsSetup : false;
  } catch {
    return false;
  }
}

/** Asks the admin for a new password. The answer is the same whether or not the name exists. */
export async function forgotPassword(name: string): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await api('/api/forgot', { method: 'POST', body: { name } });
    const answer = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    return res.ok
      ? { ok: true, message: answer.message ?? 'The admin has been asked.' }
      : { ok: false, message: answer.error ?? FAILED };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export async function logout(): Promise<void> {
  try {
    await api('/api/logout', { method: 'POST' });
  } finally {
    docs.reset();
    session.getState().markOut();
  }
}
