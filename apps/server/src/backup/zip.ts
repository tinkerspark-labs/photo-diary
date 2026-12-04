import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { Zip, ZipDeflate, ZipPassThrough, Unzip, UnzipInflate } from 'fflate';
import type { Database } from 'better-sqlite3';
import { LATEST_VERSION } from '../db/migrations.js';
import { copyDatabase } from '../db/open.js';

export const BACKUP_FORMAT = 'photo-diary-backup';
/** fflate writes ordinary zips (no zip64), so one file can't pass 4 GB. A year of photos is well under this. */
const MAX_BACKUP_BYTES = 3.9 * 1024 ** 3;

export interface Manifest {
  format: typeof BACKUP_FORMAT;
  version: 1;
  appVersion: string;
  schema: number;
  createdAt: string;
  counts: { diaries: number; documents: number; images: number };
  files: Record<string, { sha256: string; bytes: number }>;
}

export class BackupError extends Error {}

function listFiles(root: string, rel = ''): string[] {
  const dir = path.join(root, rel);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? listFiles(root, `${rel}${e.name}/`) : [`${rel}${e.name}`]))
    .sort();
}

/**
 * One zip holding a consistent copy of the database, every image folder, and a manifest with the
 * SHA-256 of each file (written last, once the sums are known). Streams a file at a time, so memory
 * stays flat however many photos there are. Fonts and exports are left out: they can be remade.
 */
export function createBackupStream(
  db: Database,
  dataDir: string,
  appVersion: string,
  now = new Date(),
): Readable {
  const tmpDir = path.join(dataDir, 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const dbCopy = path.join(tmpDir, `backup-${randomBytes(6).toString('hex')}.db`);
  copyDatabase(db, dbCopy);
  const imagesDir = path.join(dataDir, 'images');
  const images = listFiles(imagesDir);
  const total =
    images.reduce((n, f) => n + fs.statSync(path.join(imagesDir, f)).size, 0) +
    fs.statSync(dbCopy).size;
  if (total > MAX_BACKUP_BYTES) {
    fs.rmSync(dbCopy, { force: true });
    throw new BackupError(
      'There are too many photos to fit in one backup file. Please tell whoever looks after the diary; its folder can be copied instead.',
    );
  }
  const counts = {
    diaries: Number(db.prepare('SELECT COUNT(*) FROM diaries').pluck().get()),
    documents: Number(db.prepare('SELECT COUNT(*) FROM docs').pluck().get()),
    images: Number(db.prepare('SELECT COUNT(*) FROM images').pluck().get()),
  };

  async function* generate(): AsyncGenerator<Buffer> {
    const queue: Buffer[] = [];
    let failure: Error | undefined;
    const zip = new Zip((err, chunk) => {
      if (err) failure = err;
      else queue.push(Buffer.from(chunk));
    });
    const files: Manifest['files'] = {};
    const drain = function* () {
      if (failure) throw failure;
      while (queue.length) yield queue.shift()!;
    };
    const addFile = async function* (entryName: string, file: string, compress: boolean) {
      const entry = compress
        ? new ZipDeflate(entryName, { level: 6 })
        : new ZipPassThrough(entryName);
      zip.add(entry);
      const hash = createHash('sha256');
      let bytes = 0;
      for await (const chunk of fs.createReadStream(file) as AsyncIterable<Buffer>) {
        hash.update(chunk);
        bytes += chunk.length;
        entry.push(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.length), false);
        yield* drain();
      }
      entry.push(new Uint8Array(0), true);
      files[entryName] = { sha256: hash.digest('hex'), bytes };
      yield* drain();
    };
    try {
      yield* addFile('diary.db', dbCopy, true);
      for (const f of images) yield* addFile(`images/${f}`, path.join(imagesDir, f), false);
      const manifest: Manifest = {
        format: BACKUP_FORMAT,
        version: 1,
        appVersion,
        schema: LATEST_VERSION,
        createdAt: now.toISOString(),
        counts,
        files,
      };
      const m = new ZipDeflate('manifest.json');
      zip.add(m);
      m.push(new TextEncoder().encode(JSON.stringify(manifest, null, 2)), true);
      zip.end();
      yield* drain();
    } finally {
      fs.rmSync(dbCopy, { force: true });
    }
  }
  return Readable.from(generate(), { objectMode: false });
}

/** Reads a backup zip from disk into `staging`, a file at a time, hashing as it goes. Never loads the zip into memory. */
export async function extractBackup(
  zipFile: string,
  staging: string,
): Promise<{ manifest: Manifest; sums: Record<string, { sha256: string; bytes: number }> }> {
  fs.mkdirSync(staging, { recursive: true });
  const sums: Record<string, { sha256: string; bytes: number }> = {};
  let manifestText = '';
  let failure: Error | undefined;
  const notBackup = new BackupError(
    "That file isn't a Photo Diary backup, or it's damaged. Nothing was changed.",
  );
  const unzip = new Unzip();
  unzip.register(UnzipInflate);
  const pending: Promise<void>[] = [];
  const outs: fs.WriteStream[] = [];
  unzip.onfile = (file) => {
    const name = file.name;
    if (name.endsWith('/')) return;
    const safe = path.posix.normalize(name);
    if (safe.startsWith('..') || path.posix.isAbsolute(safe) || safe !== name) {
      failure = notBackup;
      return;
    }
    const isManifest = name === 'manifest.json';
    const target = path.join(staging, name);
    if (!isManifest) fs.mkdirSync(path.dirname(target), { recursive: true });
    const out = isManifest ? undefined : fs.createWriteStream(target);
    if (out) {
      out.on('error', () => undefined); // reported through the failure path below, never as an unhandled error
      outs.push(out);
      out.once('close', () => {
        const i = outs.indexOf(out);
        if (i >= 0) outs.splice(i, 1); // don't hold finished files
      });
    }
    const hash = createHash('sha256');
    let bytes = 0;
    const done = new Promise<void>((resolve, reject) => {
      file.ondata = (err, chunk, final) => {
        if (err) return reject(notBackup);
        hash.update(chunk);
        bytes += chunk.length;
        if (isManifest) manifestText += Buffer.from(chunk).toString('utf8');
        else out!.write(chunk);
        if (final) {
          if (!isManifest) sums[name] = { sha256: hash.digest('hex'), bytes };
          if (out) out.end(() => resolve());
          else resolve();
        }
      };
    });
    pending.push(done);
    file.start();
  };
  try {
    for await (const chunk of fs.createReadStream(zipFile) as AsyncIterable<Buffer>) {
      unzip.push(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.length));
      if (failure) throw failure;
      // Wait for the disk to catch up, so unpacked data never piles up in memory.
      for (const o of outs)
        if (o.writableNeedDrain) await new Promise<void>((r) => o.once('drain', () => r()));
    }
    unzip.push(new Uint8Array(0), true);
    await Promise.all(pending);
  } catch (e) {
    // Stop writing before the caller removes the staging folder.
    await Promise.all(
      outs.map(
        (o) =>
          new Promise<void>((r) =>
            o.destroyed ? r() : o.destroy(undefined) && o.once('close', () => r()),
          ),
      ),
    );
    pending.forEach((p) => p.catch(() => undefined));
    if (e instanceof BackupError) throw e;
    throw notBackup;
  }
  if (failure) throw failure;
  let manifest: Manifest;
  try {
    manifest = JSON.parse(manifestText) as Manifest;
  } catch {
    throw notBackup;
  }
  if (
    manifest.format !== BACKUP_FORMAT ||
    manifest.version !== 1 ||
    typeof manifest.schema !== 'number' ||
    typeof manifest.files !== 'object'
  )
    throw notBackup;
  return { manifest, sums };
}

/** Checks every file against the manifest, and that the database is intact and not from a newer version. */
export function verifyExtracted(
  manifest: Manifest,
  sums: Record<string, { sha256: string; bytes: number }>,
): void {
  if (manifest.schema > LATEST_VERSION)
    throw new BackupError(
      "This backup was made by a newer version of Photo Diary than the one running now, so it can't be restored here. Nothing was changed.",
    );
  const damaged = new BackupError(
    'This backup is damaged (some of it is missing or has changed), so it was not restored. Nothing was changed.',
  );
  const names = Object.keys(manifest.files);
  if (!manifest.files['diary.db']) throw damaged;
  for (const n of names) {
    const got = sums[n];
    if (!got || got.sha256 !== manifest.files[n]!.sha256 || got.bytes !== manifest.files[n]!.bytes)
      throw damaged;
  }
  for (const n of Object.keys(sums)) if (!manifest.files[n]) throw damaged;
}

/** The most one download of originals may hold (see MAX_BACKUP_BYTES: plain zips stop at 4 GB). */
export const MAX_DOWNLOAD_BYTES = MAX_BACKUP_BYTES;

/** A zip of the named files, streamed a file at a time (photos are already compressed, so they are only stored). */
export function createFilesZip(files: { name: string; file: string }[]): Readable {
  async function* generate(): AsyncGenerator<Buffer> {
    const queue: Buffer[] = [];
    let failure: Error | undefined;
    const zip = new Zip((err, chunk) => {
      if (err) failure = err;
      else queue.push(Buffer.from(chunk));
    });
    const drain = function* () {
      if (failure) throw failure;
      while (queue.length) yield queue.shift()!;
    };
    for (const f of files) {
      const entry = new ZipPassThrough(f.name);
      zip.add(entry);
      for await (const chunk of fs.createReadStream(f.file) as AsyncIterable<Buffer>) {
        entry.push(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.length), false);
        yield* drain();
      }
      entry.push(new Uint8Array(0), true);
      yield* drain();
    }
    zip.end();
    yield* drain();
  }
  return Readable.from(generate(), { objectMode: false });
}
