import { randomUUID } from 'node:crypto';
import type { Database } from 'better-sqlite3';

export type ListKind = 'birthdays' | 'schools';
export type ListRole = 'owner' | 'edit' | 'view';

export interface ListRow {
  id: string;
  kind: ListKind;
  name: string;
  ownerId: string | null;
  ownerName: string | null;
  role: ListRole;
}

export const listKey = (id: string) => `list:${id}`;

/** The most school calendars a diary can show (the renderer's own limit is the same). */
export const MAX_SCHOOL_LISTS = 3;

export function createList(
  db: Database,
  ownerId: string | null,
  kind: ListKind,
  name: string,
  now = new Date(),
): string {
  const id = `l_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  db.prepare('INSERT INTO lists (id, kind, name, owner_id, created_at) VALUES (?, ?, ?, ?, ?)').run(
    id,
    kind,
    name,
    ownerId,
    now.toISOString(),
  );
  return id;
}

export function getList(
  db: Database,
  id: string,
): { id: string; kind: ListKind; name: string; ownerId: string | null } | undefined {
  const r = db.prepare('SELECT id, kind, name, owner_id FROM lists WHERE id = ?').get(id) as
    { id: string; kind: ListKind; name: string; owner_id: string | null } | undefined;
  return r && { id: r.id, kind: r.kind, name: r.name, ownerId: r.owner_id };
}

/** What this account may do with a list by itself: own it, or have it shared. (Seeing a list through a diary is `canReadList`.) */
export function listRole(db: Database, accountId: string, listId: string): ListRole | undefined {
  const l = getList(db, listId);
  if (!l) return undefined;
  if (l.ownerId === accountId) return 'owner';
  const s = db
    .prepare('SELECT role FROM list_shares WHERE list_id = ? AND account_id = ?')
    .get(listId, accountId) as { role: 'view' | 'edit' } | undefined;
  return s?.role;
}

export const canEditList = (db: Database, accountId: string, listId: string): boolean => {
  const r = listRole(db, accountId, listId);
  return r === 'owner' || r === 'edit';
};

export function listsFor(db: Database, accountId: string): ListRow[] {
  const rows = db
    .prepare(
      `SELECT l.id, l.kind, l.name, l.owner_id, o.name AS owner_name,
              CASE WHEN l.owner_id = @me THEN 'owner' ELSE s.role END AS role
       FROM lists l
       LEFT JOIN accounts o ON o.id = l.owner_id
       LEFT JOIN list_shares s ON s.list_id = l.id AND s.account_id = @me
       WHERE l.owner_id = @me OR s.account_id IS NOT NULL
       ORDER BY l.kind, (l.owner_id = @me) DESC, l.name COLLATE NOCASE`,
    )
    .all({ me: accountId }) as {
    id: string;
    kind: ListKind;
    name: string;
    owner_id: string | null;
    owner_name: string | null;
    role: ListRole;
  }[];
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    name: r.name,
    ownerId: r.owner_id,
    ownerName: r.owner_name,
    role: r.role,
  }));
}

export function renameList(db: Database, id: string, name: string): boolean {
  return db.prepare('UPDATE lists SET name = ? WHERE id = ?').run(name, id).changes > 0;
}

/** Removes a list and its document, history and photo references. Diaries that ticked it simply stop showing it. */
export function deleteList(db: Database, id: string): boolean {
  return db.transaction(() => {
    const key = listKey(id);
    db.prepare('DELETE FROM revisions WHERE doc_key = ?').run(key);
    db.prepare('DELETE FROM image_refs WHERE doc_key = ?').run(key);
    db.prepare('DELETE FROM docs WHERE key = ?').run(key);
    return db.prepare('DELETE FROM lists WHERE id = ?').run(id).changes > 0;
  })();
}

export interface ListShare {
  accountId: string;
  name: string;
  role: 'view' | 'edit';
}

export function listShares(db: Database, listId: string): ListShare[] {
  return (
    db
      .prepare(
        `SELECT a.id, a.name, s.role FROM list_shares s JOIN accounts a ON a.id = s.account_id
         WHERE s.list_id = ? AND a.disabled_at IS NULL ORDER BY a.name COLLATE NOCASE`,
      )
      .all(listId) as { id: string; name: string; role: 'view' | 'edit' }[]
  ).map((r) => ({ accountId: r.id, name: r.name, role: r.role }));
}

export function setListShare(
  db: Database,
  listId: string,
  accountId: string,
  role: 'view' | 'edit',
  now = new Date(),
): void {
  db.prepare(
    `INSERT INTO list_shares (list_id, account_id, role, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (list_id, account_id) DO UPDATE SET role = excluded.role`,
  ).run(listId, accountId, role, now.toISOString());
}

export const removeListShare = (db: Database, listId: string, accountId: string): boolean =>
  db.prepare('DELETE FROM list_shares WHERE list_id = ? AND account_id = ?').run(listId, accountId)
    .changes > 0;

export interface EffectiveLists {
  birthdays: string[];
  schools: string[];
}

/**
 * Which lists a diary shows. What was ticked on its settings page (`birthdayListIds`, `schoolListIds`), in that
 * order, skipping any list that has gone; when nothing was ever ticked, every list its owner owns (so a diary
 * that was made before lists existed looks the same). School calendars show at most three lists.
 */
export function effectiveLists(db: Database, diaryId: string): EffectiveLists {
  const d = db.prepare('SELECT owner_id FROM diaries WHERE id = ?').get(diaryId) as
    { owner_id: string | null } | undefined;
  if (!d) return { birthdays: [], schools: [] };
  const raw = db.prepare('SELECT data FROM docs WHERE key = ?').get(`diary:${diaryId}:settings`) as
    { data: string } | undefined;
  let settings: { birthdayListIds?: unknown; schoolListIds?: unknown } = {};
  try {
    settings = raw ? JSON.parse(raw.data) : {};
  } catch {
    // an unreadable settings document counts as nothing ticked
  }
  const exists = db.prepare('SELECT kind FROM lists WHERE id = ?');
  const pick = (kind: ListKind, ticked: unknown): string[] => {
    if (Array.isArray(ticked))
      return ticked.filter(
        (id): id is string =>
          typeof id === 'string' &&
          (exists.get(id) as { kind: ListKind } | undefined)?.kind === kind,
      );
    return (
      db
        .prepare(
          `SELECT id FROM lists WHERE kind = ? AND ${d.owner_id ? 'owner_id = ?' : 'owner_id IS NULL'} ORDER BY created_at, rowid`,
        )
        .all(...(d.owner_id ? [kind, d.owner_id] : [kind])) as { id: string }[]
    ).map((r) => r.id);
  };
  return {
    birthdays: pick('birthdays', settings.birthdayListIds),
    schools: pick('schools', settings.schoolListIds).slice(0, MAX_SCHOOL_LISTS),
  };
}

/** The diaries this account can see (own or shared), not in the bin. */
const visibleDiaries = (db: Database, accountId: string): string[] =>
  (
    db
      .prepare(
        `SELECT y.id FROM diaries y
         WHERE y.status != 'deleted' AND (y.owner_id = @me
           OR EXISTS (SELECT 1 FROM diary_shares s WHERE s.diary_id = y.id AND s.account_id = @me))`,
      )
      .all({ me: accountId }) as { id: string }[]
  ).map((r) => r.id);

/** May this account read a list? Its owner, someone it is shared with, or anyone who can see a diary that shows it. */
export function canReadList(db: Database, accountId: string, listId: string): boolean {
  if (!getList(db, listId)) return false;
  if (listRole(db, accountId, listId)) return true;
  return visibleDiaries(db, accountId).some((id) => {
    const e = effectiveLists(db, id);
    return e.birthdays.includes(listId) || e.schools.includes(listId);
  });
}

export interface ListInfo {
  id: string;
  kind: ListKind;
  name: string;
  ownerName: string | null;
  /** Whether this account may change what is in the list. */
  canEdit: boolean;
}

/** Names and rights for the lists a diary shows, so a person looking at a shared diary can see what they are. */
export function listInfoFor(db: Database, accountId: string, diaryId: string): ListInfo[] {
  const e = effectiveLists(db, diaryId);
  return [...e.birthdays, ...e.schools].flatMap((id) => {
    const l = getList(db, id);
    if (!l) return [];
    const owner = l.ownerId
      ? (db.prepare('SELECT name FROM accounts WHERE id = ?').pluck().get(l.ownerId) as
          string | undefined)
      : undefined;
    return [
      {
        id,
        kind: l.kind,
        name: l.name,
        ownerName: owner ?? null,
        canEdit: canEditList(db, accountId, id),
      },
    ];
  });
}

/** A person with no birthday list or school calendar list yet gets one of each, so their first diary just works. */
export function ensureDefaultLists(db: Database, accountId: string): void {
  const has = db.prepare('SELECT 1 FROM lists WHERE owner_id = ? AND kind = ?');
  if (!has.get(accountId, 'birthdays')) createList(db, accountId, 'birthdays', 'Birthdays');
  if (!has.get(accountId, 'schools')) createList(db, accountId, 'schools', 'School calendars');
}

/** Does a diary that isn't the owner's show this list? (Only lists ticked on purpose count; the owner's own diaries don't.) */
export function usedByOthers(db: Database, listId: string, ownerId: string): boolean {
  const diaries = db
    .prepare(
      "SELECT id FROM diaries WHERE status != 'deleted' AND (owner_id IS NULL OR owner_id != ?)",
    )
    .all(ownerId) as { id: string }[];
  return diaries.some((d) => {
    const e = effectiveLists(db, d.id);
    return e.birthdays.includes(listId) || e.schools.includes(listId);
  });
}
