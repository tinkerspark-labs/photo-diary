import { call } from './accountsApi.js';

export type ShareRole = 'view' | 'edit';
export interface ShareRow {
  accountId: string;
  name: string;
  role: ShareRole;
}
export interface Person {
  id: string;
  name: string;
}
export interface Unclaimed {
  diaries: { id: string; title: string; year: number }[];
  photos: number;
  lists: number;
}

export const people = () => call<{ people: Person[] }>('/api/people');
export const shares = (diaryId: string) =>
  call<{ shares: ShareRow[] }>(`/api/diaries/${diaryId}/shares`);
export const setShare = (diaryId: string, accountId: string, role: ShareRole) =>
  call<{ shares: ShareRow[] }>(`/api/diaries/${diaryId}/shares/${accountId}`, 'PUT', { role });
export const removeShare = (diaryId: string, accountId: string) =>
  call<{ shares: ShareRow[] }>(`/api/diaries/${diaryId}/shares/${accountId}`, 'DELETE');

export const unclaimed = () => call<Unclaimed>('/api/admin/unclaimed');
export const handOver = (accountId: string) =>
  call<{ diaries: number; photos: number; lists: number }>(
    '/api/admin/unclaimed/hand-over',
    'POST',
    {
      accountId,
    },
  );
