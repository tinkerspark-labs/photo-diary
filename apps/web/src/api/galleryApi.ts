import { call, type Result } from './accountsApi.js';

export interface GalleryPhoto {
  id: string;
  originalName: string;
  width: number;
  height: number;
  bytes: number;
  diskBytes: number | null;
  createdAt: string;
  takenAt: string | null;
  usedBy: number;
  /** Who it belongs to, for a photo shared with you. */
  ownerName: string | null;
  albums: string[];
}
export interface GalleryPage {
  items: GalleryPhoto[];
  total: number;
  next: number | null;
}
export interface GalleryQuery {
  scope?: 'mine' | 'shared';
  q?: string;
  sort?: 'uploaded' | 'taken';
  unused?: boolean;
  album?: string;
  bin?: boolean;
  offset?: number;
}
export interface AlbumRow {
  id: string;
  name: string;
  ownerName: string;
  count: number;
  coverId: string | null;
  mine: boolean;
}
export interface Place {
  diaryId: string;
  title: string;
  year: number;
  what: string;
}
export interface PersonRow {
  accountId: string;
  name: string;
}
export const MAX_AT_ONCE = 150;

export function galleryUrl(q: GalleryQuery): string {
  const p = new URLSearchParams();
  if (q.scope) p.set('scope', q.scope);
  if (q.q?.trim()) p.set('q', q.q.trim());
  if (q.sort) p.set('sort', q.sort);
  if (q.unused) p.set('unused', '1');
  if (q.album) p.set('album', q.album);
  if (q.bin) p.set('bin', '1');
  if (q.offset) p.set('offset', String(q.offset));
  const s = p.toString();
  return `/api/gallery${s ? `?${s}` : ''}`;
}

export const loadGallery = (q: GalleryQuery) => call<GalleryPage>(galleryUrl(q));
export const loadStorage = () =>
  call<{ usedBytes: number; limitBytes: number | null }>('/api/gallery/storage');
export const whereUsed = (id: string) =>
  call<{ places: Place[]; hidden: number }>(`/api/images/${id}/where`);
export const binPhotos = (ids: string[]) =>
  call<{ results: { id: string; ok: boolean; reason?: string }[] }>('/api/gallery/bin', 'POST', {
    ids,
  });
export const restorePhoto = (id: string) => call<object>(`/api/images/${id}/restore`, 'POST');
export const downloadUrl = (ids: string[]) => `/api/gallery/download?ids=${ids.join(',')}`;

export const loadAlbums = () => call<{ albums: AlbumRow[] }>('/api/albums');
export const makeAlbum = (name: string, ids: string[] = []) =>
  call<{ id: string; name: string; added: number }>('/api/albums', 'POST', { name, ids });
export const renameAlbum = (id: string, name: string) =>
  call<object>(`/api/albums/${id}`, 'PATCH', { name });
export const deleteAlbum = (id: string) => call<object>(`/api/albums/${id}`, 'DELETE');
export const addToAlbum = (id: string, ids: string[]) =>
  call<{ added: number }>(`/api/albums/${id}/images`, 'PUT', { ids });
export const removeFromAlbum = (id: string, ids: string[]) =>
  call<{ removed: number }>(`/api/albums/${id}/images`, 'DELETE', { ids });

export type ShareKind = 'images' | 'albums';
export const loadPhotoShares = (kind: ShareKind, id: string) =>
  call<{ shares: PersonRow[] }>(`/api/${kind}/${id}/shares`);
export const sharePhoto = (
  kind: ShareKind,
  id: string,
  accountId: string,
): Promise<Result<object>> => call<object>(`/api/${kind}/${id}/shares/${accountId}`, 'PUT');
export const unsharePhoto = (
  kind: ShareKind,
  id: string,
  accountId: string,
): Promise<Result<object>> => call<object>(`/api/${kind}/${id}/shares/${accountId}`, 'DELETE');

export function bytesWords(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

/** "3 Nov 2026" from a local date-time or an ISO time. */
export function dayWords(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
}
