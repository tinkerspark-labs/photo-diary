import { randomUUID } from 'node:crypto';
import type { Database } from 'better-sqlite3';
import { MONTHS } from '@photo-diary/renderer';
import { binImage, type ImageRow } from './images.js';

/** What the photo takes on disk; photos from before the gallery use their upload size until the background job works it out. */
/** When a photo was taken, or (when it has no date taken) the day it was added in the household's own time, so both read the same way. */
const WHEN = "COALESCE(i.taken_at, strftime('%Y-%m-%dT%H:%M:%S', i.created_at, 'localtime'))";
const SIZE = 'COALESCE(i.disk_bytes, i.bytes)';

export function storageUsed(db: Database, accountId: string): number {
  return Number(
    db
      .prepare(`SELECT COALESCE(SUM(${SIZE}), 0) FROM images i WHERE i.owner_id = ?`)
      .pluck()
      .get(accountId),
  );
}

export interface GalleryPhoto extends ImageRow {
  /** Who it belongs to, for a photo shared with you. */
  ownerName: string | null;
  albums: string[];
}

export type Scope = 'mine' | 'shared';
export interface GalleryQuery {
  accountId: string;
  scope?: Scope;
  q?: string;
  sort?: 'uploaded' | 'taken';
  /** Only photos no page uses yet. */
  unused?: boolean;
  albumId?: string;
  binned?: boolean;
  offset?: number;
  limit?: number;
}

const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Photos shared to this account, directly or through an album. */
const SHARED_TO_ME = `(i.id IN (SELECT image_id FROM image_shares WHERE account_id = @me)
  OR i.id IN (SELECT ai.image_id FROM album_images ai JOIN album_shares s ON s.album_id = ai.album_id WHERE s.account_id = @me))`;

export function listGallery(
  db: Database,
  a: GalleryQuery,
): { items: GalleryPhoto[]; total: number; next: number | null } {
  const limit = Math.min(Math.max(a.limit ?? 60, 1), 200);
  const offset = Math.max(a.offset ?? 0, 0);
  const where: string[] = [];
  const args: Record<string, unknown> = { me: a.accountId };
  if (a.scope === 'shared') {
    where.push(`i.owner_id != @me AND i.deleted_at IS NULL AND ${SHARED_TO_ME}`);
  } else {
    where.push('i.owner_id = @me', a.binned ? 'i.deleted_at IS NOT NULL' : 'i.deleted_at IS NULL');
  }
  if (a.albumId) {
    where.push('i.id IN (SELECT image_id FROM album_images WHERE album_id = @album)');
    args.album = a.albumId;
  }
  const q = a.q?.trim();
  if (q) {
    // The name, or a date: "2026", "2026-11", "2026-11-03" (taken, or uploaded when it has no date taken).
    where.push(`(i.original_name LIKE @q ESCAPE '\\' OR ${WHEN} LIKE @qd ESCAPE '\\')`);
    args.q = like(q);
    args.qd = `${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  }
  if (a.unused) where.push('NOT EXISTS (SELECT 1 FROM image_refs r WHERE r.image_id = i.id)');
  const order = a.sort === 'taken' ? `${WHEN} DESC, i.id DESC` : 'i.created_at DESC, i.id DESC';
  const whereSql = where.join(' AND ');
  const total = Number(
    db.prepare(`SELECT COUNT(*) FROM images i WHERE ${whereSql}`).pluck().get(args),
  );
  const rows = db
    .prepare(
      `SELECT i.*, (SELECT COUNT(*) FROM image_refs r WHERE r.image_id = i.id) AS used_by,
              o.name AS owner_name
       FROM images i LEFT JOIN accounts o ON o.id = i.owner_id
       WHERE ${whereSql} ORDER BY ${order} LIMIT @limit OFFSET @offset`,
    )
    .all({ ...args, limit, offset }) as (Record<string, unknown> & { id: string })[];
  const albumsOf = db.prepare(
    'SELECT al.name FROM album_images ai JOIN albums al ON al.id = ai.album_id WHERE ai.image_id = ? AND al.owner_id = ? ORDER BY al.name COLLATE NOCASE',
  );
  const items = rows.map((r): GalleryPhoto => ({
    id: r.id,
    originalName: r.original_name as string,
    width: r.width as number,
    height: r.height as number,
    megapixels: r.megapixels as number,
    bytes: r.bytes as number,
    createdAt: r.created_at as string,
    deletedAt: (r.deleted_at as string | null) ?? null,
    usedBy: r.used_by as number,
    ownerId: (r.owner_id as string | null) ?? null,
    takenAt: (r.taken_at as string | null) ?? null,
    diskBytes: (r.disk_bytes as number | null) ?? null,
    ownerName: (r.owner_name as string | null) ?? null,
    albums:
      a.scope === 'shared'
        ? []
        : (albumsOf.all(r.id, a.accountId) as { name: string }[]).map((x) => x.name),
  }));
  return { items, total, next: offset + limit < total ? offset + limit : null };
}

/** Where a photo is used: the diaries (and what in them) that the asker may see, and how many others they may not. */
export function whereUsed(
  db: Database,
  accountId: string,
  imageId: string,
): { places: { diaryId: string; title: string; year: number; what: string }[]; hidden: number } {
  const rows = db
    .prepare(
      `SELECT r.doc_key AS key, d.diary_id AS diary_id, y.title, y.year, y.owner_id,
              (s.account_id IS NOT NULL) AS shared
       FROM image_refs r
       LEFT JOIN docs d ON d.key = r.doc_key
       LEFT JOIN diaries y ON y.id = d.diary_id
       LEFT JOIN diary_shares s ON s.diary_id = y.id AND s.account_id = ?
       WHERE r.image_id = ?`,
    )
    .all(accountId, imageId) as {
    key: string;
    diary_id: string | null;
    title: string;
    year: number;
    owner_id: string | null;
    shared: number;
  }[];
  const places: { diaryId: string; title: string; year: number; what: string }[] = [];
  let hidden = 0;
  for (const r of rows) {
    if (!r.diary_id) {
      places.push({ diaryId: '', title: '', year: 0, what: 'Birthday list' });
      continue;
    }
    if (r.owner_id !== accountId && !r.shared) {
      hidden++;
      continue;
    }
    const parts = r.key.split(':');
    const kind = parts[2];
    const what =
      kind === 'week'
        ? `Week ${parts[3]}`
        : kind === 'month'
          ? `${MONTHS[Number(parts[3]) - 1] ?? 'A month'} (wall calendar)`
          : kind === 'settings'
            ? 'Cover, back cover or settings'
            : kind === 'events'
              ? 'Events'
              : 'Diary';
    places.push({ diaryId: r.diary_id, title: r.title, year: r.year, what });
  }
  return { places, hidden };
}

/** Moves several photos to the bin; each is checked on its own (a photo still on a page stays, G-10). */
export function binMany(
  db: Database,
  accountId: string,
  ids: string[],
): { id: string; ok: boolean; reason?: string }[] {
  const owner = db.prepare('SELECT owner_id FROM images WHERE id = ?').pluck();
  return ids.map((id) => {
    if (owner.get(id) !== accountId) return { id, ok: false, reason: 'missing' };
    const r = binImage(db, id);
    return r.ok ? { id, ok: true } : { id, ok: false, reason: r.reason };
  });
}

/** Photos the account owns, among `ids`, with their stored original, for a download. */
export function ownedForDownload(
  db: Database,
  accountId: string,
  ids: string[],
): { id: string; originalName: string; bytes: number; diskBytes: number }[] {
  if (!ids.length) return [];
  const marks = ids.map(() => '?').join(',');
  return (
    db
      .prepare(
        `SELECT id, original_name, bytes, ${SIZE} AS disk FROM images i WHERE owner_id = ? AND id IN (${marks}) ORDER BY created_at, id`,
      )
      .all(accountId, ...ids) as {
      id: string;
      original_name: string;
      bytes: number;
      disk: number;
    }[]
  ).map((r) => ({ id: r.id, originalName: r.original_name, bytes: r.bytes, diskBytes: r.disk }));
}

// ---- Albums -----------------------------------------------------------------------------------------------

export interface AlbumRow {
  id: string;
  name: string;
  ownerId: string;
  ownerName: string;
  count: number;
  /** A photo to show on the album's tile. */
  coverId: string | null;
  mine: boolean;
}

export function listAlbums(db: Database, accountId: string): AlbumRow[] {
  const rows = db
    .prepare(
      `SELECT al.id, al.name, al.owner_id, o.name AS owner_name,
              (SELECT COUNT(*) FROM album_images ai JOIN images i ON i.id = ai.image_id
                 WHERE ai.album_id = al.id AND i.deleted_at IS NULL) AS n,
              (SELECT ai.image_id FROM album_images ai JOIN images i ON i.id = ai.image_id
                 WHERE ai.album_id = al.id AND i.deleted_at IS NULL ORDER BY ai.added_at DESC LIMIT 1) AS cover
       FROM albums al JOIN accounts o ON o.id = al.owner_id
       WHERE al.owner_id = ? OR al.id IN (SELECT album_id FROM album_shares WHERE account_id = ?)
       ORDER BY (al.owner_id = ?) DESC, al.name COLLATE NOCASE`,
    )
    .all(accountId, accountId, accountId) as {
    id: string;
    name: string;
    owner_id: string;
    owner_name: string;
    n: number;
    cover: string | null;
  }[];
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    ownerId: r.owner_id,
    ownerName: r.owner_name,
    count: r.n,
    coverId: r.cover,
    mine: r.owner_id === accountId,
  }));
}

export const canSeeAlbum = (db: Database, accountId: string, albumId: string): boolean =>
  !!db
    .prepare(
      `SELECT 1 FROM albums al WHERE al.id = ? AND (al.owner_id = ?
         OR EXISTS (SELECT 1 FROM album_shares s WHERE s.album_id = al.id AND s.account_id = ?))`,
    )
    .get(albumId, accountId, accountId);

export const ownsAlbum = (db: Database, accountId: string, albumId: string): boolean =>
  !!db.prepare('SELECT 1 FROM albums WHERE id = ? AND owner_id = ?').get(albumId, accountId);

export function createAlbum(
  db: Database,
  accountId: string,
  name: string,
  now = new Date(),
): string {
  const id = `a_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  db.prepare('INSERT INTO albums (id, owner_id, name, created_at) VALUES (?, ?, ?, ?)').run(
    id,
    accountId,
    name,
    now.toISOString(),
  );
  return id;
}

export const renameAlbum = (db: Database, albumId: string, name: string) =>
  db.prepare('UPDATE albums SET name = ? WHERE id = ?').run(name, albumId).changes > 0;

/** Deleting an album never touches its photos. */
export const deleteAlbum = (db: Database, albumId: string) =>
  db.prepare('DELETE FROM albums WHERE id = ?').run(albumId).changes > 0;

/** Adds the album owner's own photos; any other id is skipped. Returns how many went in. */
export function addToAlbum(
  db: Database,
  albumId: string,
  ownerId: string,
  ids: string[],
  now = new Date(),
): number {
  const ins = db.prepare(
    `INSERT OR IGNORE INTO album_images (album_id, image_id, added_at)
     SELECT ?, id, ? FROM images WHERE id = ? AND owner_id = ? AND deleted_at IS NULL`,
  );
  return db.transaction(() =>
    ids.reduce((n, id) => n + ins.run(albumId, now.toISOString(), id, ownerId).changes, 0),
  )();
}

export const removeFromAlbum = (db: Database, albumId: string, ids: string[]) =>
  db.transaction(() =>
    ids.reduce(
      (n, id) =>
        n +
        db.prepare('DELETE FROM album_images WHERE album_id = ? AND image_id = ?').run(albumId, id)
          .changes,
      0,
    ),
  )();

// ---- Sharing photos and albums --------------------------------------------------------------------------

export interface PhotoShare {
  accountId: string;
  name: string;
}

export function listPhotoShares(db: Database, kind: 'image' | 'album', id: string): PhotoShare[] {
  const table = kind === 'image' ? 'image_shares' : 'album_shares';
  const col = kind === 'image' ? 'image_id' : 'album_id';
  return (
    db
      .prepare(
        `SELECT a.id, a.name FROM ${table} s JOIN accounts a ON a.id = s.account_id
         WHERE s.${col} = ? AND a.disabled_at IS NULL ORDER BY a.name COLLATE NOCASE`,
      )
      .all(id) as { id: string; name: string }[]
  ).map((r) => ({ accountId: r.id, name: r.name }));
}

export function setPhotoShare(
  db: Database,
  kind: 'image' | 'album',
  id: string,
  accountId: string,
  now = new Date(),
): void {
  const table = kind === 'image' ? 'image_shares' : 'album_shares';
  const col = kind === 'image' ? 'image_id' : 'album_id';
  db.prepare(
    `INSERT OR IGNORE INTO ${table} (${col}, account_id, created_at) VALUES (?, ?, ?)`,
  ).run(id, accountId, now.toISOString());
}

export function removePhotoShare(
  db: Database,
  kind: 'image' | 'album',
  id: string,
  accountId: string,
): boolean {
  const table = kind === 'image' ? 'image_shares' : 'album_shares';
  const col = kind === 'image' ? 'image_id' : 'album_id';
  return (
    db.prepare(`DELETE FROM ${table} WHERE ${col} = ? AND account_id = ?`).run(id, accountId)
      .changes > 0
  );
}
