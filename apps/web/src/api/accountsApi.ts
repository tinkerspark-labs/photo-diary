import { api } from './client.js';

/** What the account and admin screens say to the server. Every answer is `{ok: true, ...}` or a plain message. */
export type Result<T> = ({ ok: true } & T) | { ok: false; message: string };

export async function call<T>(
  path: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'GET',
  body?: unknown,
): Promise<Result<T>> {
  try {
    const res = await api(path, { method, body });
    const answer = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) return { ok: false, message: answer.error ?? "That didn't work. Try again." };
    return { ok: true, ...(answer as T) };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export interface DeviceRow {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}
export interface AccountRow {
  id: string;
  name: string;
  isAdmin: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  disabledAt: string | null;
  lastSeenAt: string | null;
  /** Can recover by email, and has an authenticator app (the address itself stays private). */
  emailConfirmed?: boolean;
  mfaEnabled?: boolean;
}
export interface RequestRow {
  id: number;
  accountId: string;
  accountName: string;
  requestedAt: string;
}
export interface SigninRow {
  at: string;
  nameTried: string;
  result: string;
  deviceName: string | null;
}

export const myDevices = () => call<{ devices: DeviceRow[] }>('/api/devices');
export const renameMyDevice = (id: string, name: string) =>
  call<{ device: DeviceRow }>(`/api/devices/${id}`, 'PATCH', { name });
export const signOutMyDevice = (id: string) => call<object>(`/api/devices/${id}`, 'DELETE');
export const changePassword = (current: string, next: string) =>
  call<object>('/api/password', 'POST', { current, next });

export const adminAccounts = () => call<{ accounts: AccountRow[] }>('/api/admin/accounts');
export const adminAddAccount = (name: string, isAdmin: boolean) =>
  call<{ account: AccountRow; temporaryPassword: string }>('/api/admin/accounts', 'POST', {
    name,
    isAdmin,
  });
export const adminPatchAccount = (
  id: string,
  patch: { name?: string; isAdmin?: boolean; disabled?: boolean },
) => call<object>(`/api/admin/accounts/${id}`, 'PATCH', patch);
export const adminTemporaryPassword = (id: string) =>
  call<{ temporaryPassword: string }>(`/api/admin/accounts/${id}/password`, 'POST');
export const adminDevices = (id: string) =>
  call<{ devices: DeviceRow[] }>(`/api/admin/accounts/${id}/devices`);
export const adminSignOutDevice = (id: string) =>
  call<object>(`/api/admin/devices/${id}`, 'DELETE');
export const adminRequests = () => call<{ requests: RequestRow[] }>('/api/admin/password-requests');
export const adminApprove = (id: number) =>
  call<{ accountName: string; temporaryPassword: string }>(
    `/api/admin/password-requests/${id}/approve`,
    'POST',
  );
export const adminDismiss = (id: number) =>
  call<object>(`/api/admin/password-requests/${id}/dismiss`, 'POST');
export const adminSignins = () => call<{ signins: SigninRow[] }>('/api/admin/signins');

/** "3 Dec, 9:05 am", in the browser's own time zone. */
export function when(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}, ${d
    .toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })
    .replace(/\s?(AM|PM)/i, (_, m: string) => ` ${m.toLowerCase()}`)}`;
}
