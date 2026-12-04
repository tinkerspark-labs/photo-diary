import type { Database } from 'better-sqlite3';
import { canReadList, effectiveLists } from './lists.js';

/**
 * Who may do what (accounts phase 2). One place answers it, and every route asks it (G-14).
 *   owner  can do everything, including sharing and binning
 *   edit   can change the diary and look at, export and see the history of it
 *   view   can look at it and export it
 * The admin runs the household and owns nothing: the admin has no role on other people's diaries, and sees
 * only the unclaimed ones, to hand them over.
 */
export type Role = 'owner' | 'edit' | 'view';
export type Need = 'view' | 'edit' | 'owner';
const RANK: Record<Role, number> = { view: 1, edit: 2, owner: 3 };

export const allows = (role: Role | undefined, need: Need): boolean =>
  !!role && RANK[role] >= RANK[need];

export function diaryRole(db: Database, accountId: string, diaryId: string): Role | undefined {
  const d = db.prepare('SELECT owner_id FROM diaries WHERE id = ?').get(diaryId) as
    { owner_id: string | null } | undefined;
  if (!d) return undefined;
  if (d.owner_id === accountId) return 'owner';
  const s = db
    .prepare('SELECT role FROM diary_shares WHERE diary_id = ? AND account_id = ?')
    .get(diaryId, accountId) as { role: 'view' | 'edit' } | undefined;
  return s?.role;
}

/** Can this account see the photo? Its owner, someone it is shared with (the photo or an album), or anyone who can see a diary that uses it; a photo on a birthday list is readable by anyone who can read the list. */
export function canReadImage(db: Database, accountId: string, imageId: string): boolean {
  const img = db.prepare('SELECT owner_id FROM images WHERE id = ?').get(imageId) as
    { owner_id: string | null } | undefined;
  if (!img) return false;
  if (img.owner_id === accountId) return true;
  // Shared with this account: the photo itself, or an album that holds it.
  if (
    db
      .prepare(
        `SELECT 1 FROM image_shares WHERE image_id = ? AND account_id = ?
         UNION ALL
         SELECT 1 FROM album_images ai JOIN album_shares s ON s.album_id = ai.album_id
           WHERE ai.image_id = ? AND s.account_id = ?
         LIMIT 1`,
      )
      .get(imageId, accountId, imageId, accountId)
  )
    return true;
  const row = db
    .prepare(
      `SELECT 1 FROM image_refs r
       LEFT JOIN docs d ON d.key = r.doc_key
       LEFT JOIN diaries y ON y.id = d.diary_id
       LEFT JOIN diary_shares s ON s.diary_id = y.id AND s.account_id = ?
       WHERE r.image_id = ?
         AND d.diary_id IS NOT NULL AND (y.owner_id = ? OR s.account_id IS NOT NULL)
       LIMIT 1`,
    )
    .get(accountId, imageId, accountId);
  if (row) return true;
  // A photo on a birthday list is readable by anyone who can read that list.
  const listKeys = db
    .prepare("SELECT doc_key FROM image_refs WHERE image_id = ? AND doc_key LIKE 'list:%'")
    .all(imageId) as { doc_key: string }[];
  return listKeys.some((r) => canReadList(db, accountId, r.doc_key.slice('list:'.length)));
}

export interface Share {
  accountId: string;
  name: string;
  role: 'view' | 'edit';
}

export function listShares(db: Database, diaryId: string): Share[] {
  return (
    db
      .prepare(
        `SELECT a.id, a.name, s.role FROM diary_shares s JOIN accounts a ON a.id = s.account_id
         WHERE s.diary_id = ? AND a.disabled_at IS NULL ORDER BY a.name COLLATE NOCASE`,
      )
      .all(diaryId) as { id: string; name: string; role: 'view' | 'edit' }[]
  ).map((r) => ({ accountId: r.id, name: r.name, role: r.role }));
}

export function setShare(
  db: Database,
  diaryId: string,
  accountId: string,
  role: 'view' | 'edit',
  now = new Date(),
): void {
  db.prepare(
    `INSERT INTO diary_shares (diary_id, account_id, role, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (diary_id, account_id) DO UPDATE SET role = excluded.role`,
  ).run(diaryId, accountId, role, now.toISOString());
}

export function removeShare(db: Database, diaryId: string, accountId: string): boolean {
  return (
    db
      .prepare('DELETE FROM diary_shares WHERE diary_id = ? AND account_id = ?')
      .run(diaryId, accountId).changes > 0
  );
}

/** Everything with no owner yet: what the migration left behind. */
export function unclaimed(db: Database): {
  diaries: { id: string; title: string; year: number }[];
  photos: number;
  lists: number;
} {
  return {
    diaries: db
      .prepare(
        "SELECT id, title, year FROM diaries WHERE owner_id IS NULL AND status != 'deleted' ORDER BY year DESC",
      )
      .all() as { id: string; title: string; year: number }[],
    photos: (
      db.prepare('SELECT COUNT(*) AS n FROM images WHERE owner_id IS NULL').get() as { n: number }
    ).n,
    lists: (
      db.prepare('SELECT COUNT(*) AS n FROM lists WHERE owner_id IS NULL').get() as { n: number }
    ).n,
  };
}

/** Gives the unclaimed diaries (all, or the ones named) and every unclaimed photo to one account. */
export function handOver(
  db: Database,
  toAccountId: string,
  diaryIds?: string[],
): { diaries: number; photos: number; lists: number } {
  return db.transaction(() => {
    const ids =
      diaryIds ??
      (db.prepare('SELECT id FROM diaries WHERE owner_id IS NULL').all() as { id: string }[]).map(
        (r) => r.id,
      );
    // Worked out before the diaries change hands: which lists they show depends on who owns them.
    // Lists no one owns go with everything; naming diaries gives the lists those diaries show.
    const wanted = new Set<string>(
      diaryIds
        ? ids.flatMap((id) => {
            const e = effectiveLists(db, id);
            return [...e.birthdays, ...e.schools];
          })
        : (db.prepare('SELECT id FROM lists WHERE owner_id IS NULL').all() as { id: string }[]).map(
            (r) => r.id,
          ),
    );
    const upd = db.prepare('UPDATE diaries SET owner_id = ? WHERE id = ? AND owner_id IS NULL');
    let diaries = 0;
    for (const id of ids) diaries += upd.run(toAccountId, id).changes;
    // Naming some diaries gives only the photos those diaries use; giving everything gives every unclaimed photo.
    const usedBy = db.prepare(
      `UPDATE images SET owner_id = ? WHERE owner_id IS NULL AND id IN (
         SELECT r.image_id FROM image_refs r JOIN docs d ON d.key = r.doc_key WHERE d.diary_id = ?)`,
    );
    const photos = diaryIds
      ? ids.reduce((n, id) => n + usedBy.run(toAccountId, id).changes, 0)
      : db.prepare('UPDATE images SET owner_id = ? WHERE owner_id IS NULL').run(toAccountId)
          .changes;
    let lists = 0;
    for (const id of wanted)
      lists += db
        .prepare('UPDATE lists SET owner_id = ? WHERE id = ? AND owner_id IS NULL')
        .run(toAccountId, id).changes;
    return { diaries, photos, lists };
  })();
}
