import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import type { FastifyInstance } from 'fastify';
import { unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { DbStore } from '../src/db/store.js';
import { openDatabase } from '../src/db/open.js';
import { backfillImages } from '../src/images/backfill.js';
import { readTakenAt } from '../src/images/exif.js';
import { setUpAdmin, signInAs } from './signin.js';

const OLD = 'the old shared password';
let dir: string;
let app: FastifyInstance;
let store: DbStore;

beforeEach(async () => {
  process.env.NODE_ENV = 'test';
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-gal-'));
  store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
  app = await buildApp({ store, password: OLD, secret: 'k'.repeat(40), dataDir: dir });
});
afterEach(async () => {
  await app.close();
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

type Verb = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
const call = (cookie: string, method: Verb, url: string, payload?: unknown, rev = 0) =>
  app.inject({
    method,
    url,
    payload: payload as object,
    headers:
      method === 'PUT' && url.startsWith('/api/docs/')
        ? { cookie, 'if-match': String(rev) }
        : { cookie },
  });

let n = 0;
const ip = () => `10.2.${Math.floor(++n / 250)}.${n % 250}`;
async function addPerson(adminCookie: string, name: string) {
  const made = await call(adminCookie, 'POST', '/api/admin/accounts', { name });
  const temp = made.json().temporaryPassword as string;
  const first = await signInAs(app, name, temp, { ip: ip() });
  await call(first.cookie, 'POST', '/api/password', { current: temp, next: 'long-password-1' });
  const s = await signInAs(app, name, 'long-password-1', { cookie: first.cookie, ip: ip() });
  return { cookie: s.cookie, id: s.body.account.id as string };
}

/** A small JPEG, optionally stamped with the moment it was taken. */
async function jpeg(takenAt?: string, w = 400, h = 300): Promise<Buffer> {
  let img = sharp({ create: { width: w, height: h, channels: 3, background: '#88aacc' } });
  if (takenAt) img = img.withExif({ IFD2: { DateTimeOriginal: takenAt } });
  return img.jpeg().toBuffer();
}

async function uploadMany(cookie: string, files: { name: string; data: Buffer }[]) {
  const boundary = '----pdtest' + Math.random().toString(16).slice(2);
  const parts: Buffer[] = [];
  for (const f of files)
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${f.name}"\r\nContent-Type: image/jpeg\r\n\r\n`,
      ),
      f.data,
      Buffer.from('\r\n'),
    );
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  const r = await app.inject({
    method: 'POST',
    url: '/api/images',
    payload: Buffer.concat(parts),
    headers: { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` },
  });
  return (r.json() as { results: { id?: string; error?: string }[] }).results;
}
const one = async (cookie: string, name: string, takenAt?: string) =>
  (await uploadMany(cookie, [{ name, data: await jpeg(takenAt) }]))[0]!.id!;

const gallery = async (cookie: string, qs = '') =>
  (await call(cookie, 'GET', `/api/gallery${qs}`)).json() as {
    items: {
      id: string;
      originalName: string;
      takenAt: string | null;
      usedBy: number;
      albums: string[];
    }[];
    total: number;
    next: number | null;
  };

describe('the date a photo was taken', () => {
  it('is read from the photo’s EXIF, in either byte order, and refuses nonsense', async () => {
    const data = await jpeg('2026:11:03 14:05:09');
    const meta = await sharp(data).metadata();
    expect(readTakenAt(meta.exif)).toBe('2026-11-03T14:05:09');
    expect(readTakenAt(undefined)).toBeNull();
    expect(readTakenAt(Buffer.from('not exif at all, just some bytes'))).toBeNull();
    expect(readTakenAt((await sharp(await jpeg()).metadata()).exif)).toBeNull();
    // A date from 1970 (a camera with a flat battery) is not trusted.
    const old = await jpeg('1970:01:01 00:00:00');
    expect(readTakenAt((await sharp(old).metadata()).exif)).toBeNull();
    // Big-endian: build one by hand (header, one entry in IFD0 pointing at an Exif table with one text entry).
    const text = Buffer.from('2025:01:02 03:04:05\0', 'latin1');
    const be = Buffer.alloc(8 + 2 + 12 + 4 + 2 + 12 + 4 + text.length);
    be.write('MM', 0, 'latin1');
    be.writeUInt16BE(42, 2);
    be.writeUInt32BE(8, 4);
    be.writeUInt16BE(1, 8);
    be.writeUInt16BE(0x8769, 10);
    be.writeUInt16BE(4, 12);
    be.writeUInt32BE(1, 14);
    be.writeUInt32BE(26, 18); // the Exif table starts at 26
    be.writeUInt32BE(0, 22);
    be.writeUInt16BE(1, 26);
    be.writeUInt16BE(0x9003, 28);
    be.writeUInt16BE(2, 30);
    be.writeUInt32BE(20, 32);
    be.writeUInt32BE(44, 36); // the text starts at 44
    be.writeUInt32BE(0, 40);
    text.copy(be, 44);
    expect(readTakenAt(be)).toBe('2025-01-02T03:04:05');
  });
});

describe('My gallery', () => {
  it('stamps owner, date taken and disk size on upload, and lists, sorts and searches only my own', async () => {
    const admin = await setUpAdmin(app, OLD);
    const alice = await addPerson(admin, 'Alice');
    const ben = await addPerson(admin, 'Ben');
    const a = await one(alice.cookie, 'beach.jpg', '2026:01:10 10:00:00');
    const b = await one(alice.cookie, 'zoo.jpg', '2026:03:05 09:00:00');
    await one(alice.cookie, 'plain.jpg');
    await one(ben.cookie, 'hers.jpg');

    const all = await gallery(alice.cookie);
    expect(all.total).toBe(3);
    expect(all.items.map((i) => i.originalName)).not.toContain('hers.jpg');
    const row = store.db
      .prepare('SELECT taken_at, disk_bytes, bytes FROM images WHERE id = ?')
      .get(a) as {
      taken_at: string;
      disk_bytes: number;
      bytes: number;
    };
    expect(row.taken_at).toBe('2026-01-10T10:00:00');
    expect(row.disk_bytes).toBeGreaterThan(row.bytes); // the original plus three sizes

    const taken = await gallery(alice.cookie, '?sort=taken');
    // A photo with no date taken sorts by the day it was added (today), so it comes first; then 5 Mar, then 10 Jan 2026.
    expect(taken.items.map((i) => i.originalName)).toEqual(['plain.jpg', 'zoo.jpg', 'beach.jpg']);
    expect(b).toBeTruthy();
    expect((await gallery(alice.cookie, '?q=zoo')).items.map((i) => i.id)).toEqual([b]);
    expect((await gallery(alice.cookie, '?q=2026-01')).items.map((i) => i.id)).toEqual([a]);
    expect((await gallery(alice.cookie, '?q=50%25')).total).toBe(0); // a % is a letter, not a wildcard
    expect((await gallery(alice.cookie, '?limit=2')).next).toBe(2);
    expect((await gallery(alice.cookie, '?limit=2&offset=2')).next).toBeNull();
  });

  it('fills in older photos in the background, and only once', async () => {
    const admin = await setUpAdmin(app, OLD);
    const alice = await addPerson(admin, 'Alice');
    const id = await one(alice.cookie, 'old.jpg', '2024:07:04 12:00:00');
    store.db.prepare('UPDATE images SET taken_at = NULL, disk_bytes = NULL WHERE id = ?').run(id);
    expect(await backfillImages(store.db, dir)).toBe(1);
    const r = store.db.prepare('SELECT taken_at, disk_bytes FROM images WHERE id = ?').get(id) as {
      taken_at: string;
      disk_bytes: number;
    };
    expect(r.taken_at).toBe('2024-07-04T12:00:00');
    expect(r.disk_bytes).toBeGreaterThan(0);
    expect(await backfillImages(store.db, dir)).toBe(0);
  });

  it('refuses an upload that would pass the storage limit, and says so plainly', async () => {
    const admin = await setUpAdmin(app, OLD);
    const alice = await addPerson(admin, 'Alice');
    await one(alice.cookie, 'first.jpg');
    store.db
      .prepare('UPDATE accounts SET storage_limit_bytes = ? WHERE id = ?')
      .run(1000, alice.id);
    const r = await uploadMany(alice.cookie, [{ name: 'second.jpg', data: await jpeg() }]);
    expect(r[0]!.error).toMatch(/photo space is full/);
    expect((await gallery(alice.cookie)).total).toBe(1);
    const s = (await call(alice.cookie, 'GET', '/api/gallery/storage')).json();
    expect(s.limitBytes).toBe(1000);
    expect(s.usedBytes).toBeGreaterThan(1000);
  });

  it('bins several at once, keeps the ones a page uses, and says where they are used', async () => {
    const admin = await setUpAdmin(app, OLD);
    const alice = await addPerson(admin, 'Alice');
    const ben = await addPerson(admin, 'Ben');
    const used = await one(alice.cookie, 'used.jpg');
    const free = await one(alice.cookie, 'free.jpg');
    const diary = (
      await call(alice.cookie, 'POST', '/api/diaries', {
        year: 2027,
        orientation: 'portrait',
        title: 'Ours',
      })
    ).json().id as string;
    await call(alice.cookie, 'PUT', `/api/docs/diary:${diary}:week:3`, {
      data: { photo: { imageId: used, fit: 'fill', focusX: 50, focusY: 50 } },
    });

    expect((await gallery(alice.cookie, '?unused=1')).items.map((i) => i.id)).toEqual([free]);
    const where = (await call(alice.cookie, 'GET', `/api/images/${used}/where`)).json();
    expect(where.places).toEqual([{ diaryId: diary, title: 'Ours', year: 2027, what: 'Week 3' }]);

    const r = (await call(alice.cookie, 'POST', '/api/gallery/bin', { ids: [used, free] })).json()
      .results;
    expect(r).toEqual([
      { id: used, ok: false, reason: 'in-use' },
      { id: free, ok: true },
    ]);
    expect((await gallery(alice.cookie)).total).toBe(1);
    expect((await gallery(alice.cookie, '?bin=1')).items.map((i) => i.id)).toEqual([free]);
    // Someone else's photo can't be binned or looked at.
    expect(
      (await call(ben.cookie, 'POST', '/api/gallery/bin', { ids: [used] })).json().results[0].ok,
    ).toBe(false);
    expect((await call(ben.cookie, 'GET', `/api/images/${used}/where`)).statusCode).toBe(404);
  });

  it('downloads originals as one zip, naming two photos with the same name apart, own photos only', async () => {
    const admin = await setUpAdmin(app, OLD);
    const alice = await addPerson(admin, 'Alice');
    const ben = await addPerson(admin, 'Ben');
    const a = await one(alice.cookie, 'IMG_1.jpg');
    const b = await one(alice.cookie, 'IMG_1.jpg');
    const hers = await one(ben.cookie, 'IMG_2.jpg');
    const res = await call(alice.cookie, 'GET', `/api/gallery/download?ids=${a},${b},${hers}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    const files = unzipSync(new Uint8Array(res.rawPayload));
    expect(Object.keys(files).sort()).toEqual(['IMG_1 (2).jpg', 'IMG_1.jpg']);
    expect((await call(alice.cookie, 'GET', `/api/gallery/download?ids=${hers}`)).statusCode).toBe(
      400,
    );
  });
});

describe('albums and sharing photos', () => {
  it('keeps albums to their owner, in more than one album per photo, and never deletes photos with an album', async () => {
    const admin = await setUpAdmin(app, OLD);
    const alice = await addPerson(admin, 'Alice');
    const ben = await addPerson(admin, 'Ben');
    const a = await one(alice.cookie, 'a.jpg');
    const b = await one(alice.cookie, 'b.jpg');
    const hers = await one(ben.cookie, 'hers.jpg');
    const made = await call(alice.cookie, 'POST', '/api/albums', {
      name: '  Summer   2026 ',
      ids: [a, b, hers],
    });
    expect(made.statusCode).toBe(201);
    expect(made.json()).toMatchObject({ name: 'Summer 2026', added: 2 }); // her photo can't go in his album
    const album = made.json().id as string;
    await call(alice.cookie, 'POST', '/api/albums', { name: 'Zoo', ids: [a] });

    expect((await gallery(alice.cookie, `?album=${album}`)).total).toBe(2);
    expect((await gallery(alice.cookie)).items.find((i) => i.id === a)!.albums).toEqual([
      'Summer 2026',
      'Zoo',
    ]);
    expect((await call(alice.cookie, 'POST', '/api/albums', { name: '   ' })).statusCode).toBe(400);
    expect((await call(ben.cookie, 'GET', '/api/albums')).json().albums).toEqual([]);
    for (const [verb, url, body] of [
      ['PATCH', `/api/albums/${album}`, { name: 'x' }],
      ['DELETE', `/api/albums/${album}`],
      ['PUT', `/api/albums/${album}/images`, { ids: [hers] }],
      ['PUT', `/api/albums/${album}/shares/${ben.id}`],
    ] as [Verb, string, unknown?][])
      expect((await call(ben.cookie, verb, url, body)).statusCode, `${verb} ${url}`).toBe(404);
    expect((await call(ben.cookie, 'GET', `/api/gallery?album=${album}`)).statusCode).toBe(404);

    await call(alice.cookie, 'DELETE', `/api/albums/${album}`);
    expect((await gallery(alice.cookie)).total).toBe(2); // the photos stay
  });

  it('lets a photo or an album be shared, read by the person it is shared with, and withdrawn', async () => {
    const admin = await setUpAdmin(app, OLD);
    const alice = await addPerson(admin, 'Alice');
    const ben = await addPerson(admin, 'Ben');
    const lone = await one(alice.cookie, 'lone.jpg');
    const inAlbum = await one(alice.cookie, 'inalbum.jpg');
    const album = (
      await call(alice.cookie, 'POST', '/api/albums', { name: 'Shared', ids: [inAlbum] })
    ).json().id as string;
    const readable = async (id: string) =>
      (await call(ben.cookie, 'GET', `/api/images/${id}/thumb`)).statusCode === 200;

    expect(await readable(lone)).toBe(false);
    expect(
      (await call(alice.cookie, 'PUT', `/api/images/${lone}/shares/${ben.id}`)).statusCode,
    ).toBe(200);
    expect(await readable(lone)).toBe(true);
    expect((await gallery(ben.cookie, '?scope=shared')).items.map((i) => i.id)).toEqual([lone]);
    expect((await gallery(ben.cookie)).total).toBe(0); // not in her own gallery

    expect(await readable(inAlbum)).toBe(false);
    await call(alice.cookie, 'PUT', `/api/albums/${album}/shares/${ben.id}`);
    expect(await readable(inAlbum)).toBe(true);
    expect((await call(ben.cookie, 'GET', '/api/albums')).json().albums[0]).toMatchObject({
      name: 'Shared',
      mine: false,
      ownerName: 'Alice',
      count: 1,
    });
    expect((await gallery(ben.cookie, `?album=${album}`)).items.map((i) => i.id)).toEqual([
      inAlbum,
    ]);
    // She can look but not change, and can't re-share or download his photos.
    expect((await call(ben.cookie, 'DELETE', `/api/images/${inAlbum}`)).statusCode).toBe(404);
    expect(
      (await call(ben.cookie, 'PUT', `/api/images/${lone}/shares/${alice.id}`)).statusCode,
    ).toBe(404);
    expect((await call(ben.cookie, 'GET', `/api/gallery/download?ids=${lone}`)).statusCode).toBe(
      400,
    );

    // A photo added to a shared album later is shared too; removing it from the album takes it back.
    const later = await one(alice.cookie, 'later.jpg');
    await call(alice.cookie, 'PUT', `/api/albums/${album}/images`, { ids: [later] });
    expect(await readable(later)).toBe(true);
    await call(alice.cookie, 'DELETE', `/api/albums/${album}/images`, { ids: [later] });
    expect(await readable(later)).toBe(false);

    // Withdrawn: by him, or she leaves it herself.
    await call(alice.cookie, 'DELETE', `/api/images/${lone}/shares/${ben.id}`);
    expect(await readable(lone)).toBe(false);
    await call(ben.cookie, 'DELETE', `/api/albums/${album}/shares/${ben.id}`);
    expect(await readable(inAlbum)).toBe(false);
    // The admin owns nothing and can't be a share target; nor can you share with yourself.
    const adminId = store.db
      .prepare('SELECT id FROM accounts WHERE is_admin = 1')
      .pluck()
      .get() as string;
    expect(
      (await call(alice.cookie, 'PUT', `/api/images/${lone}/shares/${adminId}`)).statusCode,
    ).toBe(400);
    expect(
      (await call(alice.cookie, 'PUT', `/api/images/${lone}/shares/${alice.id}`)).statusCode,
    ).toBe(400);
  });

  it('keeps a photo working in a diary after the gallery share is withdrawn (G-10)', async () => {
    const admin = await setUpAdmin(app, OLD);
    const alice = await addPerson(admin, 'Alice');
    const ben = await addPerson(admin, 'Ben');
    const photo = await one(alice.cookie, 'p.jpg');
    await call(alice.cookie, 'PUT', `/api/images/${photo}/shares/${ben.id}`);
    const diary = (
      await call(ben.cookie, 'POST', '/api/diaries', {
        year: 2027,
        orientation: 'portrait',
        title: 'Hers',
      })
    ).json().id as string;
    await call(ben.cookie, 'PUT', `/api/docs/diary:${diary}:week:1`, {
      data: { photo: { imageId: photo, fit: 'fill', focusX: 50, focusY: 50 } },
    });
    await call(alice.cookie, 'DELETE', `/api/images/${photo}/shares/${ben.id}`);
    expect((await call(ben.cookie, 'GET', `/api/images/${photo}/print`)).statusCode).toBe(200);
    // And it shows him where it is used only for diaries he can see.
    const where = (await call(alice.cookie, 'GET', `/api/images/${photo}/where`)).json();
    expect(where).toEqual({ places: [], hidden: 1 });
  });
});
