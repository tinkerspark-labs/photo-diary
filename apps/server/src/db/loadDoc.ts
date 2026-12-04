import type { Database } from 'better-sqlite3';
import { assembleDiaryDoc, type DiaryDoc } from '@photo-diary/renderer';
import { getDiary } from './diaries.js';
import { effectiveLists, listKey } from './lists.js';

/**
 * Puts a diary's stored documents back together as the renderer's DiaryDoc, so an export draws exactly what
 * is saved. The assembling itself is shared with the browser's preview (`assembleDiaryDoc` in the renderer).
 * (Phase 4 adds the per-diary choice of which school calendars to show and the font overrides; until then
 * up to three of the year's calendars are used.)
 */
export function loadDiaryDoc(db: Database, diaryId: string): DiaryDoc | undefined {
  const diary = getDiary(db, diaryId);
  if (!diary) return undefined;
  const lists = effectiveLists(db, diaryId);
  const keys = [...lists.birthdays, ...lists.schools].map(listKey);
  const rows = db
    .prepare(
      `SELECT key, data FROM docs WHERE diary_id = ?${keys.length ? ` OR key IN (${keys.map(() => '?').join(',')})` : ''}`,
    )
    .all(diaryId, ...keys) as { key: string; data: string }[];
  return assembleDiaryDoc(
    diary,
    new Map(rows.map((r) => [r.key, JSON.parse(r.data) as unknown])),
    lists,
  );
}
