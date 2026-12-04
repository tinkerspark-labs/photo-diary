import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { DbStore } from '../src/db/store.js';
import { openDatabase } from '../src/db/open.js';
import { makeP3Jpeg } from '../src/images/fixtures.js';
import { setUpAdmin, signInAs } from './signin.js';

const OLD = 'the old shared password';
let dir: string;
let app: FastifyInstance;
let store: DbStore;

beforeEach(async () => {
  process.env.NODE_ENV = 'test';
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-share-'));
  store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
  app = await buildApp({ store, password: OLD, secret: 'k'.repeat(40), dataDir: dir });
});
afterEach(async () => {
  await app.close();
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

type Verb = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
/** Every save says which version it started from (If-Match); the default, 0, is "a new document". */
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
const ip = () => `10.1.${Math.floor(++n / 250)}.${n % 250}`; // each sign-in from its own address, so the per-address limit never gets in the way

async function addPerson(adminCookie: string, name: string) {
  const made = await call(adminCookie, 'POST', '/api/admin/accounts', { name });
  const temp = made.json().temporaryPassword as string;
  const first = await signInAs(app, name, temp, { ip: ip() });
  await call(first.cookie, 'POST', '/api/password', { current: temp, next: 'long-password-1' });
  const s = await signInAs(app, name, 'long-password-1', { cookie: first.cookie, ip: ip() });
  return { cookie: s.cookie, id: s.body.account.id };
}

async function upload(cookie: string): Promise<string> {
  const boundary = '----pdtest' + Math.random().toString(16).slice(2);
  const data = await makeP3Jpeg(800, 600);
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
    ),
    data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const r = await app.inject({
    method: 'POST',
    url: '/api/images',
    payload,
    headers: { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` },
  });
  return (r.json() as { results: { id: string }[] }).results[0]!.id;
}

/** The admin, Alice (owner of a diary), Ben, and Anna (a stranger). */
async function household() {
  const admin = await setUpAdmin(app, OLD);
  const alice = await addPerson(admin, 'Alice');
  const ben = await addPerson(admin, 'Ben');
  const anna = await addPerson(admin, 'Anna');
  const made = await call(alice.cookie, 'POST', '/api/diaries', {
    year: 2027,
    orientation: 'portrait',
    title: 'Ours',
  });
  const diaryId = made.json().id as string;
  const photo = await upload(alice.cookie);
  const put = await call(alice.cookie, 'PUT', `/api/docs/diary:${diaryId}:week:1`, {
    data: { photo: { imageId: photo, fit: 'fill', focusX: 50, focusY: 50 } },
  });
  expect(put.statusCode).toBe(200);
  return { admin, alice, ben, anna, diaryId, photo };
}

const share = (h: Awaited<ReturnType<typeof household>>, who: { id: string }, role: string) =>
  call(h.alice.cookie, 'PUT', `/api/diaries/${h.diaryId}/shares/${who.id}`, { role });

describe('a diary belongs to the person who made it', () => {
  it('shows only their own, and a stranger gets "not there" for every route (no sign it exists)', async () => {
    const h = await household();
    expect((await call(h.alice.cookie, 'GET', '/api/diaries')).json().diaries).toHaveLength(1);
    for (const c of [h.ben.cookie, h.anna.cookie, h.admin]) {
      expect((await call(c, 'GET', '/api/diaries')).json().diaries).toHaveLength(0);
    }
    const key = `diary:${h.diaryId}:week:1`;
    const routes: [Verb, string, unknown?][] = [
      ['GET', `/api/diaries/${h.diaryId}/docs`],
      ['PATCH', `/api/diaries/${h.diaryId}`, { title: 'x' }],
      ['DELETE', `/api/diaries/${h.diaryId}`],
      ['POST', `/api/diaries/${h.diaryId}/duplicate`, { year: 2028 }],
      ['POST', `/api/diaries/${h.diaryId}/restore`],
      ['GET', `/api/docs/${key}`],
      ['PUT', `/api/docs/${key}`, { data: {} }],
      ['GET', `/api/docs/${key}/history`],
      ['GET', `/api/docs/${key}/history/1`],
      ['POST', `/api/docs/${key}/restore`, { rev: 1, baseRev: 1 }],
      ['POST', `/api/diaries/${h.diaryId}/exports`, { kind: 'proof', proofPages: 4 }],
      ['GET', `/api/diaries/${h.diaryId}/exports`],
      ['GET', `/api/diaries/${h.diaryId}/dates.csv`],
      ['POST', `/api/diaries/${h.diaryId}/dates/import`, { text: '' }],
      ['GET', `/api/diaries/${h.diaryId}/shares`],
      ['PUT', `/api/diaries/${h.diaryId}/shares/${h.anna.id}`, { role: 'edit' }],
      ['GET', `/api/images/${h.photo}/thumb`],
      ['DELETE', `/api/images/${h.photo}`],
    ];
    for (const c of [h.ben.cookie, h.anna.cookie, h.admin])
      for (const [verb, url, body] of routes) {
        const r = await call(c, verb, url, body);
        expect(r.statusCode, `${verb} ${url}`).toBe(404);
      }
    // And it is all still intact for the owner.
    expect((await call(h.alice.cookie, 'GET', `/api/docs/${key}`)).json().rev).toBe(1);
  });

  it('keeps each person’s photo library to their own', async () => {
    const h = await household();
    expect((await call(h.alice.cookie, 'GET', '/api/images')).json().items).toHaveLength(1);
    expect((await call(h.ben.cookie, 'GET', '/api/images')).json().items).toHaveLength(0);
  });
});

describe('sharing a diary', () => {
  it('only the owner can share, and only with a real, active person', async () => {
    const h = await household();
    expect((await share(h, h.ben, 'nonsense')).statusCode).toBe(400);
    expect((await share(h, { id: 'a_missing' }, 'view')).statusCode).toBe(404);
    const me = (await call(h.alice.cookie, 'GET', '/api/session')).json().account.id as string;
    expect((await share(h, { id: me }, 'edit')).statusCode).toBe(400);
    const ok = await share(h, h.ben, 'view');
    expect(ok.json().shares).toEqual([{ accountId: h.ben.id, name: 'Ben', role: 'view' }]);
    // Ben, who can look, cannot share it on.
    expect(
      (
        await call(h.ben.cookie, 'PUT', `/api/diaries/${h.diaryId}/shares/${h.anna.id}`, {
          role: 'view',
        })
      ).statusCode,
    ).toBe(403);
  });

  it('View: look at and export, but nothing changes; Can edit: change it, but never share, bin or archive it', async () => {
    const h = await household();
    await share(h, h.ben, 'view');
    const key = `diary:${h.diaryId}:week:1`;
    const seen = await call(h.ben.cookie, 'GET', '/api/diaries');
    expect(seen.json().diaries[0]).toMatchObject({ role: 'view', ownerName: 'Alice' });
    expect((await call(h.ben.cookie, 'GET', `/api/diaries/${h.diaryId}/docs`)).statusCode).toBe(
      200,
    );
    expect((await call(h.ben.cookie, 'GET', `/api/docs/${key}/history`)).statusCode).toBe(200);
    expect(
      (await call(h.ben.cookie, 'GET', `/api/diaries/${h.diaryId}/dates.csv`)).statusCode,
    ).toBe(200);
    const exp = await call(h.ben.cookie, 'POST', `/api/diaries/${h.diaryId}/exports`, {
      kind: 'proof',
      proofPages: 4,
      proofWeeks: [1],
    });
    expect(exp.statusCode, exp.body).toBe(202);
    const jobId = exp.json().jobId as string;
    expect((await call(h.ben.cookie, 'GET', `/api/exports/${jobId}`)).statusCode).toBe(200);
    // A stranger can't see her export job.
    expect((await call(h.anna.cookie, 'GET', `/api/exports/${jobId}`)).statusCode).toBe(404);
    expect((await call(h.anna.cookie, 'GET', `/api/exports/${jobId}/file`)).statusCode).toBe(404);
    // She can read the photo, because the diary uses it.
    expect((await call(h.ben.cookie, 'GET', `/api/images/${h.photo}/thumb`)).statusCode).toBe(200);

    const blocked: [Verb, string, unknown?][] = [
      ['PUT', `/api/docs/${key}`, { data: {} }],
      ['POST', `/api/docs/${key}/restore`, { rev: 1, baseRev: 1 }],
      ['PATCH', `/api/diaries/${h.diaryId}`, { title: 'x' }],
      ['POST', `/api/diaries/${h.diaryId}/dates/import?apply=1`, { text: '' }],
    ];
    for (const [verb, url, body] of blocked)
      expect((await call(h.ben.cookie, verb, url, body)).statusCode, `${verb} ${url}`).toBe(403);

    await share(h, h.ben, 'edit');
    const edit = await call(
      h.ben.cookie,
      'PUT',
      `/api/docs/${key}`,
      {
        data: { caption: 'By Ben' },
      },
      1,
    );
    expect(edit.statusCode).toBe(200);
    expect(
      (await call(h.ben.cookie, 'PATCH', `/api/diaries/${h.diaryId}`, { title: 'New' })).statusCode,
    ).toBe(200);
    for (const [verb, url, body] of [
      ['PATCH', `/api/diaries/${h.diaryId}`, { status: 'archived' }],
      ['DELETE', `/api/diaries/${h.diaryId}`],
      ['GET', `/api/diaries/${h.diaryId}/shares`],
      ['DELETE', `/api/images/${h.photo}`],
    ] as [Verb, string, unknown?][]) {
      const r = await call(h.ben.cookie, verb, url, body);
      expect([403, 404], `${verb} ${url}`).toContain(r.statusCode);
    }
    // History says who changed it: the name, then the device.
    const versions = (await call(h.alice.cookie, 'GET', `/api/docs/${key}/history`)).json()
      .versions as {
      device: string;
    }[];
    expect(versions[0]!.device).toContain('Ben');
  });

  it('stopping the share takes the diary away at once; a photo the diary still uses stays readable to those who can see the diary', async () => {
    const h = await household();
    await share(h, h.ben, 'edit');
    expect((await call(h.ben.cookie, 'GET', `/api/images/${h.photo}/thumb`)).statusCode).toBe(200);
    const gone = await call(
      h.alice.cookie,
      'DELETE',
      `/api/diaries/${h.diaryId}/shares/${h.ben.id}`,
    );
    expect(gone.json().shares).toEqual([]);
    expect((await call(h.ben.cookie, 'GET', '/api/diaries')).json().diaries).toHaveLength(0);
    expect(
      (await call(h.ben.cookie, 'GET', `/api/docs/diary:${h.diaryId}:week:1`)).statusCode,
    ).toBe(404);
    expect((await call(h.ben.cookie, 'GET', `/api/images/${h.photo}/thumb`)).statusCode).toBe(404);
  });

  it('a person can leave a diary shared with them, and nobody else’s share', async () => {
    const h = await household();
    await share(h, h.ben, 'view');
    await share(h, h.anna, 'view');
    expect(
      (await call(h.ben.cookie, 'DELETE', `/api/diaries/${h.diaryId}/shares/${h.anna.id}`))
        .statusCode,
    ).toBe(403);
    expect(
      (await call(h.ben.cookie, 'DELETE', `/api/diaries/${h.diaryId}/shares/${h.ben.id}`))
        .statusCode,
    ).toBe(200);
    expect((await call(h.ben.cookie, 'GET', '/api/diaries')).json().diaries).toHaveLength(0);
    expect((await call(h.anna.cookie, 'GET', '/api/diaries')).json().diaries).toHaveLength(1);
  });

  it('a copy someone makes of a shared diary is theirs alone', async () => {
    const h = await household();
    await share(h, h.ben, 'view');
    const copy = await call(h.ben.cookie, 'POST', `/api/diaries/${h.diaryId}/duplicate`, {
      year: 2028,
    });
    expect(copy.statusCode).toBe(201);
    const id = copy.json().id as string;
    expect(copy.json().ownerId).not.toBeNull();
    expect((await call(h.ben.cookie, 'GET', '/api/diaries')).json().diaries).toHaveLength(2);
    expect((await call(h.alice.cookie, 'GET', `/api/diaries/${id}/docs`)).statusCode).toBe(404);
  });

  it('the owner’s bin and Bring back are the owner’s only', async () => {
    const h = await household();
    await share(h, h.ben, 'edit');
    expect((await call(h.alice.cookie, 'DELETE', `/api/diaries/${h.diaryId}`)).statusCode).toBe(
      200,
    );
    expect((await call(h.ben.cookie, 'GET', '/api/diaries?bin=1')).json().bin).toHaveLength(0);
    expect((await call(h.alice.cookie, 'GET', '/api/diaries?bin=1')).json().bin).toHaveLength(1);
    expect((await call(h.ben.cookie, 'POST', `/api/diaries/${h.diaryId}/restore`)).statusCode).toBe(
      403,
    );
    expect(
      (await call(h.alice.cookie, 'POST', `/api/diaries/${h.diaryId}/restore`)).statusCode,
    ).toBe(200);
  });
});

describe('the Unclaimed screen: what was there before accounts', () => {
  it('only the admin sees it, and handing it over gives the diaries and photos to one person', async () => {
    const admin = await setUpAdmin(app, OLD);
    const alice = await addPerson(admin, 'Alice');
    // Diaries and photos made before accounts have no owner.
    store.db
      .prepare(
        "INSERT INTO diaries (id, year, orientation, title, theme_id, created_at) VALUES ('d_old1', 2027, 'portrait', 'Hers', 'classic', '2026-11-01')",
      )
      .run();
    store.db
      .prepare(
        "INSERT INTO images (id, original_name, width, height, megapixels, bytes, created_at) VALUES ('i_00000000000000000001', 'x.jpg', 10, 10, 0.0001, 1, '2026-11-01')",
      )
      .run();
    expect((await call(alice.cookie, 'GET', '/api/diaries')).json().diaries).toHaveLength(0);
    expect((await call(alice.cookie, 'GET', '/api/admin/unclaimed')).statusCode).toBe(403);
    expect((await call(admin, 'GET', '/api/admin/unclaimed')).json()).toEqual({
      diaries: [{ id: 'd_old1', title: 'Hers', year: 2027 }],
      photos: 1,
      lists: 0,
    });
    expect(
      (
        await call(alice.cookie, 'POST', '/api/admin/unclaimed/hand-over', {
          accountId: alice.id,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await call(admin, 'POST', '/api/admin/unclaimed/hand-over', { accountId: 'a_nobody' }))
        .statusCode,
    ).toBe(404);
    const done = await call(admin, 'POST', '/api/admin/unclaimed/hand-over', {
      accountId: alice.id,
    });
    expect(done.json()).toEqual({ diaries: 1, photos: 1, lists: 0 });
    expect((await call(alice.cookie, 'GET', '/api/diaries')).json().diaries).toHaveLength(1);
    expect((await call(alice.cookie, 'GET', '/api/images')).json().items).toHaveLength(1);
    expect((await call(admin, 'GET', '/api/admin/unclaimed')).json()).toEqual({
      diaries: [],
      photos: 0,
      lists: 0,
    });
    // Handing over again changes nothing.
    expect(
      (await call(admin, 'POST', '/api/admin/unclaimed/hand-over', { accountId: alice.id })).json(),
    ).toEqual({
      diaries: 0,
      photos: 0,
      lists: 0,
    });
  });
});

describe('who can be shared with', () => {
  it('lists the other people who can sign in, by name only', async () => {
    const h = await household();
    const people = (await call(h.alice.cookie, 'GET', '/api/people')).json().people as {
      id: string;
      name: string;
    }[];
    expect(people.map((p) => p.name).sort()).toEqual(['Anna', 'Ben']);
    expect(Object.keys(people[0]!).sort()).toEqual(['id', 'name']);
  });
});

describe('upgrading from 0.3.0 (G-27)', () => {
  it('leaves every diary and photo unclaimed, for the admin to hand over', () => {
    const own = path.join(dir, 'upgrade');
    fs.mkdirSync(own);
    const copy = path.join(own, 'diary.db');
    fs.copyFileSync(path.resolve(import.meta.dirname, 'fixtures/releases/0.3.0.db'), copy);
    const db = openDatabase({ dataDir: own, appVersion: 'test' });
    const diaries = (db.prepare('SELECT COUNT(*) AS n FROM diaries').get() as { n: number }).n;
    expect(diaries).toBeGreaterThan(0);
    expect(
      (
        db.prepare('SELECT COUNT(*) AS n FROM diaries WHERE owner_id IS NULL').get() as {
          n: number;
        }
      ).n,
    ).toBe(diaries);
    expect(
      (
        db.prepare('SELECT COUNT(*) AS n FROM images WHERE owner_id IS NOT NULL').get() as {
          n: number;
        }
      ).n,
    ).toBe(0);
    db.close();
  });
});

describe('review fixes', () => {
  it('purges a shared diary from the bin without failing', async () => {
    const { purgeBinnedDiaries } = await import('../src/db/diaries.js');
    const h = await household();
    await share(h, h.ben, 'view');
    await call(h.alice.cookie, 'DELETE', `/api/diaries/${h.diaryId}`);
    const later = new Date(Date.now() + 31 * 86400_000);
    expect(purgeBinnedDiaries(store.db, later)).toEqual([h.diaryId]);
    expect(store.db.prepare('SELECT COUNT(*) FROM diary_shares').pluck().get()).toBe(0);
  });

  it('hands over only the photos of the diaries named, and never offers the admin as a person', async () => {
    const h = await household();
    store.db.prepare('UPDATE diaries SET owner_id = NULL').run();
    store.db.prepare('UPDATE images SET owner_id = NULL').run();
    const other = `i_${'0'.repeat(20)}`;
    store.db
      .prepare(
        'INSERT INTO images (id, original_name, width, height, megapixels, bytes, created_at) VALUES (?, ?, 1, 1, 0, 1, ?)',
      )
      .run(other, 'loose.jpg', new Date().toISOString());
    const r = await call(h.admin, 'POST', '/api/admin/unclaimed/hand-over', {
      accountId: h.ben.id,
      diaryIds: [h.diaryId],
    });
    expect(r.json()).toMatchObject({ diaries: 1, photos: 1 });
    expect(
      store.db.prepare('SELECT owner_id FROM images WHERE id = ?').pluck().get(other),
    ).toBeNull();
    const names = (await call(h.ben.cookie, 'GET', '/api/people'))
      .json()
      .people.map((p: { name: string }) => p.name);
    expect(names).not.toContain('Admin');
  });
});
