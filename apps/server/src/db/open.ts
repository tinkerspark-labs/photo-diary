import fs from 'node:fs';
import path from 'node:path';
import Database, { type Database as Db } from 'better-sqlite3';
import { MIGRATIONS, type Migration } from './migrations.js';

/** Thrown when the database can't be opened or updated safely. The message is for a person (G-23). */
export class MigrationError extends Error {
  constructor(
    message: string,
    readonly snapshot?: string,
  ) {
    super(message);
    this.name = 'MigrationError';
  }
}

export interface OpenOptions {
  dataDir: string;
  /** Names the pre-upgrade snapshot, e.g. "0.2.0". */
  appVersion: string;
  migrations?: Migration[];
  now?: () => Date;
}

const stamp = (d: Date) =>
  `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-` +
  `${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
const dayStamp = (d: Date) =>
  stamp(d)
    .slice(0, 8)
    .replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3');

export const PRE_UPGRADE_KEEP = 5;
export const NIGHTLY_KEEP = 14;

/** A consistent copy of a live database, with no pause for readers (SQLite's VACUUM INTO). */
export function copyDatabase(db: Db, to: string): void {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.rmSync(to, { force: true });
  db.prepare('VACUUM INTO ?').run(to);
}

/** Keeps the newest `keep` files whose names start with `prefix`; returns what it removed. */
export function pruneSnapshots(dir: string, prefix: string, keep: number): string[] {
  if (!fs.existsSync(dir)) return [];
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith(prefix) && f.endsWith('.db'))
    // Oldest first, by the timestamp at the end of the name (the version before it doesn't sort by age).
    .sort(
      (a, b) =>
        (a.match(/(\d{8}(?:-\d{6})?)\.db$/)?.[1] ?? a).localeCompare(
          b.match(/(\d{8}(?:-\d{6})?)\.db$/)?.[1] ?? b,
        ) || a.localeCompare(b),
    );
  const remove = files.slice(0, Math.max(0, files.length - keep));
  for (const f of remove) fs.rmSync(path.join(dir, f), { force: true });
  return remove;
}

/**
 * Opens the diary database (DD-29). Before any migration runs on a database that already holds data,
 * it copies the database to /data/snapshots/pre-upgrade-<version>-<timestamp>.db (keeping 5). Each
 * migration runs in its own transaction; if one fails it is rolled back, the snapshot stays, and a
 * plain-English MigrationError is thrown so the server can stop without touching anything else.
 */
export function openDatabase(opts: OpenOptions): Db {
  const migrations = opts.migrations ?? MIGRATIONS;
  const latest = migrations[migrations.length - 1]?.version ?? 0;
  const now = opts.now ?? (() => new Date());
  const file = path.join(opts.dataDir, 'diary.db');
  const snapshots = path.join(opts.dataDir, 'snapshots');
  fs.mkdirSync(opts.dataDir, { recursive: true });
  const existed = fs.existsSync(file);

  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  const current = db.pragma('user_version', { simple: true }) as number;
  if (current > latest) {
    db.close();
    throw new MigrationError(
      'This diary was saved by a newer version of Photo Diary than the one running now, so it has been left alone. ' +
        'Start the newer version again, or restore a backup.',
    );
  }

  const pending = migrations.filter((m) => m.version > current);
  let snapshot: string | undefined;
  if (pending.length > 0 && existed && current > 0) {
    snapshot = path.join(snapshots, `pre-upgrade-${opts.appVersion}-${stamp(now())}.db`);
    copyDatabase(db, snapshot);
    pruneSnapshots(snapshots, 'pre-upgrade-', PRE_UPGRADE_KEEP);
  }

  for (const m of pending) {
    try {
      db.transaction(() => {
        m.up(db);
        db.pragma(`user_version = ${m.version}`);
      })();
    } catch (cause) {
      db.close();
      throw new MigrationError(
        `Photo Diary couldn't update its database (step ${m.version}: ${m.name}), so it has stopped. Nothing was changed.` +
          (snapshot ? ` A copy from just before the update is in ${snapshot}.` : '') +
          ` Please tell whoever looks after the diary. (${cause instanceof Error ? cause.message : String(cause)})`,
        snapshot,
      );
    }
  }
  db.prepare(
    "INSERT INTO meta (key, value) VALUES ('app_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(opts.appVersion);
  return db;
}

/** The nightly copy of the database (keeps 14). Returns the file written. */
export function nightlySnapshot(db: Db, dataDir: string, now = new Date()): string {
  const dir = path.join(dataDir, 'snapshots');
  const file = path.join(dir, `nightly-${dayStamp(now)}.db`);
  copyDatabase(db, file);
  pruneSnapshots(dir, 'nightly-', NIGHTLY_KEEP);
  return file;
}

/** Milliseconds from `now` to the next 02:30 local time. */
export function msUntilNightly(now: Date): number {
  const next = new Date(now);
  next.setHours(2, 30, 0, 0);
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
  return next.getTime() - now.getTime();
}

/** Runs `job` at about 02:30 every night. Returns a function that stops it. */
export function scheduleNightly(job: () => void, now: () => Date = () => new Date()): () => void {
  let timer: NodeJS.Timeout;
  const arm = () => {
    timer = setTimeout(() => {
      try {
        job();
      } finally {
        arm();
      }
    }, msUntilNightly(now()));
    timer.unref();
  };
  arm();
  return () => clearTimeout(timer);
}
