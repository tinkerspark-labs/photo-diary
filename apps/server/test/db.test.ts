import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database, { type Database as Db } from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  Conflict,
  currentSeq,
  getDoc,
  history,
  listChanged,
  putDoc,
  restoreDoc,
  MissingPhotos,
} from '../src/db/docs.js';
import {
  binDiary,
  BIN_DAYS,
  createDiary,
  getDiary,
  hasContent,
  LockedError,
  patchDiary,
  purgeBinnedDiaries,
  restoreDiary,
} from '../src/db/diaries.js';
import {
  binImage,
  getImageRow,
  insertImage,
  purgeBinnedImages,
  restoreImage,
} from '../src/db/images.js';
import { createList, listKey } from '../src/db/lists.js';
import { LATEST_VERSION, MIGRATIONS, type Migration } from '../src/db/migrations.js';
import {
  MigrationError,
  msUntilNightly,
  nightlySnapshot,
  openDatabase,
  pruneSnapshots,
} from '../src/db/open.js';
import { makeDatabaseAtVersion } from '../src/dev/sampleDb.js';

let dir: string;
const open: Db[] = [];
const track = (d: Db) => (open.push(d), d);
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-db-'));
});
afterEach(() => {
  for (const d of open.splice(0)) if (d.open) d.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
const snaps = (prefix: string) =>
  fs.existsSync(path.join(dir, 'snapshots'))
    ? fs.readdirSync(path.join(dir, 'snapshots')).filter((f) => f.startsWith(prefix))
    : [];
const count = (db: Db, table: string) =>
  db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() as number;

describe('opening the database (DD-29)', () => {
  it('a fresh database reaches the latest version, with no snapshot (there is nothing to protect)', () => {
    const db = track(openDatabase({ dataDir: dir, appVersion: '0.2.0' }));
    expect(db.pragma('user_version', { simple: true })).toBe(LATEST_VERSION);
    expect(snaps('pre-upgrade')).toEqual([]);
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
  });
  it('opening it again changes nothing and makes no snapshot', () => {
    track(openDatabase({ dataDir: dir, appVersion: '0.2.0' })).close();
    const db = track(openDatabase({ dataDir: dir, appVersion: '0.2.0' }));
    expect(db.pragma('user_version', { simple: true })).toBe(LATEST_VERSION);
    expect(snaps('pre-upgrade')).toEqual([]);
  });
  it('refuses a database from a newer version and leaves it alone', () => {
    const file = path.join(dir, 'diary.db');
    const raw = new Database(file);
    raw.pragma(`user_version = ${LATEST_VERSION + 5}`);
    raw.close();
    expect(() => openDatabase({ dataDir: dir, appVersion: '0.2.0' })).toThrow(
      /newer version of Photo Diary/,
    );
    const check = track(new Database(file));
    expect(check.pragma('user_version', { simple: true })).toBe(LATEST_VERSION + 5);
  });
});

describe("migrating the previous release's database (G-27)", () => {
  it('a database frozen at schema 1 migrates to the latest with every row intact, and a snapshot is taken first', () => {
    makeDatabaseAtVersion(path.join(dir, 'diary.db'), 1).close();
    const before = track(new Database(path.join(dir, 'diary.db'), { readonly: true }));
    const counts = ['diaries', 'docs', 'revisions', 'images'].map(
      (t) => [t, count(before, t)] as const,
    );
    before.close();
    expect(snaps('pre-upgrade')).toEqual([]);

    const db = track(openDatabase({ dataDir: dir, appVersion: '0.2.0' }));
    expect(db.pragma('user_version', { simple: true })).toBe(LATEST_VERSION);
    for (const [t, n] of counts) expect(count(db, t), t).toBe(n);
    // The new table was backfilled from the documents that already used photos.
    const refs = db.prepare('SELECT image_id, doc_key FROM image_refs ORDER BY image_id').all();
    expect(refs).toEqual([
      { image_id: 'img_a', doc_key: 'diary:d_sample:week:1' },
      { image_id: 'img_b', doc_key: 'diary:d_sample:week:1' },
      {
        image_id: 'img_c',
        doc_key: expect.stringMatching(/^list:l_[a-z0-9]+$/) as unknown as string,
      },
    ]);
    // The shared birthdays became one list with no owner yet, and the document followed its new name.
    expect(db.prepare('SELECT kind, name, owner_id FROM lists').all()).toEqual([
      { kind: 'birthdays', name: 'Birthdays', owner_id: null },
    ]);
    expect(db.prepare("SELECT COUNT(*) FROM docs WHERE key = 'birthdays'").pluck().get()).toBe(0);
    // The snapshot exists, opens, is still schema 1 and holds the old data.
    const [snap] = snaps('pre-upgrade');
    expect(snap).toMatch(/^pre-upgrade-0\.2\.0-\d{8}-\d{6}\.db$/);
    const old = track(new Database(path.join(dir, 'snapshots', snap!), { readonly: true }));
    expect(old.pragma('user_version', { simple: true })).toBe(1);
    expect(count(old, 'docs')).toBe(3);
    expect(
      old.prepare("SELECT name FROM sqlite_master WHERE name = 'image_refs'").get(),
    ).toBeUndefined();
  });

  it('migrates EVERY database in test/fixtures/releases, keeping every row', () => {
    const folder = path.resolve(import.meta.dirname, 'fixtures/releases');
    const files = fs.readdirSync(folder).filter((f) => f.endsWith('.db'));
    expect(files.length, 'at least one released database to test against').toBeGreaterThan(0);
    for (const f of files) {
      const work = fs.mkdtempSync(path.join(dir, 'fx-'));
      fs.copyFileSync(path.join(folder, f), path.join(work, 'diary.db'));
      const before = new Database(path.join(work, 'diary.db'), { readonly: true });
      const tables = ['diaries', 'docs', 'revisions', 'images'].map(
        (t) => [t, count(before, t)] as const,
      );
      before.close();
      const db = track(openDatabase({ dataDir: work, appVersion: '9.9.9' }));
      expect(db.pragma('user_version', { simple: true }), f).toBe(LATEST_VERSION);
      for (const [t, n] of tables) expect(count(db, t), `${f} ${t}`).toBe(n);
      expect(db.pragma('integrity_check', { simple: true }), f).toBe('ok');
      // Migration 7 (wall calendars): everything released before stays a diary on A5 pages (DD-33).
      const kinds = db.prepare('SELECT DISTINCT kind, paper FROM diaries').all() as {
        kind: string;
        paper: string;
      }[];
      for (const k of kinds) expect(k, f).toEqual({ kind: 'diary', paper: 'A5' });
      db.close();
    }
  });

  it('keeps only the newest 5 pre-upgrade snapshots', () => {
    const file = path.join(dir, 'diary.db');
    const base = [MIGRATIONS[0]!, MIGRATIONS[1]!];
    track(openDatabase({ dataDir: dir, appVersion: '1', migrations: base })).close();
    let t = Date.parse('2026-12-01T09:00:00');
    let migrations = [...base];
    for (let i = 3; i <= 9; i++) {
      migrations = [
        ...migrations,
        {
          version: i,
          name: `step ${i}`,
          up: (db) => void db.exec(`CREATE TABLE extra_${i} (x INTEGER)`),
        },
      ];
      track(
        openDatabase({
          dataDir: dir,
          appVersion: String(i),
          migrations,
          now: () => new Date((t += 60_000)),
        }),
      ).close();
    }
    expect(fs.existsSync(file)).toBe(true);
    const kept = snaps('pre-upgrade');
    expect(kept).toHaveLength(5);
    // The newest ones survive: the last five upgrades were 5 to 9.
    expect(kept.map((f) => f.split('-')[2])).toEqual(['5', '6', '7', '8', '9']);
  });

  it('pruneSnapshots keeps the newest N and reports what it removed', () => {
    const snapDir = path.join(dir, 'snapshots');
    fs.mkdirSync(snapDir);
    for (const n of ['a-01', 'a-02', 'a-03', 'b-01'])
      fs.writeFileSync(path.join(snapDir, `${n}.db`), '');
    expect(pruneSnapshots(snapDir, 'a-', 2)).toEqual(['a-01.db']);
    expect(fs.readdirSync(snapDir).sort()).toEqual(['a-02.db', 'a-03.db', 'b-01.db']);
  });
});

describe('a migration that fails changes nothing', () => {
  it('rolls back, keeps the snapshot, stops with a plain message, and leaves the data exactly as it was', () => {
    makeDatabaseAtVersion(path.join(dir, 'diary.db'), LATEST_VERSION).close();
    const bad: Migration = {
      version: LATEST_VERSION + 1,
      name: 'a broken step',
      up: (db) => {
        db.exec('CREATE TABLE half_done (x INTEGER)');
        db.exec('INSERT INTO half_done VALUES (1)');
        db.exec('UPDATE docs SET rev = rev + 100');
        throw new Error('disk exploded');
      },
    };
    let error: unknown;
    try {
      openDatabase({ dataDir: dir, appVersion: '0.3.0', migrations: [...MIGRATIONS, bad] });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(MigrationError);
    const message = (error as MigrationError).message;
    expect(message).toContain(
      `couldn't update its database (step ${LATEST_VERSION + 1}: a broken step)`,
    );
    expect(message).toContain('Nothing was changed');
    expect(message).toContain('Please tell whoever looks after the diary');
    const snapshot = (error as MigrationError).snapshot!;
    expect(fs.existsSync(snapshot)).toBe(true);
    expect(message).toContain(snapshot);

    const db = track(new Database(path.join(dir, 'diary.db')));
    expect(db.pragma('user_version', { simple: true })).toBe(LATEST_VERSION);
    expect(
      db.prepare("SELECT name FROM sqlite_master WHERE name = 'half_done'").get(),
    ).toBeUndefined();
    expect(db.prepare('SELECT MIN(rev) FROM docs').pluck().get()).toBe(2); // the UPDATE was rolled back
    expect(count(db, 'docs')).toBe(3);
    const snap = track(new Database(snapshot, { readonly: true }));
    expect(count(snap, 'docs')).toBe(3);
  });
});

describe('nightly snapshot', () => {
  it('writes one copy a day and keeps 14', () => {
    const db = track(openDatabase({ dataDir: dir, appVersion: '0.2.0' }));
    for (let day = 1; day <= 20; day++) nightlySnapshot(db, dir, new Date(2026, 11, day, 2, 30));
    const kept = snaps('nightly-').sort();
    expect(kept).toHaveLength(14);
    expect(kept[0]).toBe('nightly-2026-12-07.db');
    expect(kept[13]).toBe('nightly-2026-12-20.db');
    const copy = track(new Database(path.join(dir, 'snapshots', kept[13]!), { readonly: true }));
    expect(copy.pragma('user_version', { simple: true })).toBe(LATEST_VERSION);
  });
  it('times itself for 02:30 local time', () => {
    expect(msUntilNightly(new Date(2026, 11, 1, 1, 30, 0))).toBe(60 * 60_000);
    expect(msUntilNightly(new Date(2026, 11, 1, 2, 30, 0))).toBe(24 * 60 * 60_000);
    expect(msUntilNightly(new Date(2026, 11, 1, 23, 30, 0))).toBe(3 * 60 * 60_000);
  });
});

describe('documents: If-Match, history, refresh (DD-06, DD-23)', () => {
  let db: Db;
  let diary: string;
  beforeEach(() => {
    db = track(openDatabase({ dataDir: dir, appVersion: '0.2.0' }));
    diary = createDiary(db, {
      year: 2027,
      orientation: 'portrait',
      title: 'T',
      themeId: 'classic',
    }).id;
  });
  const key = () => `diary:${diary}:week:1`;

  it('creates at 0, then each save must start from the current revision', () => {
    expect(putDoc(db, { key: key(), diaryId: diary, ifMatch: 0, data: { a: 1 } }).rev).toBe(1);
    expect(putDoc(db, { key: key(), diaryId: diary, ifMatch: 1, data: { a: 2 } }).rev).toBe(2);
    expect(getDoc(db, key())!.data).toEqual({ a: 2 });
  });
  it('a stale save is refused with the current document, and nothing is written', () => {
    putDoc(db, { key: key(), diaryId: diary, ifMatch: 0, data: { a: 1 } });
    putDoc(db, { key: key(), diaryId: diary, ifMatch: 1, data: { a: 2 } });
    let c: unknown;
    try {
      putDoc(db, { key: key(), diaryId: diary, ifMatch: 1, data: { a: 'stale' } });
    } catch (e) {
      c = e;
    }
    expect(c).toBeInstanceOf(Conflict);
    expect((c as Conflict).current).toEqual({ rev: 2, data: { a: 2 } });
    expect(getDoc(db, key())!.rev).toBe(2);
    expect(history(db, key()).map((h) => h.rev)).toEqual([2, 1]);
  });
  it('creating when it already exists, and updating when it does not, are both conflicts', () => {
    putDoc(db, { key: key(), diaryId: diary, ifMatch: 0, data: {} });
    expect(() => putDoc(db, { key: key(), diaryId: diary, ifMatch: 0, data: {} })).toThrow(
      Conflict,
    );
    expect(() => putDoc(db, { key: 'birthdays', diaryId: null, ifMatch: 3, data: {} })).toThrow(
      Conflict,
    );
    try {
      putDoc(db, { key: 'birthdays', diaryId: null, ifMatch: 3, data: {} });
    } catch (e) {
      expect((e as Conflict).current).toBeNull();
    }
  });
  it('a failed write changes nothing: revision, history and photo references stay as they were', () => {
    putDoc(db, { key: key(), diaryId: diary, ifMatch: 0, data: { photo: { imageId: 'img_1' } } });
    // A diary that doesn't exist breaks the foreign key part way through the save.
    expect(() =>
      putDoc(db, {
        key: 'diary:nope:week:1',
        diaryId: 'nope',
        ifMatch: 0,
        data: { photo: { imageId: 'img_2' } },
      }),
    ).toThrow();
    expect(getDoc(db, 'diary:nope:week:1')).toBeUndefined();
    expect(history(db, 'diary:nope:week:1')).toEqual([]);
    expect(db.prepare('SELECT image_id FROM image_refs ORDER BY image_id').pluck().all()).toEqual([
      'img_1',
    ]);
  });
  it('keeps every save in the history, with who saved it', () => {
    putDoc(db, { key: key(), diaryId: diary, ifMatch: 0, data: { v: 1 }, deviceLabel: 'Laptop' });
    putDoc(db, { key: key(), diaryId: diary, ifMatch: 1, data: { v: 2 }, deviceLabel: 'Phone' });
    const h = history(db, key());
    expect(h.map((x) => [x.rev, x.device])).toEqual([
      [2, 'Phone'],
      [1, 'Laptop'],
    ]);
  });
  it('a restore is a new revision, and restoring the restore works (G-11)', () => {
    putDoc(db, { key: key(), diaryId: diary, ifMatch: 0, data: { v: 1 } });
    putDoc(db, { key: key(), diaryId: diary, ifMatch: 1, data: { v: 2 } });
    expect(restoreDoc(db, { key: key(), diaryId: diary, rev: 1, baseRev: 2 })!.rev).toBe(3);
    expect(getDoc(db, key())!.data).toEqual({ v: 1 });
    expect(restoreDoc(db, { key: key(), diaryId: diary, rev: 2, baseRev: 3 })!.rev).toBe(4);
    expect(getDoc(db, key())!.data).toEqual({ v: 2 });
    expect(history(db, key())).toHaveLength(4);
    expect(() => restoreDoc(db, { key: key(), diaryId: diary, rev: 1, baseRev: 2 })).toThrow(
      Conflict,
    ); // not the current revision
    expect(restoreDoc(db, { key: key(), diaryId: diary, rev: 99, baseRev: 4 })).toBeUndefined();
  });
  it('a refresh sees what another client changed, including the shared documents', () => {
    const start = currentSeq(db);
    putDoc(db, { key: key(), diaryId: diary, ifMatch: 0, data: { a: 1 } });
    const list = createList(db, null, 'birthdays', 'Birthdays');
    putDoc(db, { key: listKey(list), diaryId: null, ifMatch: 0, data: { items: [] } });
    const other = createDiary(db, {
      year: 2028,
      orientation: 'portrait',
      title: 'O',
      themeId: 'classic',
    }).id;
    putDoc(db, { key: `diary:${other}:week:1`, diaryId: other, ifMatch: 0, data: {} });
    const changed = listChanged(db, { diaryId: diary, since: start });
    expect(changed.map((d) => d.key)).toEqual([key(), listKey(list)]); // not the other diary's
    const mid = changed[0]!.seq;
    expect(listChanged(db, { diaryId: diary, since: mid }).map((d) => d.key)).toEqual([
      listKey(list),
    ]);
    expect(listChanged(db, { diaryId: diary, since: currentSeq(db) })).toEqual([]);
  });
  it('keeps the photo references up to date as a document changes (G-10)', () => {
    putDoc(db, {
      key: key(),
      diaryId: diary,
      ifMatch: 0,
      data: { photo: { imageId: 'a' }, days: { 1: { stickers: [{ imageId: 'b' }] } } },
    });
    expect(db.prepare('SELECT image_id FROM image_refs ORDER BY 1').pluck().all()).toEqual([
      'a',
      'b',
    ]);
    putDoc(db, { key: key(), diaryId: diary, ifMatch: 1, data: { photo: { imageId: 'a' } } });
    expect(db.prepare('SELECT image_id FROM image_refs ORDER BY 1').pluck().all()).toEqual(['a']);
  });
});

describe('diaries: lock, bin (DD-24)', () => {
  let db: Db;
  beforeEach(() => {
    db = track(openDatabase({ dataDir: dir, appVersion: '0.2.0' }));
  });
  const make = () =>
    createDiary(db, { year: 2027, orientation: 'portrait', title: 'T', themeId: 'classic' });

  it('year and start month lock once any week has content, but other things can still change', () => {
    const d = make();
    expect(patchDiary(db, d.id, { year: 2028 })!.year).toBe(2028);
    expect(hasContent(db, d.id)).toBe(false);
    putDoc(db, {
      key: `diary:${d.id}:week:1`,
      diaryId: d.id,
      ifMatch: 0,
      data: { days: { 0: { text: '  ', stickers: [] } } },
    });
    expect(hasContent(db, d.id)).toBe(false); // blank text isn't content
    putDoc(db, {
      key: `diary:${d.id}:week:2`,
      diaryId: d.id,
      ifMatch: 0,
      data: { days: { 0: { text: 'Hi', stickers: [] } } },
    });
    expect(hasContent(db, d.id)).toBe(true);
    expect(() => patchDiary(db, d.id, { year: 2029 })).toThrow(LockedError);
    expect(() => patchDiary(db, d.id, { startMonth: 7 })).toThrow(LockedError);
    expect(
      patchDiary(db, d.id, { year: 2028, title: 'New', orientation: 'landscape' })!.title,
    ).toBe('New'); // same year is fine
    expect(getDiary(db, d.id)!.orientation).toBe('landscape');
  });
  it('a deleted diary waits 30 days in the bin, can come back, then is removed with its documents', () => {
    const d = make();
    putDoc(db, { key: `diary:${d.id}:settings`, diaryId: d.id, ifMatch: 0, data: {} });
    const t0 = new Date('2026-12-01T00:00:00Z');
    expect(binDiary(db, d.id, t0)).toBe(true);
    expect(getDiary(db, d.id)!.status).toBe('deleted');
    expect(purgeBinnedDiaries(db, new Date(t0.getTime() + (BIN_DAYS - 1) * 86400_000))).toEqual([]);
    expect(restoreDiary(db, d.id)).toBe(true);
    expect(getDiary(db, d.id)!.status).toBe('active');
    binDiary(db, d.id, t0);
    expect(purgeBinnedDiaries(db, new Date(t0.getTime() + (BIN_DAYS + 1) * 86400_000))).toEqual([
      d.id,
    ]);
    expect(getDiary(db, d.id)).toBeUndefined();
    expect(count(db, 'docs')).toBe(0);
    expect(count(db, 'revisions')).toBe(0);
  });
});

describe('the photo library and the bin (G-10)', () => {
  let db: Db;
  beforeEach(() => {
    db = track(openDatabase({ dataDir: dir, appVersion: '0.2.0' }));
  });
  const add = (id: string) =>
    insertImage(db, { id, originalName: `${id}.jpg`, width: 4000, height: 3000, bytes: 1 });

  it("a photo a page uses can't be binned, and is never purged; an unused one can, and comes back", () => {
    add('used');
    add('free');
    const d = createDiary(db, {
      year: 2027,
      orientation: 'portrait',
      title: 'T',
      themeId: 'classic',
    });
    putDoc(db, {
      key: `diary:${d.id}:week:1`,
      diaryId: d.id,
      ifMatch: 0,
      data: { photo: { imageId: 'used' } },
    });
    expect(getImageRow(db, 'used')!.usedBy).toBe(1);
    expect(binImage(db, 'used')).toEqual({
      ok: false,
      reason: 'in-use',
      usedBy: 1,
      onlyInBin: false,
    });
    // Once the only diary using it is in the bin, it still can't go, and the answer says why.
    binDiary(db, d.id, new Date('2026-12-01T00:00:00Z'));
    expect(binImage(db, 'used')).toMatchObject({ ok: false, reason: 'in-use', onlyInBin: true });
    restoreDiary(db, d.id);
    expect(binImage(db, 'nope')).toEqual({ ok: false, reason: 'missing' });
    expect(binImage(db, 'free', new Date('2026-12-01T00:00:00Z'))).toEqual({ ok: true });
    expect(restoreImage(db, 'free')).toBe(true);
    expect(getImageRow(db, 'free')!.deletedAt).toBeNull();
  });
  it("History won't bring back a version whose photo has been removed for good", () => {
    add('gone');
    const d = createDiary(db, {
      year: 2027,
      orientation: 'portrait',
      title: 'T',
      themeId: 'classic',
    });
    const k = `diary:${d.id}:week:1`;
    putDoc(db, { key: k, diaryId: d.id, ifMatch: 0, data: { photo: { imageId: 'gone' } } });
    putDoc(db, { key: k, diaryId: d.id, ifMatch: 1, data: {} });
    db.prepare('DELETE FROM images WHERE id = ?').run('gone');
    expect(() => restoreDoc(db, { key: k, diaryId: d.id, rev: 1, baseRev: 2 })).toThrow(
      MissingPhotos,
    );
    expect(getDoc(db, k)!.rev).toBe(2);
  });
  it('purges after 30 days only what nothing uses, and removes its files', () => {
    add('old');
    add('later');
    fs.mkdirSync(path.join(dir, 'images', 'old'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'images', 'old', 'print.jpg'), 'x');
    const t0 = new Date('2026-12-01T00:00:00Z');
    binImage(db, 'old', t0);
    binImage(db, 'later', new Date(t0.getTime() + 20 * 86400_000));
    const day31 = new Date(t0.getTime() + 31 * 86400_000);
    expect(purgeBinnedImages(db, dir, day31)).toEqual(['old']);
    expect(fs.existsSync(path.join(dir, 'images', 'old'))).toBe(false);
    expect(getImageRow(db, 'later')).toBeDefined();
    // Something started using a binned photo (an old revision restored): it must not be purged.
    db.prepare("INSERT INTO image_refs (image_id, doc_key) VALUES ('later', 'x')").run();
    expect(purgeBinnedImages(db, dir, new Date(t0.getTime() + 60 * 86400_000))).toEqual([]);
  });
});
