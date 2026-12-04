import type { Database } from 'better-sqlite3';
import { extractImageIds } from './imageRefs.js';
import { effectiveLists, listKey } from './lists.js';

/** A save that didn't start from the current version. The caller answers 409 with `current` (DD-06). */
export class Conflict extends Error {
  constructor(readonly current: { rev: number; data: unknown } | null) {
    super('This was changed somewhere else since you opened it.');
    this.name = 'Conflict';
  }
}

export interface DocRow {
  key: string;
  diaryId: string | null;
  rev: number;
  data: unknown;
  seq: number;
  updatedAt: string;
}

interface RawDoc {
  key: string;
  diary_id: string | null;
  rev: number;
  data: string;
  seq: number;
  updated_at: string;
}
const toDoc = (r: RawDoc): DocRow => ({
  key: r.key,
  diaryId: r.diary_id,
  rev: r.rev,
  data: JSON.parse(r.data),
  seq: r.seq,
  updatedAt: r.updated_at,
});

/** One global, ever-increasing counter, so "what changed since" never depends on clocks. */
export function nextSeq(db: Database): number {
  db.prepare(
    "INSERT INTO meta (key, value) VALUES ('seq', '1') ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1",
  ).run();
  return Number(db.prepare("SELECT value FROM meta WHERE key = 'seq'").pluck().get());
}

export function currentSeq(db: Database): number {
  return Number(db.prepare("SELECT value FROM meta WHERE key = 'seq'").pluck().get() ?? 0);
}

export function getDoc(db: Database, key: string): DocRow | undefined {
  const r = db.prepare('SELECT * FROM docs WHERE key = ?').get(key) as RawDoc | undefined;
  return r ? toDoc(r) : undefined;
}

export interface PutArgs {
  key: string;
  diaryId: string | null;
  /** The revision the caller started from: 0 to create. */
  ifMatch: number;
  data: unknown;
  deviceLabel?: string;
  now?: Date;
}

/**
 * Saves a document if, and only if, the caller started from its current revision. The new
 * revision, the history row and the photo references are written in one transaction, so a failed
 * save changes nothing (DD-23, G-08).
 */
export function putDoc(db: Database, a: PutArgs): { rev: number; seq: number } {
  return db.transaction(() => {
    const row = db.prepare('SELECT rev, data FROM docs WHERE key = ?').get(a.key) as
      { rev: number; data: string } | undefined;
    let rev: number;
    if (!row) {
      if (a.ifMatch !== 0) throw new Conflict(null);
      rev = 1;
    } else {
      if (row.rev !== a.ifMatch) throw new Conflict({ rev: row.rev, data: JSON.parse(row.data) });
      rev = row.rev + 1;
    }
    const json = JSON.stringify(a.data);
    const seq = nextSeq(db);
    const at = (a.now ?? new Date()).toISOString();
    db.prepare(
      `INSERT INTO docs (key, diary_id, rev, data, seq, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET rev = excluded.rev, data = excluded.data, seq = excluded.seq, updated_at = excluded.updated_at`,
    ).run(a.key, a.diaryId, rev, json, seq, at);
    db.prepare(
      'INSERT INTO revisions (doc_key, rev, data, saved_at, device_label) VALUES (?, ?, ?, ?, ?)',
    ).run(a.key, rev, json, at, a.deviceLabel ?? null);
    db.prepare('DELETE FROM image_refs WHERE doc_key = ?').run(a.key);
    const addRef = db.prepare('INSERT OR IGNORE INTO image_refs (image_id, doc_key) VALUES (?, ?)');
    for (const id of extractImageIds(a.data)) addRef.run(id, a.key);
    return { rev, seq };
  })();
}

/** Documents changed after `since`: the diary's own, and the lists it shows (birthdays, school calendars). */
export function listChanged(db: Database, a: { diaryId: string; since: number }): DocRow[] {
  const lists = effectiveLists(db, a.diaryId);
  const keys = [...lists.birthdays, ...lists.schools].map(listKey);
  const marks = keys.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT * FROM docs WHERE seq > ? AND (diary_id = ?${keys.length ? ` OR key IN (${marks})` : ''}) ORDER BY seq`,
    )
    .all(a.since, a.diaryId, ...keys) as RawDoc[];
  return rows.map(toDoc);
}

export interface HistoryItem {
  rev: number;
  savedAt: string;
  device: string | null;
}

export function history(db: Database, key: string): HistoryItem[] {
  return (
    db
      .prepare(
        'SELECT rev, saved_at, device_label FROM revisions WHERE doc_key = ? ORDER BY rev DESC',
      )
      .all(key) as {
      rev: number;
      saved_at: string;
      device_label: string | null;
    }[]
  ).map((r) => ({ rev: r.rev, savedAt: r.saved_at, device: r.device_label }));
}

export function revisionData(db: Database, key: string, rev: number): unknown | undefined {
  const r = db.prepare('SELECT data FROM revisions WHERE doc_key = ? AND rev = ?').get(key, rev) as
    { data: string } | undefined;
  return r ? JSON.parse(r.data) : undefined;
}

export class MissingPhotos extends Error {
  constructor(readonly count: number) {
    super(`${count} photo(s) in that version have been removed`);
  }
}

/**
 * Brings an earlier version back as a NEW revision, so a restore can itself be undone (G-11).
 * `baseRev` must be the current revision, as for any save.
 */
export function restoreDoc(
  db: Database,
  a: { key: string; diaryId: string | null; rev: number; baseRev: number; deviceLabel?: string },
): { rev: number; seq: number } | undefined {
  const data = revisionData(db, a.key, a.rev);
  if (data === undefined) return undefined;
  // A photo removed for good since then can't come back with the page (G-09/G-10 keep photos out of the history).
  const missing = extractImageIds(data).filter(
    (id) => !db.prepare('SELECT 1 FROM images WHERE id = ?').get(id),
  );
  if (missing.length) throw new MissingPhotos(missing.length);
  return putDoc(db, {
    key: a.key,
    diaryId: a.diaryId,
    ifMatch: a.baseRev,
    data,
    deviceLabel: a.deviceLabel,
  });
}
