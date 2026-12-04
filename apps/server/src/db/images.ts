import fs from 'node:fs';
import path from 'node:path';
import type { Database } from 'better-sqlite3';
import { BIN_DAYS } from './diaries.js';

export interface ImageRow {
  id: string;
  originalName: string;
  width: number;
  height: number;
  megapixels: number;
  bytes: number;
  createdAt: string;
  deletedAt: string | null;
  /** How many documents use this photo (G-10). */
  usedBy: number;
  ownerId: string | null;
  /** When it was taken (camera clock, local), if known. */
  takenAt: string | null;
  /** What it takes on disk, if worked out yet. */
  diskBytes: number | null;
}

interface Raw {
  id: string;
  original_name: string;
  width: number;
  height: number;
  megapixels: number;
  bytes: number;
  created_at: string;
  deleted_at: string | null;
  used_by: number;
  owner_id: string | null;
  taken_at: string | null;
  disk_bytes: number | null;
}
const toImage = (r: Raw): ImageRow => ({
  id: r.id,
  originalName: r.original_name,
  width: r.width,
  height: r.height,
  megapixels: r.megapixels,
  bytes: r.bytes,
  createdAt: r.created_at,
  deletedAt: r.deleted_at,
  usedBy: r.used_by,
  ownerId: r.owner_id,
  takenAt: r.taken_at,
  diskBytes: r.disk_bytes,
});

const SELECT = `SELECT i.*, (SELECT COUNT(*) FROM image_refs r WHERE r.image_id = i.id) AS used_by FROM images i`;

export function insertImage(
  db: Database,
  i: {
    id: string;
    originalName: string;
    width: number;
    height: number;
    bytes: number;
    orientationTag?: number | null;
    ownerId?: string | null;
    takenAt?: string | null;
    diskBytes?: number | null;
  },
  now = new Date(),
): void {
  db.prepare(
    'INSERT INTO images (id, original_name, width, height, megapixels, bytes, orientation_tag, created_at, owner_id, taken_at, disk_bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    i.id,
    i.originalName,
    i.width,
    i.height,
    (i.width * i.height) / 1e6,
    i.bytes,
    i.orientationTag ?? null,
    now.toISOString(),
    i.ownerId ?? null,
    i.takenAt ?? null,
    i.diskBytes ?? null,
  );
}

export function getImageRow(db: Database, id: string): ImageRow | undefined {
  const r = db.prepare(`${SELECT} WHERE i.id = ?`).get(id) as Raw | undefined;
  return r ? toImage(r) : undefined;
}

/** The library, newest first, a page at a time. `cursor` is the `createdAt|id` of the last item seen. */
export function listImages(
  db: Database,
  a: { accountId: string; cursor?: string; limit?: number; binned?: boolean },
): { items: ImageRow[]; next: string | null } {
  const limit = Math.min(Math.max(a.limit ?? 60, 1), 200);
  const [cAt, cId] = a.cursor ? a.cursor.split('|') : [undefined, undefined];
  // A person's library is the photos they own.
  const where = [a.binned ? 'i.deleted_at IS NOT NULL' : 'i.deleted_at IS NULL', 'i.owner_id = ?'];
  const args: unknown[] = [a.accountId];
  if (cAt && cId) {
    where.push('(i.created_at < ? OR (i.created_at = ? AND i.id < ?))');
    args.push(cAt, cAt, cId);
  }
  const rows = db
    .prepare(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY i.created_at DESC, i.id DESC LIMIT ?`)
    .all(...args, limit + 1) as Raw[];
  const items = rows.slice(0, limit).map(toImage);
  const last = items[items.length - 1];
  return { items, next: rows.length > limit && last ? `${last.createdAt}|${last.id}` : null };
}

/** A photo that a page uses can't go in the bin (G-10). Returns how many documents use it when refused. */
export function binImage(
  db: Database,
  id: string,
  now = new Date(),
):
  | { ok: true }
  | { ok: false; reason: 'missing' }
  | { ok: false; reason: 'in-use'; usedBy: number; onlyInBin: boolean } {
  const row = getImageRow(db, id);
  if (!row || row.deletedAt) return { ok: false, reason: 'missing' };
  if (row.usedBy > 0) {
    // Pages in a diary that is in the bin still count (it can be brought back), but she can't take the photo off them.
    const live = db
      .prepare(
        `SELECT COUNT(*) AS n FROM image_refs r
         LEFT JOIN docs d ON d.key = r.doc_key
         LEFT JOIN diaries y ON y.id = d.diary_id
         WHERE r.image_id = ? AND (y.id IS NULL OR y.status != 'deleted')`,
      )
      .get(id) as { n: number };
    return { ok: false, reason: 'in-use', usedBy: row.usedBy, onlyInBin: live.n === 0 };
  }
  db.prepare('UPDATE images SET deleted_at = ? WHERE id = ?').run(now.toISOString(), id);
  return { ok: true };
}

export function restoreImage(db: Database, id: string): boolean {
  return (
    db
      .prepare('UPDATE images SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL')
      .run(id).changes > 0
  );
}

/** Removes photos that have been in the bin for more than 30 days AND that nothing uses (G-10). */
export function purgeBinnedImages(db: Database, dataDir: string, now = new Date()): string[] {
  const cutoff = new Date(now.getTime() - BIN_DAYS * 86400_000).toISOString();
  const old = db
    .prepare(`${SELECT} WHERE i.deleted_at IS NOT NULL AND i.deleted_at < ?`)
    .all(cutoff) as Raw[];
  const gone: string[] = [];
  for (const r of old) {
    if (r.used_by > 0) continue;
    db.prepare('DELETE FROM images WHERE id = ?').run(r.id);
    fs.rmSync(path.join(dataDir, 'images', r.id), { recursive: true, force: true });
    gone.push(r.id);
  }
  return gone;
}
