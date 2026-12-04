import type { Database } from 'better-sqlite3';
import { deleteList } from './lists.js';

export interface WhatTheyOwn {
  diaries: { id: string; title: string; year: number }[];
  photos: number;
  lists: number;
  albums: number;
}

/** Everything an account owns, so the admin can decide where it goes before the account is removed. */
export function whatTheyOwn(db: Database, accountId: string): WhatTheyOwn {
  const count = (sql: string) => Number(db.prepare(sql).pluck().get(accountId));
  return {
    diaries: db
      .prepare(
        "SELECT id, title, year FROM diaries WHERE owner_id = ? AND status != 'deleted' ORDER BY year DESC",
      )
      .all(accountId) as WhatTheyOwn['diaries'],
    photos: count('SELECT COUNT(*) FROM images WHERE owner_id = ? AND deleted_at IS NULL'),
    lists: count('SELECT COUNT(*) FROM lists WHERE owner_id = ?'),
    albums: count('SELECT COUNT(*) FROM albums WHERE owner_id = ?'),
  };
}

export interface RemovalPlan {
  /** For each diary they own: the person it goes to (with the photos it uses), or 'bin' for the 30-day bin. */
  diaries: Record<string, string>;
  /** Who their birthday and school calendar lists go to, or null to delete them. */
  listsTo: string | null;
}

export type RemovalProblem = { ok: false; message: string };

/**
 * Removes an account in one go (accounts phase 5), keeping everything that is still used:
 *  - each diary goes to the person chosen, with the photos it uses, or into the 30-day bin of the admin who removes
 *    the account (who can bring it back, and who is the only one who sees it);
 *  - a photo still on a page of someone else's diary goes to that diary's owner;
 *  - the rest of their photos go to the bin (they can't be seen by anyone, and are removed after 30 days if nothing uses them);
 *  - their lists go to the person chosen, or are deleted; their albums are deleted (the photos are not);
 *  - what they were shared and what they shared goes; then their devices and the account itself.
 */
export function removeAccount(
  db: Database,
  accountId: string,
  plan: RemovalPlan,
  /** The admin doing it: a diary sent to the bin is kept on their account until its 30 days are up. */
  binOwnerId: string,
  now = new Date(),
): { ok: true; diaries: number; binned: number } | RemovalProblem {
  const at = now.toISOString();
  const owned = whatTheyOwn(db, accountId);
  const usable = (id: string) =>
    !!db
      .prepare('SELECT 1 FROM accounts WHERE id = ? AND disabled_at IS NULL AND is_admin = 0')
      .get(id) && id !== accountId;
  for (const d of owned.diaries) {
    const to = plan.diaries[d.id];
    if (!to)
      return { ok: false, message: `Choose what happens to “${d.title || `${d.year} diary`}”.` };
    if (to !== 'bin' && !usable(to))
      return { ok: false, message: 'Choose another person who can sign in to give it to.' };
  }
  if (plan.listsTo !== null && !usable(plan.listsTo))
    return { ok: false, message: 'Choose another person who can sign in to give the lists to.' };

  return db.transaction(() => {
    let given = 0;
    let binned = 0;
    const binnedIds: string[] = [];
    const photosOf = db.prepare(
      `UPDATE images SET owner_id = ? WHERE owner_id = ? AND id IN (
         SELECT r.image_id FROM image_refs r JOIN docs d ON d.key = r.doc_key WHERE d.diary_id = ?)`,
    );
    for (const d of owned.diaries) {
      const to = plan.diaries[d.id]!;
      if (to === 'bin') {
        db.prepare(
          "UPDATE diaries SET status = 'deleted', deleted_at = ?, owner_id = ? WHERE id = ?",
        ).run(at, binOwnerId, d.id);
        binnedIds.push(d.id);
        binned++;
      } else {
        db.prepare('UPDATE diaries SET owner_id = ? WHERE id = ?').run(to, d.id);
        photosOf.run(to, accountId, d.id);
        given++;
      }
    }
    // Diaries they had already deleted stay in the bin, on the admin's account, and go when their 30 days are up.
    db.prepare("UPDATE diaries SET owner_id = ? WHERE owner_id = ? AND status = 'deleted'").run(
      binOwnerId,
      accountId,
    );
    // A photo still on a page of someone else's diary goes to that diary's owner.
    const stillUsed = db
      .prepare(
        `SELECT DISTINCT i.id AS image_id,
                (SELECT y.owner_id FROM image_refs r JOIN docs d ON d.key = r.doc_key
                   JOIN diaries y ON y.id = d.diary_id
                  WHERE r.image_id = i.id AND y.status != 'deleted' AND y.owner_id IS NOT NULL AND y.owner_id != ? ORDER BY y.created_at LIMIT 1) AS keeper
         FROM images i WHERE i.owner_id = ?`,
      )
      .all(accountId, accountId) as { image_id: string; keeper: string | null }[];
    for (const r of stillUsed)
      if (r.keeper)
        db.prepare('UPDATE images SET owner_id = ? WHERE id = ?').run(r.keeper, r.image_id);
    // A binned diary keeps the photos only it uses, so bringing it back works.
    for (const id of binnedIds) photosOf.run(binOwnerId, accountId, id);
    // Their photos that nothing uses: into the bin, owned by no one.
    db.prepare(
      'UPDATE images SET deleted_at = COALESCE(deleted_at, ?), owner_id = NULL WHERE owner_id = ?',
    ).run(at, accountId);
    // Lists.
    const lists = db.prepare('SELECT id FROM lists WHERE owner_id = ?').all(accountId) as {
      id: string;
    }[];
    for (const l of lists) {
      if (plan.listsTo) {
        db.prepare('UPDATE lists SET owner_id = ? WHERE id = ?').run(plan.listsTo, l.id);
        // The pictures on a birthday list go with it.
        db.prepare(
          'UPDATE images SET owner_id = ?, deleted_at = NULL WHERE id IN (SELECT image_id FROM image_refs WHERE doc_key = ?) AND (owner_id IS NULL OR owner_id = ?)',
        ).run(plan.listsTo, `list:${l.id}`, accountId);
      } else deleteList(db, l.id);
    }
    db.prepare('DELETE FROM albums WHERE owner_id = ?').run(accountId);
    // Shares in either direction, and anyone who now owns what was shared with them.
    for (const t of ['diary_shares', 'list_shares', 'image_shares', 'album_shares'])
      db.prepare(`DELETE FROM ${t} WHERE account_id = ?`).run(accountId);
    db.prepare(
      'DELETE FROM diary_shares WHERE account_id = (SELECT owner_id FROM diaries WHERE id = diary_shares.diary_id)',
    ).run();
    db.prepare(
      'DELETE FROM list_shares WHERE account_id = (SELECT owner_id FROM lists WHERE id = list_shares.list_id)',
    ).run();
    db.prepare('DELETE FROM password_requests WHERE account_id = ?').run(accountId);
    db.prepare('DELETE FROM devices WHERE account_id = ?').run(accountId);
    db.prepare('DELETE FROM accounts WHERE id = ?').run(accountId);
    return { ok: true as const, diaries: given, binned };
  })();
}
