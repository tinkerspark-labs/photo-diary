import { randomUUID } from 'node:crypto';
import type { Database } from 'better-sqlite3';
import {
  CALENDAR_MONTHS,
  buildCalendarPages,
  buildPages,
  buildWeeks,
  type CoverMode,
  type Orientation,
  type Paper,
} from '@photo-diary/renderer';

export type DiaryStatus = 'active' | 'archived' | 'deleted';
/** A diary (a planner with a photo each week) or a wall calendar (DD-33). */
export type DiaryKind = 'diary' | 'calendar';

export interface Diary {
  id: string;
  year: number;
  startMonth: number;
  orientation: Orientation;
  /** `calendar` for a wall calendar: landscape pages, always January to December. */
  kind: DiaryKind;
  /** The page size: A5 for a diary; A5 or A4 landscape for a calendar (A4 or A3 sheets folded in half). */
  paper: Paper;
  title: string;
  themeId: string;
  coverMode: CoverMode;
  notesPages: number;
  status: DiaryStatus;
  deletedAt: string | null;
  createdAt: string;
  /** The account that owns it; null until the admin hands an older diary over. */
  ownerId: string | null;
}

interface Raw {
  id: string;
  year: number;
  start_month: number;
  orientation: Orientation;
  kind: DiaryKind;
  paper: Paper;
  title: string;
  theme_id: string;
  cover_mode: CoverMode;
  notes_pages: number;
  status: DiaryStatus;
  deleted_at: string | null;
  created_at: string;
  owner_id: string | null;
}
const toDiary = (r: Raw): Diary => ({
  id: r.id,
  year: r.year,
  startMonth: r.start_month,
  orientation: r.orientation,
  kind: r.kind,
  paper: r.paper,
  title: r.title,
  themeId: r.theme_id,
  coverMode: r.cover_mode,
  notesPages: r.notes_pages,
  status: r.status,
  deletedAt: r.deleted_at,
  createdAt: r.created_at,
  ownerId: r.owner_id,
});

export const BIN_DAYS = 30;

export interface NewDiary {
  year: number;
  startMonth?: number;
  orientation: Orientation;
  kind?: DiaryKind;
  paper?: Paper;
  title: string;
  themeId: string;
  coverMode?: CoverMode;
  notesPages?: number;
  ownerId?: string | null;
}

export function createDiary(db: Database, d: NewDiary, now = new Date()): Diary {
  const id = `d_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  db.prepare(
    `INSERT INTO diaries (id, year, start_month, orientation, kind, paper, title, theme_id, cover_mode, notes_pages, status, created_at, owner_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
  ).run(
    id,
    d.year,
    // A wall calendar always runs January to December and has landscape pages.
    d.kind === 'calendar' ? 1 : (d.startMonth ?? 1),
    d.kind === 'calendar' ? 'landscape' : d.orientation,
    d.kind ?? 'diary',
    d.paper ?? 'A5',
    d.title,
    d.themeId,
    d.coverMode ?? 'combined',
    d.notesPages ?? (d.kind === 'calendar' ? 2 : 4),
    now.toISOString(),
    d.ownerId ?? null,
  );
  return getDiary(db, id)!;
}

export function getDiary(db: Database, id: string): Diary | undefined {
  const r = db.prepare('SELECT * FROM diaries WHERE id = ?').get(id) as Raw | undefined;
  return r ? toDiary(r) : undefined;
}

/** True once any week has a photo, text or a picture in it: from then on the year and start month are locked (DD-24). */
export function hasContent(db: Database, diaryId: string): boolean {
  const rows = db
    .prepare('SELECT data FROM docs WHERE diary_id = ? AND (key LIKE ? OR key LIKE ?)')
    .all(diaryId, `diary:${diaryId}:week:%`, `diary:${diaryId}:month:%`) as { data: string }[];
  return rows.some((r) => {
    const w = JSON.parse(r.data) as {
      photo?: unknown;
      caption?: string;
      days?: Record<string, { text?: string; stickers?: unknown[]; marks?: unknown[] }>;
    };
    if (w.photo || (w.caption && w.caption.trim())) return true;
    return Object.values(w.days ?? {}).some(
      (d) =>
        (d.text && d.text.trim()) ||
        (d.stickers && d.stickers.length > 0) ||
        (d.marks && d.marks.length > 0),
    );
  });
}

export interface DiarySummary extends Diary {
  /** What the signed-in person may do with it (set when listing for an account). */
  role?: 'owner' | 'edit' | 'view';
  ownerName?: string | null;
  weeks: number;
  pages: number;
  /** Weeks with a photo, out of all weeks, as 0 to 1. */
  progress: number;
}

export function summarise(db: Database, d: Diary): DiarySummary {
  if (d.kind === 'calendar') {
    // A wall calendar has 12 months and its own booklet page count (DD-33); `weeks` counts its months.
    const pages = buildCalendarPages({ notesPages: d.notesPages }).pages.length;
    // One count query: the photos are counted in the database, without reading every month.
    const withPhoto = db
      .prepare(
        "SELECT COUNT(*) FROM docs WHERE diary_id = ? AND key LIKE ? AND json_extract(data, '$.photo') IS NOT NULL",
      )
      .pluck()
      .get(d.id, `diary:${d.id}:month:%`) as number;
    return { ...d, weeks: CALENDAR_MONTHS, pages, progress: withPhoto / CALENDAR_MONTHS };
  }
  const weeks = buildWeeks(d.year, d.startMonth).length;
  const book = buildPages({
    year: d.year,
    startMonth: d.startMonth,
    coverMode: d.coverMode,
    notesPages: d.notesPages,
  });
  const rows = db
    .prepare('SELECT data FROM docs WHERE diary_id = ? AND key LIKE ?')
    .all(d.id, `diary:${d.id}:week:%`) as { data: string }[];
  const withPhoto = rows.filter((r) => (JSON.parse(r.data) as { photo?: unknown }).photo).length;
  return {
    ...d,
    weeks,
    pages: book.inside.length + book.cover.length,
    progress: weeks === 0 ? 0 : withPhoto / weeks,
  };
}

/**
 * The diaries one account can see: its own, and the ones shared with it (not in the bin for the bin list, which
 * is only the account's own). Each carries the account's role and the owner's name.
 */
export function listDiaries(
  db: Database,
  accountId: string,
  opts: { deleted?: boolean } = {},
): DiarySummary[] {
  const rows = db
    .prepare(
      opts.deleted
        ? `SELECT y.*, NULL AS owner_name, 'owner' AS role FROM diaries y
           WHERE y.status = 'deleted' AND y.owner_id = ? ORDER BY y.deleted_at DESC`
        : `SELECT y.*, a.name AS owner_name,
             CASE WHEN y.owner_id = @id THEN 'owner' ELSE s.role END AS role
           FROM diaries y
           LEFT JOIN accounts a ON a.id = y.owner_id
           LEFT JOIN diary_shares s ON s.diary_id = y.id AND s.account_id = @id
           WHERE y.status != 'deleted' AND (y.owner_id = @id OR s.account_id IS NOT NULL)
           ORDER BY y.year DESC, y.created_at DESC`,
    )
    .all(opts.deleted ? accountId : { id: accountId }) as (Raw & {
    owner_name: string | null;
    role: 'owner' | 'edit' | 'view';
  })[];
  return rows.map((r) => ({
    ...summarise(db, toDiary(r)),
    role: r.role,
    ownerName: r.owner_name,
  }));
}

export interface DiaryPatch {
  title?: string;
  status?: 'active' | 'archived';
  orientation?: Orientation;
  coverMode?: CoverMode;
  notesPages?: number;
  themeId?: string;
  year?: number;
  startMonth?: number;
  /** A wall calendar's page size (A5 pages on A4 sheets, A4 pages on A3 sheets). */
  paper?: Paper;
}

export class LockedError extends Error {}

/** Applies a change. The year and start month only change while the diary is empty (DD-24). */
export function patchDiary(db: Database, id: string, p: DiaryPatch): Diary | undefined {
  const d = getDiary(db, id);
  if (!d || d.status === 'deleted') return undefined;
  if (
    (p.year !== undefined && p.year !== d.year) ||
    (d.kind !== 'calendar' && p.startMonth !== undefined && p.startMonth !== d.startMonth)
  ) {
    if (hasContent(db, id)) {
      throw new LockedError(
        "The year and start month can't change once there is anything in the diary.",
      );
    }
  }
  // A wall calendar is always landscape, January to December, with its cover in the booklet; a diary's paper is always A5.
  const wanted =
    d.kind === 'calendar'
      ? { ...p, orientation: undefined, startMonth: undefined, coverMode: undefined }
      : { ...p, paper: undefined };
  const next = {
    ...d,
    ...Object.fromEntries(Object.entries(wanted).filter(([, v]) => v !== undefined)),
  } as Diary;
  db.prepare(
    `UPDATE diaries SET year = ?, start_month = ?, orientation = ?, paper = ?, title = ?, theme_id = ?, cover_mode = ?, notes_pages = ?, status = ? WHERE id = ?`,
  ).run(
    next.year,
    next.startMonth,
    next.orientation,
    next.paper,
    next.title,
    next.themeId,
    next.coverMode,
    next.notesPages,
    next.status,
    id,
  );
  return getDiary(db, id);
}

export function binDiary(db: Database, id: string, now = new Date()): boolean {
  return (
    db
      .prepare(
        "UPDATE diaries SET status = 'deleted', deleted_at = ? WHERE id = ? AND status != 'deleted'",
      )
      .run(now.toISOString(), id).changes > 0
  );
}

export function restoreDiary(db: Database, id: string): boolean {
  return (
    db
      .prepare(
        "UPDATE diaries SET status = 'active', deleted_at = NULL WHERE id = ? AND status = 'deleted'",
      )
      .run(id).changes > 0
  );
}

/** Permanently removes diaries that have been in the bin for more than 30 days. Photos are untouched (the library is shared). */
export function purgeBinnedDiaries(db: Database, now = new Date()): string[] {
  const cutoff = new Date(now.getTime() - BIN_DAYS * 86400_000).toISOString();
  const old = db
    .prepare("SELECT id FROM diaries WHERE status = 'deleted' AND deleted_at < ?")
    .all(cutoff) as { id: string }[];
  db.transaction(() => {
    for (const { id } of old) {
      const keys = (
        db.prepare('SELECT key FROM docs WHERE diary_id = ?').all(id) as { key: string }[]
      ).map((r) => r.key);
      for (const k of keys) {
        db.prepare('DELETE FROM revisions WHERE doc_key = ?').run(k);
        db.prepare('DELETE FROM image_refs WHERE doc_key = ?').run(k);
      }
      db.prepare('DELETE FROM docs WHERE diary_id = ?').run(id);
      db.prepare('DELETE FROM diary_shares WHERE diary_id = ?').run(id);
      db.prepare('DELETE FROM diaries WHERE id = ?').run(id);
    }
  })();
  return old.map((o) => o.id);
}
