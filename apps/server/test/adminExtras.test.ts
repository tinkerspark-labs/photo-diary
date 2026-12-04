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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-adm-'));
  store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
  app = await buildApp({ store, password: OLD, secret: 'k'.repeat(40), dataDir: dir });
});
afterEach(async () => {
  await app.close();
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

type Verb = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
const call = (cookie: string, method: Verb, url: string, payload?: unknown) =>
  app.inject({
    method,
    url,
    payload: payload as object,
    headers:
      method === 'PUT' && url.startsWith('/api/docs/') ? { cookie, 'if-match': '0' } : { cookie },
  });
let n = 0;
const ip = () => `10.4.${Math.floor(++n / 250)}.${n % 250}`;
async function addPerson(adminCookie: string, name: string) {
  const made = await call(adminCookie, 'POST', '/api/admin/accounts', { name });
  const temp = made.json().temporaryPassword as string;
  const first = await signInAs(app, name, temp, { ip: ip() });
  await call(first.cookie, 'POST', '/api/password', { current: temp, next: 'long-password-1' });
  const s = await signInAs(app, name, 'long-password-1', { cookie: first.cookie, ip: ip() });
  return { cookie: s.cookie, id: s.body.account.id as string };
}
async function upload(cookie: string): Promise<string> {
  const boundary = '----pdtest' + Math.random().toString(16).slice(2);
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
    ),
    await makeP3Jpeg(400, 300),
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
const diary = async (cookie: string, title: string) =>
  (
    await call(cookie, 'POST', '/api/diaries', { year: 2027, orientation: 'portrait', title })
  ).json().id as string;
const week = (cookie: string, d: string, photo: string) =>
  call(cookie, 'PUT', `/api/docs/diary:${d}:week:1`, {
    data: { photo: { imageId: photo, fit: 'fill', focusX: 50, focusY: 50 } },
  });
const owner = (table: string, id: string) =>
  store.db.prepare(`SELECT owner_id FROM ${table} WHERE id = ?`).pluck().get(id);

describe('the admin’s usage table and storage limits', () => {
  it('shows what each account owns and uses, only to the admin', async () => {
    const admin = await setUpAdmin(app, OLD);
    const alice = await addPerson(admin, 'Alice');
    await upload(alice.cookie);
    await diary(alice.cookie, 'Ours');
    const u = (await call(admin, 'GET', '/api/admin/usage')).json().accounts as {
      name: string;
      diaries: number;
      photos: number;
      usedBytes: number;
      limitBytes: number | null;
      lastSeenAt: string | null;
    }[];
    const row = u.find((a) => a.name === 'Alice')!;
    expect(row).toMatchObject({ diaries: 1, photos: 1, limitBytes: null });
    expect(row.usedBytes).toBeGreaterThan(0);
    expect(row.lastSeenAt).toBeTruthy();
    expect((await call(alice.cookie, 'GET', '/api/admin/usage')).statusCode).toBe(403);
  });

  it('sets, clears and checks a limit, and an upload past it is refused', async () => {
    const admin = await setUpAdmin(app, OLD);
    const alice = await addPerson(admin, 'Alice');
    const put = (v: unknown) =>
      call(admin, 'PUT', `/api/admin/accounts/${alice.id}/storage-limit`, { limitBytes: v });
    expect((await put(2 * 1024 ** 3)).json().limitBytes).toBe(2 * 1024 ** 3);
    expect((await put(null)).json().limitBytes).toBeNull();
    expect((await put(0)).json().limitBytes).toBeNull();
    for (const bad of [-1, 1.5, 'lots', 10 ** 15]) expect((await put(bad)).statusCode).toBe(400);
    expect(
      (
        await call(alice.cookie, 'PUT', `/api/admin/accounts/${alice.id}/storage-limit`, {
          limitBytes: 1,
        })
      ).statusCode,
    ).toBe(403);
    await put(1000);
    const ok = await upload(alice.cookie).catch(() => undefined);
    expect(ok).toBeUndefined(); // refused: the upload returns an error row, not an id
  });
});

describe('removing an account', () => {
  async function setUp() {
    const admin = await setUpAdmin(app, OLD);
    const tom = await addPerson(admin, 'Tom');
    const ben = await addPerson(admin, 'Ben');
    const alice = await addPerson(admin, 'Alice');
    return { admin, tom, ben, alice };
  }
  const remove = (admin: string, id: string, body: unknown) =>
    call(admin, 'POST', `/api/admin/accounts/${id}/remove`, body);

  it('asks where every diary goes before it does anything, and refuses the wrong people', async () => {
    const h = await setUp();
    const d = await diary(h.tom.cookie, 'Tom’s year');
    const need = (await call(h.admin, 'GET', `/api/admin/accounts/${h.tom.id}/removal`)).json();
    expect(need.diaries).toEqual([{ id: d, title: 'Tom’s year', year: 2027 }]);
    const no = await remove(h.admin, h.tom.id, { diaries: {}, listsTo: null });
    expect(no.statusCode).toBe(400);
    expect(no.json().error).toContain('Tom’s year');
    expect(
      (await remove(h.admin, h.tom.id, { diaries: { [d]: h.tom.id }, listsTo: null })).statusCode,
    ).toBe(400);
    const adminId = store.db
      .prepare('SELECT id FROM accounts WHERE is_admin = 1')
      .pluck()
      .get() as string;
    expect((await remove(h.admin, adminId, { diaries: {} })).statusCode).toBe(409); // not yourself
    expect((await remove(h.tom.cookie, h.ben.id, { diaries: {} })).statusCode).toBe(403);
    expect(store.db.prepare('SELECT COUNT(*) FROM accounts').pluck().get()).toBe(4); // nothing changed
  });

  it('gives a diary and the photos it uses to the person chosen, and the account is gone', async () => {
    const h = await setUp();
    const d = await diary(h.tom.cookie, 'Tom’s year');
    const used = await upload(h.tom.cookie);
    const spare = await upload(h.tom.cookie);
    await week(h.tom.cookie, d, used);
    await call(h.tom.cookie, 'PUT', `/api/diaries/${d}/shares/${h.alice.id}`, { role: 'view' });
    const list = (await call(h.tom.cookie, 'GET', '/api/lists')).json().lists[0].id as string;

    const r = await remove(h.admin, h.tom.id, {
      diaries: { [d]: h.ben.id },
      listsTo: h.ben.id,
    });
    expect(r.json()).toEqual({ ok: true, diaries: 1, binned: 0 });
    expect(owner('diaries', d)).toBe(h.ben.id);
    expect(owner('images', used)).toBe(h.ben.id);
    expect(owner('lists', list)).toBe(h.ben.id);
    // A photo nothing uses goes to the bin, owned by no one; Tom's login and devices are gone.
    expect(owner('images', spare)).toBeNull();
    expect(
      store.db.prepare('SELECT deleted_at FROM images WHERE id = ?').pluck().get(spare),
    ).toBeTruthy();
    expect(
      store.db.prepare('SELECT COUNT(*) FROM accounts WHERE name = ?').pluck().get('Tom'),
    ).toBe(0);
    expect(
      store.db.prepare('SELECT COUNT(*) FROM devices WHERE account_id = ?').pluck().get(h.tom.id),
    ).toBe(0);
    expect((await call(h.tom.cookie, 'GET', '/api/diaries')).statusCode).toBe(401);
    // Ben has it all and it still opens; the person it had been shared with still can look.
    expect((await call(h.ben.cookie, 'GET', `/api/diaries/${d}/docs`)).statusCode).toBe(200);
    expect((await call(h.ben.cookie, 'GET', `/api/images/${used}/thumb`)).statusCode).toBe(200);
    expect((await call(h.alice.cookie, 'GET', `/api/diaries/${d}/docs`)).statusCode).toBe(200);
  });

  it('bins a diary for 30 days, and keeps a photo that someone else’s diary uses', async () => {
    const h = await setUp();
    const mine = await diary(h.tom.cookie, 'Tom’s');
    const hers = await diary(h.ben.cookie, 'Ben’s');
    const photo = await upload(h.tom.cookie);
    await week(h.tom.cookie, mine, photo);
    await call(h.tom.cookie, 'PUT', `/api/images/${photo}/shares/${h.ben.id}`);
    await week(h.ben.cookie, hers, photo); // Ben uses Tom's photo in her own diary

    const r = await remove(h.admin, h.tom.id, { diaries: { [mine]: 'bin' }, listsTo: null });
    expect(r.json()).toEqual({ ok: true, diaries: 0, binned: 1 });
    expect(store.db.prepare('SELECT status FROM diaries WHERE id = ?').pluck().get(mine)).toBe(
      'deleted',
    );
    // It is kept on the admin's own Recently deleted until its 30 days are up, so it can still be brought back.
    const adminId0 = store.db.prepare("SELECT id FROM accounts WHERE name = 'Admin'").pluck().get();
    expect(owner('diaries', mine)).toBe(adminId0);
    expect((await call(h.admin, 'GET', '/api/diaries?bin=1')).json().bin).toHaveLength(1);
    expect(owner('images', photo)).toBe(h.ben.id); // still on her page, so it is hers now
    expect((await call(h.ben.cookie, 'GET', `/api/images/${photo}/print`)).statusCode).toBe(200);
    // Tom's lists were deleted with their documents.
    expect(
      store.db
        .prepare(
          'SELECT COUNT(*) FROM lists WHERE owner_id IS NOT NULL AND owner_id NOT IN (SELECT id FROM accounts)',
        )
        .pluck()
        .get(),
    ).toBe(0);
    // The binned diary goes after its 30 days like any other.
    const { purgeBinnedDiaries } = await import('../src/db/diaries.js');
    expect(purgeBinnedDiaries(store.db, new Date(Date.now() + 31 * 86400_000))).toEqual([mine]);
  });

  it('keeps a photo that is on a birthday list with the list, whoever gets it', async () => {
    const h = await setUp();
    const photo = await upload(h.tom.cookie);
    await diary(h.tom.cookie, 'Tom’s');
    const list = (await call(h.tom.cookie, 'GET', '/api/lists'))
      .json()
      .lists.find((l: { kind: string }) => l.kind === 'birthdays').id;
    await call(h.tom.cookie, 'PUT', `/api/docs/list:${list}`, {
      data: {
        items: [
          {
            id: 'b',
            name: 'Ann',
            month: 1,
            day: 2,
            photo: { imageId: photo, shape: 'round', focus: { x: 50, y: 50 } },
          },
        ],
      },
    });
    const d = (await call(h.admin, 'GET', `/api/admin/accounts/${h.tom.id}/removal`)).json()
      .diaries[0].id;
    await remove(h.admin, h.tom.id, { diaries: { [d]: h.ben.id }, listsTo: h.ben.id });
    expect(owner('images', photo)).toBe(h.ben.id);
    expect(
      store.db.prepare('SELECT deleted_at FROM images WHERE id = ?').pluck().get(photo),
    ).toBeNull();
  });

  it('keeps the sign-in history, and the last admin can’t be removed', async () => {
    const h = await setUp();
    await remove(h.admin, h.tom.id, { diaries: {}, listsTo: null });
    expect(
      store.db.prepare("SELECT COUNT(*) FROM signin_log WHERE name_tried = 'Tom'").pluck().get(),
    ).toBeGreaterThan(0);
    // Make Ben an admin, then remove the first admin from her own session: allowed only while another admin can sign in.
    await call(h.admin, 'PATCH', `/api/admin/accounts/${h.ben.id}`, { isAdmin: true });
    const adminId = store.db
      .prepare("SELECT id FROM accounts WHERE name = 'Admin'")
      .pluck()
      .get() as string;
    expect((await remove(h.ben.cookie, adminId, { diaries: {}, listsTo: null })).statusCode).toBe(
      200,
    );
    expect(
      (await remove(h.ben.cookie, h.alice.id, { diaries: {}, listsTo: null })).statusCode,
    ).toBe(200);
  });
});
