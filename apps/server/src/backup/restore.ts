import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { LATEST_VERSION } from '../db/migrations.js';
import { currentSeq } from '../db/docs.js';
import { copyDatabase } from '../db/open.js';
import type { DbStore } from '../db/store.js';
import { BackupError, extractBackup, verifyExtracted, type Manifest } from './zip.js';

const rm = (p: string) => fs.rmSync(p, { recursive: true, force: true });

/**
 * Replaces the whole diary with a backup: never a merge (G-11). The backup is unpacked and checked in a
 * staging folder first, so a bad file changes nothing. The current database and photos are then kept as
 * ONE undo copy (in <data>/undo, replacing the previous one) before the swap.
 */
export async function restoreBackup(a: {
  zipFile: string;
  dataDir: string;
  store: DbStore;
}): Promise<Manifest> {
  const staging = path.join(a.dataDir, 'tmp', `restore-${randomBytes(6).toString('hex')}`);
  try {
    const { manifest, sums } = await extractBackup(a.zipFile, staging);
    verifyExtracted(manifest, sums);
    // The database inside must open, be intact, and match what the manifest says.
    const probe = new Database(path.join(staging, 'diary.db'), { readonly: true });
    try {
      const version = probe.pragma('user_version', { simple: true }) as number;
      if (
        version !== manifest.schema ||
        version > LATEST_VERSION ||
        probe.pragma('integrity_check', { simple: true }) !== 'ok'
      )
        throw new BackupError(
          'This backup is damaged (its database is not readable), so it was not restored. Nothing was changed.',
        );
    } finally {
      probe.close();
    }
    swapIn(a.dataDir, a.store, path.join(staging, 'diary.db'), path.join(staging, 'images'));
    return manifest;
  } finally {
    rm(staging);
  }
}

/**
 * Keeps the current data as the one undo copy, then puts the given database and photos in place.
 * If anything goes wrong part way, the original photos and database are put back.
 */
function swapIn(dataDir: string, store: DbStore, newDb: string, newImages: string): void {
  const undo = path.join(dataDir, 'undo');
  const next = path.join(dataDir, 'undo.next');
  rm(next);
  fs.mkdirSync(next, { recursive: true });
  copyDatabase(store.db, path.join(next, 'diary.db')); // consistent, while the database is still open
  const images = path.join(dataDir, 'images');
  const dbFile = path.join(dataDir, 'diary.db');
  const oldSeq = currentSeq(store.db);
  store.close();
  let imagesMoved = false;
  try {
    if (fs.existsSync(images)) {
      fs.renameSync(images, path.join(next, 'images'));
      imagesMoved = true;
    }
    fs.mkdirSync(path.dirname(images), { recursive: true });
    if (fs.existsSync(newImages)) fs.renameSync(newImages, images);
    else fs.mkdirSync(images, { recursive: true });
    for (const s of ['-wal', '-shm']) rm(dbFile + s);
    fs.renameSync(newDb, dbFile);
  } catch (e) {
    // Put everything back the way it was.
    rm(images);
    if (imagesMoved) fs.renameSync(path.join(next, 'images'), images);
    for (const s of ['-wal', '-shm']) rm(dbFile + s);
    store.reopen();
    rm(next);
    throw e;
  }
  rm(undo);
  fs.renameSync(next, undo);
  store.reopen(); // runs any migrations the backup still needs, with the usual snapshot first
  // Devices remember how far they have read (`since`). A restored database may be behind that, so move every
  // document past the old counter: the next refresh then shows the restored diary instead of nothing.
  store.db.transaction(() => {
    // seq is UNIQUE and SQLite checks it row by row, so adding straight on can collide with a row not yet moved:
    // go through negative numbers first, which no row holds.
    store.db.prepare('UPDATE docs SET seq = -seq').run();
    store.db.prepare('UPDATE docs SET seq = ? - seq').run(oldSeq);
    store.db
      .prepare(
        "INSERT INTO meta (key, value) VALUES ('seq', ?) ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + ?",
      )
      .run(String(oldSeq), oldSeq);
  })();
}

export function hasUndo(dataDir: string): boolean {
  return fs.existsSync(path.join(dataDir, 'undo', 'diary.db'));
}

/** Goes back to how things were before the last restore. The restore itself becomes the new undo copy. */
export function undoRestore(a: { dataDir: string; store: DbStore }): void {
  const undo = path.join(a.dataDir, 'undo');
  if (!hasUndo(a.dataDir)) throw new BackupError("There's nothing to undo.");
  const staging = path.join(a.dataDir, 'tmp', `undo-${randomBytes(6).toString('hex')}`);
  fs.mkdirSync(staging, { recursive: true });
  try {
    fs.renameSync(path.join(undo, 'diary.db'), path.join(staging, 'diary.db'));
    if (fs.existsSync(path.join(undo, 'images')))
      fs.renameSync(path.join(undo, 'images'), path.join(staging, 'images'));
    try {
      swapIn(a.dataDir, a.store, path.join(staging, 'diary.db'), path.join(staging, 'images'));
    } catch (e) {
      // The undo copy must survive a failed undo: put it back before the staging folder is cleared.
      fs.mkdirSync(undo, { recursive: true });
      for (const f of ['diary.db', 'images']) {
        if (fs.existsSync(path.join(staging, f)))
          fs.renameSync(path.join(staging, f), path.join(undo, f));
      }
      throw e;
    }
  } finally {
    rm(staging);
  }
}
