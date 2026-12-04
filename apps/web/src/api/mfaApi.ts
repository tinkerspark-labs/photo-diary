import { api } from './client.js';

export type MfaResult<T = object> = ({ ok: true } & T) | { ok: false; message: string };
const FAILED = "That didn't work. Try again.";

async function call<T extends object>(
  path: string,
  method: 'GET' | 'POST',
  body?: unknown,
): Promise<MfaResult<T>> {
  try {
    const res = await api(path, { method, body });
    const answer = (await res.json().catch(() => ({}))) as { error?: string } & T;
    return res.ok ? { ok: true, ...answer } : { ok: false, message: answer.error ?? FAILED };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export const myMfa = () => call<{ enabled: boolean; recoveryLeft: number }>('/api/mfa', 'GET');
/** The key to type into an authenticator app, and the `otpauth://` link that puts it there in one tap on a phone. */
export const startMfa = () => call<{ key: string; otpauth: string }>('/api/mfa/start', 'POST');
export const enableMfa = (code: string) =>
  call<{ recoveryCodes: string[] }>('/api/mfa/enable', 'POST', { code });
export const disableMfa = (password: string, code: string) =>
  call('/api/mfa/disable', 'POST', { password, code });
export const newRecoveryCodes = (password: string, code: string) =>
  call<{ recoveryCodes: string[] }>('/api/mfa/recovery-codes', 'POST', { password, code });
export const adminResetMfa = (accountId: string) =>
  call(`/api/admin/accounts/${accountId}/mfa/reset`, 'POST');
