import { api } from './client.js';

export type EmailResult<T = object> = ({ ok: true } & T) | { ok: false; message: string };
const FAILED = "That didn't work. Try again.";

async function call<T extends object>(
  path: string,
  method: 'GET' | 'PUT' | 'POST' | 'DELETE',
  body?: unknown,
): Promise<EmailResult<T>> {
  try {
    const res = await api(path, { method, body });
    const answer = (await res.json().catch(() => ({}))) as { error?: string } & T;
    return res.ok ? { ok: true, ...answer } : { ok: false, message: answer.error ?? FAILED };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export interface MyEmail {
  /** False when the diary has no mail account set up: the screen then leaves email out. */
  enabled: boolean;
  email?: string;
  verified?: boolean;
  /** A new address waiting for its code; the confirmed one stays in use until then. */
  pending?: string;
}

export const myEmail = () => call<MyEmail>('/api/email', 'GET');
/** Changing the address needs the person's own password. */
export const setMyEmail = (email: string, password: string) =>
  call<{ message?: string }>('/api/email', 'PUT', { email, password });
export const verifyMyEmail = (code: string) => call('/api/email/verify', 'POST', { code });
export const removeMyEmail = (password: string) => call('/api/email/remove', 'POST', { password });

/** Asks for a password code by email. The answer is the same for every name and address. */
export const recoverStart = (who: string) =>
  call<{ message?: string }>('/api/recover/start', 'POST', { who });
export const recoverFinish = (who: string, code: string, password: string, second?: string) =>
  call<{ message?: string }>('/api/recover/finish', 'POST', { who, code, password, second });

/** Whether the sign-in screen can offer "email me a code". */
export async function emailRecoveryOn(): Promise<boolean> {
  try {
    const res = await api('/api/setup-state');
    return res.ok ? !!((await res.json()) as { emailRecovery?: boolean }).emailRecovery : false;
  } catch {
    return false;
  }
}
