import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import { unzipSync, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { setUpAdmin } from './signin.js';
import { createBackupStream, extractBackup, type Manifest } from '../src/backup/zip.js';
import { openDatabase } from '../src/db/open.js';
import { LATEST_VERSION } from '../src/db/migrations.js';
import { DbStore } from '../src/db/store.js';
import { makeP3Jpeg } from '../src/images/fixtures.js';

interface Site {
  dir: string;
  store: DbStore;
  app: FastifyInstance;
  cookie: string;
}
const sites: Site[] = [];
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pd-bk-'));

async function site(): Promise<Site> {
  process.env.NODE_ENV = 'test';
  const dir = tmp();
  const store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
  const app = await buildApp({
    store,
    password: 'pw',
    secret: 's'.repeat(40),
    dataDir: dir,
    appVersion: 'test',
  });
  const s = { dir, store, app, cookie: await setUpAdmin(app, 'pw') };
  sites.push(s);
  return s;
}
afterEach(async () => {
  for (const s of sites.splice(0)) {
    await s.app.close();
    try {
      s.store.close();
    } catch {
      /* already closed */
    }
    fs.rmSync(s.dir, { recursive: true, force: true });
  }
});

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
function walk(root: string, rel = ''): string[] {
  const d = path.join(root, rel);
  if (!fs.existsSync(d)) return [];
  return fs
    .readdirSync(d, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(root, `${rel}${e.name}/`) : [`${rel}${e.name}`]))
    .sort();
}
const treeHash = (root: string) =>
  Object.fromEntries(walk(root).map((f) => [f, sha(fs.readFileSync(path.join(root, f)))]));

function multipart(fields: Record<string, string>, file?: { name: string; data: Buffer }) {
  const boundary = '----bk' + Math.random().toString(16).slice(2);
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields))
    parts.push(
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`),
    );
  if (file)
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: application/zip\r\n\r\n`,
      ),
      file.data,
      Buffer.from('\r\n'),
    );
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(parts),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}
const restore = (s: Site, data: Buffer | undefined, confirm = 'I-understand') => {
  const m = multipart(confirm ? { confirm } : {}, data ? { name: 'backup.zip', data } : undefined);
  return s.app.inject({
    method: 'POST',
    url: '/api/restore',
    payload: m.payload,
    headers: { cookie: s.cookie, ...m.headers },
  });
};

/** A diary with real content: two photos, documents with history, birthdays, a school calendar. */
async function fill(s: Site) {
  const m = multipart({}, { name: 'a.jpg', data: await makeP3Jpeg(900, 600) });
  const up = await s.app.inject({
    method: 'POST',
    url: '/api/images',
    payload: m.payload,
    headers: { cookie: s.cookie, ...m.headers },
  });
  const imageId = (up.json().results[0] as { id: string }).id;
  const j = (
    method: 'POST' | 'PUT',
    url: string,
    payload: unknown,
    h: Record<string, string> = {},
  ) =>
    s.app.inject({ method, url, payload: payload as object, headers: { cookie: s.cookie, ...h } });
  const { id } = (
    await j('POST', '/api/diaries', {
      year: 2027,
      orientation: 'portrait',
      title: 'Ours',
      themeId: 'classic',
    })
  ).json();
  // The device's name goes into History beside each change.
  const deviceId = (
    await s.app.inject({ url: '/api/session', headers: { cookie: s.cookie } })
  ).json().device.id as string;
  const nameDevice = (name: string) =>
    s.app.inject({
      method: 'PATCH',
      url: `/api/devices/${deviceId}`,
      payload: { name },
      headers: { cookie: s.cookie },
    });
  await nameDevice('Laptop');
  await j(
    'PUT',
    `/api/docs/diary:${id}:week:1`,
    { data: { photo: { imageId } } },
    { 'if-match': '0' },
  );
  await nameDevice('Phone');
  await j(
    'PUT',
    `/api/docs/diary:${id}:week:1`,
    { data: { photo: { imageId }, caption: 'Beach' } },
    { 'if-match': '1' },
  );
  const list = (await j('POST', '/api/lists', { kind: 'birthdays', name: 'Birthdays' })).json() as {
    id: string;
  };
  await j(
    'PUT',
    `/api/docs/list:${list.id}`,
    { data: { items: [{ id: 'b', name: 'Anna', month: 1, day: 4 }] } },
    { 'if-match': '0' },
  );
  return { id: id as string, imageId };
}
const download = async (s: Site) =>
  (await s.app.inject({ url: '/api/backup', headers: { cookie: s.cookie } })).rawPayload;
const rows = (s: Site, sql: string) => s.store.db.prepare(sql).all();
const state = (s: Site) => ({
  diaries: rows(s, 'SELECT * FROM diaries ORDER BY id'),
  // seq is left out on purpose: a restore moves it forward so devices refresh.
  docs: rows(s, 'SELECT key, diary_id, rev, data, updated_at FROM docs ORDER BY key'),
  revisions: rows(s, 'SELECT * FROM revisions ORDER BY doc_key, rev'),
  images: rows(s, 'SELECT * FROM images ORDER BY id'),
  refs: rows(s, 'SELECT * FROM image_refs ORDER BY image_id, doc_key'),
});

describe('Download backup and Restore (DD-29, G-11)', () => {
  it('a restore over a database whose counter is behind the backup still moves every document forward', async () => {
    const a = await site();
    await fill(a);
    const zip = await download(a);
    const b = await site();
    // One document only, so its counter (1) is smaller than the spread of the backup's counters (1 and 2).
    const made = await b.app.inject({
      method: 'POST',
      url: '/api/lists',
      payload: { kind: 'birthdays', name: 'Mine' },
      headers: { cookie: b.cookie },
    });
    await b.app.inject({
      method: 'PUT',
      url: `/api/docs/list:${(made.json() as { id: string }).id}`,
      payload: { data: { items: [] } },
      headers: { cookie: b.cookie, 'if-match': '0' },
    });
    const r = await restore(b, zip);
    expect(r.statusCode).toBe(200);
    const seqs = rows(b, 'SELECT seq FROM docs ORDER BY seq').map(
      (x) => (x as { seq: number }).seq,
    );
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(Math.min(...seqs)).toBeGreaterThan(1);
  });
  it('a downloaded backup restores into a fresh, empty data folder as an identical diary', async () => {
    const a = await site();
    const { imageId } = await fill(a);
    const res = await a.app.inject({ url: '/api/backup', headers: { cookie: a.cookie } });
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toMatch(/Photo-Diary-Backup-\d{4}-\d{2}-\d{2}\.zip/);
    const zip = res.rawPayload;
    const entries = unzipSync(new Uint8Array(zip));
    expect(Object.keys(entries)).toContain('manifest.json');
    const manifest = JSON.parse(Buffer.from(entries['manifest.json']!).toString()) as Manifest;
    expect(manifest.counts).toEqual({ diaries: 1, documents: 2, images: 1 });
    expect(manifest.files[`images/${imageId}/print.jpg`]).toBeTruthy();

    const b = await site(); // a fresh container: nothing in it
    expect(rows(b, 'SELECT * FROM diaries')).toEqual([]);
    const r = await restore(b, zip);
    expect(r.statusCode).toBe(200);
    expect(state(b)).toEqual(state(a));
    expect(treeHash(path.join(b.dir, 'images'))).toEqual(treeHash(path.join(a.dir, 'images')));
    // It keeps working after the swap: the restored diary can be saved to, with the history carried over.
    const key = `diary:${(state(a).diaries[0] as { id: string }).id}:week:1`;
    const hist = await b.app.inject({
      url: `/api/docs/${encodeURIComponent(key)}/history`,
      // A restore replaces the accounts too, so b now knows a's sign-in, not its own.
      headers: { cookie: a.cookie },
    });
    expect(hist.json().versions.map((v: { device: string }) => v.device)).toEqual([
      'Admin · Phone',
      'Admin · Laptop',
    ]);
    const save = await b.app.inject({
      method: 'PUT',
      url: `/api/docs/${encodeURIComponent(key)}`,
      payload: { data: { caption: 'More' } },
      headers: { cookie: a.cookie, 'if-match': '2' },
    });
    expect(save.statusCode).toBe(200);
    // The photo is served from the restored files.
    expect(
      (await b.app.inject({ url: `/api/images/${imageId}/thumb`, headers: { cookie: a.cookie } }))
        .statusCode,
    ).toBe(200);
  });

  it('a restore replaces everything (no merge), keeps one undo copy, and undo brings the old diary back', async () => {
    const a = await site();
    await fill(a);
    const zip = await download(a);
    const b = await site();
    const mine = await fill(b); // b already has its own diary and photo
    await b.app.inject({
      method: 'POST',
      url: '/api/diaries',
      payload: { year: 2030, orientation: 'landscape', title: 'Extra', themeId: 'classic' },
      headers: { cookie: b.cookie },
    });
    const before = state(b);
    const beforeImages = treeHash(path.join(b.dir, 'images'));
    expect(before.diaries).toHaveLength(2);

    expect((await restore(b, zip)).statusCode).toBe(200);
    expect(state(b)).toEqual(state(a)); // b's own diaries are gone, not merged
    expect(fs.existsSync(path.join(b.dir, 'images', mine.imageId))).toBe(false);
    // The restore replaced the accounts too, so b now answers to a's sign-in.
    expect(
      (await b.app.inject({ url: '/api/restore/undo', headers: { cookie: a.cookie } })).json()
        .available,
    ).toBe(true);

    expect(
      (
        await b.app.inject({
          method: 'POST',
          url: '/api/restore/undo',
          headers: { cookie: a.cookie },
        })
      ).statusCode,
    ).toBe(200);
    expect(state(b)).toEqual(before);
    expect(treeHash(path.join(b.dir, 'images'))).toEqual(beforeImages);
    // And the undo can itself be undone (the restored diary becomes the undo copy).
    expect(
      (
        await b.app.inject({
          method: 'POST',
          url: '/api/restore/undo',
          headers: { cookie: b.cookie },
        })
      ).statusCode,
    ).toBe(200);
    expect(state(b)).toEqual(state(a));
  });

  it('asks for confirmation, and without it changes nothing', async () => {
    const a = await site();
    await fill(a);
    const zip = await download(a);
    const b = await site();
    const before = state(b);
    const r = await restore(b, zip, '');
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toContain('confirm');
    expect(state(b)).toEqual(before);
    expect((await restore(b, undefined)).statusCode).toBe(400);
  });

  describe('a bad backup is refused with a plain message, and the data is untouched', () => {
    const cases: [string, (zip: Buffer) => Buffer, RegExp][] = [
      [
        'a file that is not a backup',
        () => Buffer.from('hello, this is not a zip file at all'),
        /isn't a Photo Diary backup/,
      ],
      [
        'a truncated file',
        (z) => z.subarray(0, Math.floor(z.length / 2)),
        /isn't a Photo Diary backup|damaged/,
      ],
      [
        'a changed photo (bad checksum)',
        (z) => {
          const e = unzipSync(new Uint8Array(z));
          const name = Object.keys(e).find((n) => n.endsWith('print.jpg'))!;
          const bytes = Uint8Array.from(e[name]!);
          bytes[bytes.length >> 1]! ^= 0xff;
          return Buffer.from(zipSync({ ...e, [name]: bytes }));
        },
        /damaged/,
      ],
      [
        'a missing photo',
        (z) => {
          const e = unzipSync(new Uint8Array(z));
          delete e[Object.keys(e).find((n) => n.endsWith('thumb.webp'))!];
          return Buffer.from(zipSync(e));
        },
        /damaged/,
      ],
      [
        'an extra file not in the manifest',
        (z) =>
          Buffer.from(
            zipSync({ ...unzipSync(new Uint8Array(z)), 'images/evil.txt': new Uint8Array([1]) }),
          ),
        /damaged/,
      ],
      [
        'a backup from a newer version',
        (z) => {
          const e = unzipSync(new Uint8Array(z));
          const m = JSON.parse(Buffer.from(e['manifest.json']!).toString()) as Manifest;
          m.schema += 1;
          return Buffer.from(
            zipSync({ ...e, 'manifest.json': new TextEncoder().encode(JSON.stringify(m)) }),
          );
        },
        /newer version of Photo Diary/,
      ],
      [
        'a file path that climbs out of the folder',
        (z) =>
          Buffer.from(
            zipSync({ ...unzipSync(new Uint8Array(z)), '../escape.txt': new Uint8Array([1]) }),
          ),
        /isn't a Photo Diary backup|damaged/,
      ],
    ];
    for (const [name, make, message] of cases) {
      it(name, async () => {
        const a = await site();
        await fill(a);
        const zip = make(await download(a));
        const b = await site();
        await fill(b);
        const before = state(b);
        const beforeImages = treeHash(path.join(b.dir, 'images'));
        const r = await restore(b, zip);
        expect(r.statusCode).toBe(422);
        expect(r.json().error).toMatch(message);
        expect(r.json().error).toContain('Nothing was changed');
        expect(state(b)).toEqual(before);
        expect(treeHash(path.join(b.dir, 'images'))).toEqual(beforeImages);
        expect(fs.existsSync(path.join(b.dir, 'undo'))).toBe(false);
        expect(fs.existsSync(path.join(b.dir, '..', 'escape.txt'))).toBe(false);
        expect(fs.readdirSync(path.join(b.dir, 'tmp'))).toEqual([]); // staging cleaned up
      });
    }
  });

  it('a backup from an older database version restores and migrates, with the usual snapshot', async () => {
    const a = await site();
    await fill(a);
    // Pretend this backup was made when the database was at schema 1 (no image_refs table yet).
    const e = unzipSync(new Uint8Array(await download(a)));
    const dbFile = path.join(a.dir, 'old.db');
    fs.writeFileSync(dbFile, e['diary.db']!);
    const Database = (await import('better-sqlite3')).default;
    const old = new Database(dbFile);
    old.exec(
      'DROP TABLE mfa_recovery_codes; DROP TABLE account_mfa; DROP TABLE email_codes; DROP TABLE account_emails; ALTER TABLE diaries DROP COLUMN kind; ALTER TABLE diaries DROP COLUMN paper; DROP TABLE list_shares; DROP TABLE lists; DROP TABLE album_shares; DROP TABLE image_shares; DROP TABLE album_images; DROP TABLE albums; ALTER TABLE images DROP COLUMN taken_at; ALTER TABLE images DROP COLUMN disk_bytes; DROP TABLE diary_shares; DROP INDEX diaries_owner; DROP INDEX images_owner; ALTER TABLE diaries DROP COLUMN owner_id; ALTER TABLE images DROP COLUMN owner_id; DROP TABLE image_refs; DROP TABLE devices; DROP TABLE signin_log; DROP TABLE password_requests; DROP TABLE accounts',
    );
    old.pragma('user_version = 1');
    old.pragma('wal_checkpoint(TRUNCATE)');
    old.close();
    const bytes = fs.readFileSync(dbFile);
    const m = JSON.parse(Buffer.from(e['manifest.json']!).toString()) as Manifest;
    m.schema = 1;
    m.files['diary.db'] = { sha256: sha(bytes), bytes: bytes.length };
    const zip = Buffer.from(
      zipSync({
        ...e,
        'diary.db': new Uint8Array(bytes),
        'manifest.json': new TextEncoder().encode(JSON.stringify(m)),
      }),
    );
    const b = await site();
    await fill(b);
    expect((await restore(b, zip)).statusCode).toBe(200);
    expect(b.store.db.pragma('user_version', { simple: true })).toBe(LATEST_VERSION);
    expect(rows(b, 'SELECT * FROM image_refs')).toHaveLength(1); // rebuilt by the migration
    expect(
      fs.readdirSync(path.join(b.dir, 'snapshots')).some((f) => f.startsWith('pre-upgrade-')),
    ).toBe(true);
  });

  it('a restore never reopens the first-run setup or signs the admin out (G-14)', async () => {
    const a = await site();
    await fill(a);
    // An older backup: no accounts at all (the account tables are dropped and the version put back).
    const e = unzipSync(new Uint8Array(await download(a)));
    const dbFile = path.join(a.dir, 'old.db');
    fs.writeFileSync(dbFile, e['diary.db']!);
    const Database = (await import('better-sqlite3')).default;
    const old = new Database(dbFile);
    old.exec(
      'DROP TABLE mfa_recovery_codes; DROP TABLE account_mfa; DROP TABLE email_codes; DROP TABLE account_emails; ALTER TABLE diaries DROP COLUMN kind; ALTER TABLE diaries DROP COLUMN paper; DROP TABLE list_shares; DROP TABLE lists; DROP TABLE album_shares; DROP TABLE image_shares; DROP TABLE album_images; DROP TABLE albums; ALTER TABLE images DROP COLUMN taken_at; ALTER TABLE images DROP COLUMN disk_bytes; DROP TABLE diary_shares; DROP INDEX diaries_owner; DROP INDEX images_owner; ALTER TABLE diaries DROP COLUMN owner_id; ALTER TABLE images DROP COLUMN owner_id; DROP TABLE devices; DROP TABLE signin_log; DROP TABLE password_requests; DROP TABLE accounts',
    );
    old.pragma('user_version = 2');
    old.pragma('wal_checkpoint(TRUNCATE)');
    old.close();
    const bytes = fs.readFileSync(dbFile);
    const m = JSON.parse(Buffer.from(e['manifest.json']!).toString()) as Manifest;
    m.schema = 2;
    m.files['diary.db'] = { sha256: sha(bytes), bytes: bytes.length };
    const zip = Buffer.from(
      zipSync({
        ...e,
        'diary.db': new Uint8Array(bytes),
        'manifest.json': new TextEncoder().encode(JSON.stringify(m)),
      }),
    );
    const b = await site();
    expect((await restore(b, zip)).statusCode).toBe(200);
    // The running accounts came across: setup is still closed and the admin who restored is still signed in.
    expect(rows(b, 'SELECT * FROM accounts')).toHaveLength(1);
    expect((await b.app.inject({ url: '/api/setup-state' })).json()).toMatchObject({
      needsSetup: false,
    });
    expect(
      (await b.app.inject({ url: '/api/session', headers: { cookie: b.cookie } })).statusCode,
    ).toBe(200);
  });

  it('restoring a backup keeps the admin signed in on a device made after the backup', async () => {
    const a = await site();
    await fill(a);
    const zip = await download(a);
    const second = await a.app.inject({
      method: 'POST',
      url: '/api/login',
      payload: { name: 'Admin', password: 'admin-password-1' },
    });
    const later = `pd_session=${second.cookies[0]!.value}`;
    expect((await restore({ ...a, cookie: later }, zip)).statusCode).toBe(200);
    expect(
      (await a.app.inject({ url: '/api/session', headers: { cookie: later } })).statusCode,
    ).toBe(200);
  });

  it('streams a 500-photo backup and restores it without holding it in memory', async () => {
    const a = await site();
    // 500 photo folders of 4 files, about 0.4 MB each in total: 200 MB on disk.
    const noise = Buffer.alloc(100 * 1024, 7);
    for (let i = 0; i < 500; i++) {
      const d = path.join(a.dir, 'images', `i_${String(i).padStart(20, '0')}`);
      fs.mkdirSync(d, { recursive: true });
      for (const f of ['original.jpg', 'print.jpg', 'preview.webp', 'thumb.webp'])
        fs.writeFileSync(path.join(d, f), Buffer.concat([noise, Buffer.from(`${i}${f}`)]));
    }
    const out = path.join(a.dir, 'big.zip');
    global.gc?.();
    const base = process.memoryUsage();
    let peak = 0;
    const timer = setInterval(() => {
      const m = process.memoryUsage();
      peak = Math.max(peak, m.heapUsed + m.arrayBuffers - base.heapUsed - base.arrayBuffers);
    }, 5);
    await pipeline(createBackupStream(a.store.db, a.dir, 'test'), fs.createWriteStream(out));
    const staging = path.join(a.dir, 'staging');
    const { manifest } = await extractBackup(out, staging);
    clearInterval(timer);
    expect(Object.keys(manifest.files)).toHaveLength(2001); // 2000 photos files + the database
    expect(fs.statSync(out).size).toBeGreaterThan(190 * 1024 * 1024);
    expect(walk(path.join(staging, 'images'))).toHaveLength(2000);
    expect(peak).toBeLessThan(80 * 1024 * 1024); // a 200 MB backup never needs more than a small fraction in memory
  }, 120_000);
});
