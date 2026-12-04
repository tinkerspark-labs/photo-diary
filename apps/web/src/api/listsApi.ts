import { call } from './accountsApi.js';
import type { ShareRole } from './sharingApi.js';

export type ListKind = 'birthdays' | 'schools';
export interface ListRow {
  id: string;
  kind: ListKind;
  name: string;
  ownerId: string | null;
  ownerName: string | null;
  role: 'owner' | 'edit' | 'view';
}
export interface ListShareRow {
  accountId: string;
  name: string;
  role: ShareRole;
}

export const KIND_WORDS: Record<ListKind, string> = {
  birthdays: 'Birthday lists',
  schools: 'School calendar lists',
};

export const loadLists = () => call<{ lists: ListRow[] }>('/api/lists');
export const makeList = (kind: ListKind, name: string) =>
  call<{ id: string; kind: ListKind; name: string }>('/api/lists', 'POST', { kind, name });
export const renameList = (id: string, name: string) =>
  call<object>(`/api/lists/${id}`, 'PATCH', { name });
export const deleteList = (id: string) => call<object>(`/api/lists/${id}`, 'DELETE');
export const loadListShares = (id: string) =>
  call<{ shares: ListShareRow[] }>(`/api/lists/${id}/shares`);
export const shareList = (id: string, accountId: string, role: ShareRole) =>
  call<{ shares: ListShareRow[] }>(`/api/lists/${id}/shares/${accountId}`, 'PUT', { role });
export const unshareList = (id: string, accountId: string) =>
  call<{ shares: ListShareRow[] }>(`/api/lists/${id}/shares/${accountId}`, 'DELETE');
