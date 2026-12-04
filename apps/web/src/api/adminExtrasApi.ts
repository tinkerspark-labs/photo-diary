import { call } from './accountsApi.js';

export interface UsageRow {
  id: string;
  name: string;
  isAdmin: boolean;
  disabled: boolean;
  diaries: number;
  photos: number;
  usedBytes: number;
  limitBytes: number | null;
  lastSeenAt: string | null;
}
export interface WhatTheyOwn {
  diaries: { id: string; title: string; year: number }[];
  photos: number;
  lists: number;
  albums: number;
}

export const GB = 1024 ** 3;

export const loadUsage = () => call<{ accounts: UsageRow[] }>('/api/admin/usage');
/** `gigabytes` of 0 or null clears the limit. */
export const setStorageLimit = (id: string, gigabytes: number | null) =>
  call<{ limitBytes: number | null }>(`/api/admin/accounts/${id}/storage-limit`, 'PUT', {
    limitBytes: gigabytes ? Math.round(gigabytes * GB) : null,
  });
export const whatTheyOwn = (id: string) => call<WhatTheyOwn>(`/api/admin/accounts/${id}/removal`);
export const removeAccount = (
  id: string,
  plan: { diaries: Record<string, string>; listsTo: string | null },
) => call<{ diaries: number; binned: number }>(`/api/admin/accounts/${id}/remove`, 'POST', plan);
