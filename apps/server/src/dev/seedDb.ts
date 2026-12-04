import fs from 'node:fs/promises';
import path from 'node:path';
import type { Database } from 'better-sqlite3';
import {
  DEMO_PHOTO_IDS,
  DEMO_STICKER_ID,
  buildDemoDoc,
  type DiaryDoc,
  type Orientation,
} from '@photo-diary/renderer';
import { createDiary } from '../db/diaries.js';
import { getDoc, putDoc } from '../db/docs.js';
import { createList, listKey } from '../db/lists.js';
import { insertImage } from '../db/images.js';
import { ingestImage } from '../images/ingest.js';
import { demoImageBytes } from './demoImages.js';
import { randomUUID } from 'node:crypto';

/**
 * Puts the demo 2027 diary (fake family, generated pictures) into a database, with its pictures going through
 * the real ingest. Development and tests only: it is never pointed at real data (G-24).
 */
export async function seedDemo(
  db: Database,
  dataDir: string,
  orientations: Orientation[] = ['portrait', 'landscape'],
): Promise<{ diaryIds: string[]; imageIds: Record<string, string> }> {
  // One library entry per generated picture, shared by both diaries.
  const imageIds: Record<string, string> = {};
  for (const demoId of [...DEMO_PHOTO_IDS, DEMO_STICKER_ID]) {
    const id = `i_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const bytes = await demoImageBytes(demoId);
    const ext = demoId === DEMO_STICKER_ID ? 'png' : 'jpg';
    const r = await ingestImage(bytes, path.join(dataDir, 'images', id), ext);
    insertImage(db, {
      id,
      originalName: `${demoId}.${ext}`,
      width: r.width,
      height: r.height,
      bytes: bytes.length,
      orientationTag: r.input.orientation ?? null,
    });
    imageIds[demoId] = id;
  }
  const map = <T>(v: T): T =>
    JSON.parse(
      JSON.stringify(v, (_k, x) => (typeof x === 'string' && imageIds[x] ? imageIds[x] : x)),
    ) as T;

  // One birthday list and one school-calendar list, shared by both demo diaries (unowned, like everything before accounts).
  const lists = {
    birthdays: createList(db, null, 'birthdays', 'Birthdays'),
    schools: createList(db, null, 'schools', 'School calendars'),
  };
  const diaryIds: string[] = [];
  for (const orientation of orientations) {
    const doc: DiaryDoc = map(buildDemoDoc({ orientation }));
    const diary = createDiary(db, {
      year: doc.year,
      startMonth: doc.startMonth,
      orientation,
      title: `${doc.settings.title} (${orientation})`,
      themeId: doc.theme.id,
      coverMode: doc.coverMode,
      notesPages: doc.notesPages,
    });
    const put = (key: string, diaryId: string | null, data: unknown) => {
      const have = getDoc(db, key);
      putDoc(db, { key, diaryId, ifMatch: have?.rev ?? 0, data, deviceLabel: 'Seed' });
    };
    db.transaction(() => {
      put(`diary:${diary.id}:settings`, diary.id, doc.settings);
      put(`diary:${diary.id}:events`, diary.id, { items: doc.events });
      for (const [n, w] of Object.entries(doc.weeks))
        put(`diary:${diary.id}:week:${n}`, diary.id, w);
      put(listKey(lists.birthdays), null, { items: doc.birthdays });
      put(listKey(lists.schools), null, { calendars: doc.schoolCalendars });
    })();
    diaryIds.push(diary.id);
  }
  return { diaryIds, imageIds };
}

/** Refuses to seed a database that already holds diaries. */
export async function seedDemoIfEmpty(
  db: Database,
  dataDir: string,
): Promise<ReturnType<typeof seedDemo> | undefined> {
  const n = db.prepare('SELECT COUNT(*) FROM diaries').pluck().get() as number;
  if (n > 0) return undefined;
  await fs.mkdir(dataDir, { recursive: true });
  return seedDemo(db, dataDir);
}
