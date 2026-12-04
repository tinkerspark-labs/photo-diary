import Database, { type Database as Db } from 'better-sqlite3';
import { MIGRATIONS } from '../db/migrations.js';

/**
 * Makes a small database with realistic content at a chosen schema version, using raw SQL so it works
 * for any version. It is what the migration test starts from and what `npm run db:fixture` freezes into
 * test/fixtures/releases/ (G-27).
 */
export function makeDatabaseAtVersion(file: string, version: number): Db {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  for (const m of MIGRATIONS.filter((x) => x.version <= version)) {
    db.transaction(() => {
      m.up(db);
      db.pragma(`user_version = ${m.version}`);
    })();
  }
  const at = '2026-11-15T00:00:00.000Z';
  db.prepare(
    "INSERT INTO diaries (id, year, start_month, orientation, title, theme_id, cover_mode, notes_pages, status, created_at) VALUES ('d_sample', 2027, 1, 'portrait', 'Our Year', 'classic', 'combined', 4, 'active', ?)",
  ).run(at);
  const docs: [string, string | null, unknown][] = [
    ['diary:d_sample:settings', 'd_sample', { title: 'Our Year', dayNames: 'short' }],
    [
      'diary:d_sample:week:1',
      'd_sample',
      {
        photo: { imageId: 'img_a', fit: 'fill', focus: { x: 50, y: 50 } },
        days: { 0: { text: 'Hello', stickers: [{ id: 's', imageId: 'img_b' }] } },
      },
    ],
    [
      'birthdays',
      null,
      {
        items: [
          {
            id: 'b1',
            name: 'Anna',
            month: 1,
            day: 4,
            year: 2022,
            photo: { imageId: 'img_c', shape: 'round', focus: { x: 50, y: 50 } },
          },
        ],
      },
    ],
  ];
  let seq = 0;
  for (const [key, diary, data] of docs) {
    seq++;
    const json = JSON.stringify(data);
    db.prepare(
      'INSERT INTO docs (key, diary_id, rev, data, seq, updated_at) VALUES (?, ?, 2, ?, ?, ?)',
    ).run(key, diary, json, seq, at);
    db.prepare(
      "INSERT INTO revisions (doc_key, rev, data, saved_at, device_label) VALUES (?, 1, '{}', ?, 'Laptop')",
    ).run(key, at);
    db.prepare(
      "INSERT INTO revisions (doc_key, rev, data, saved_at, device_label) VALUES (?, 2, ?, ?, 'Phone')",
    ).run(key, json, at);
  }
  db.prepare("INSERT INTO meta (key, value) VALUES ('seq', ?)").run(String(seq));
  for (const id of ['img_a', 'img_b', 'img_c', 'img_unused']) {
    db.prepare(
      'INSERT INTO images (id, original_name, width, height, megapixels, bytes, orientation_tag, created_at) VALUES (?, ?, 4000, 3000, 12, 5000000, 1, ?)',
    ).run(id, `${id}.jpg`, at);
  }
  return db;
}
