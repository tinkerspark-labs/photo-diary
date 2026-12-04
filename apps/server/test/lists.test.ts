import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { DbStore } from '../src/db/store.js';
import { openDatabase } from '../src/db/open.js';
import { effectiveLists } from '../src/db/lists.js';
import { loadDiaryDoc } from '../src/db/loadDoc.js';
import { makeP3Jpeg } from '../src/images/fixtures.js';
import { makeDatabaseAtVersion } from '../src/dev/sampleDb.js';
import { setUpAdmin, signInAs } from './signin.js';

const OLD = 'the old shared password';
let dir: string;
let app: FastifyInstance;
let store: DbStore;

beforeEach(async () => {
  process.env.NODE_ENV = 'test';
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-lists-'));
  store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
  app = await buildApp({ store, password: OLD, secret: 'k'.repeat(40), dataDir: dir });
});
afterEach(async () => {
  await app.close();
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

type Verb = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
const call = (cookie: string, method: Verb, url: string, payload?: unknown, rev?: number) =>
  app.inject({
    method,
    url,
    payload: payload as object,
    headers:
      method === 'PUT' && url.startsWith('/api/docs/')
        ? { cookie, 'if-match': String(rev ?? 0) }
        : { cookie },
  });
let n = 0;
const ip = () => `10.3.${Math.floor(++n / 250)}.${n % 250}`;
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
const mk = async (cookie: string, kind: string, name = 'L') =>
  (await call(cookie, 'POST', '/api/lists', { kind, name })).json().id as string;
const diary = async (cookie: string) =>
  (
    await call(cookie, 'POST', '/api/diaries', { year: 2027, orientation: 'portrait', title: 'D' })
  ).json().id as string;

async function household() {
  const admin = await setUpAdmin(app, OLD);
  return {
    admin,
    alice: await addPerson(admin, 'Alice'),
    ben: await addPerson(admin, 'Ben'),
    anna: await addPerson(admin, 'Anna'),
  };
}

describe('lists', () => {
  it('belong to the person who made them; a stranger is told they are not there', async () => {
    const h = await household();
    const id = await mk(h.alice.cookie, 'birthdays', '  Family   birthdays ');
    expect((await call(h.alice.cookie, 'GET', '/api/lists')).json().lists).toMatchObject([
      { id, name: 'Family birthdays', role: 'owner', kind: 'birthdays' },
    ]);
    expect((await call(h.ben.cookie, 'GET', '/api/lists')).json().lists).toEqual([]);
    const key = `/api/docs/list:${id}`;
    for (const [verb, url, body] of [
      ['GET', key],
      ['PUT', key, { data: { items: [] } }],
      ['GET', `${key}/history`],
      ['PATCH', `/api/lists/${id}`, { name: 'x' }],
      ['DELETE', `/api/lists/${id}`],
      ['GET', `/api/lists/${id}/shares`],
      ['PUT', `/api/lists/${id}/shares/${h.anna.id}`, { role: 'view' }],
    ] as [Verb, string, unknown?][])
      expect((await call(h.ben.cookie, verb, url, body)).statusCode, `${verb} ${url}`).toBe(404);
    expect(
      (await call(h.alice.cookie, 'POST', '/api/lists', { kind: 'x', name: 'a' })).statusCode,
    ).toBe(400);
    expect(
      (await call(h.alice.cookie, 'POST', '/api/lists', { kind: 'schools', name: ' ' })).statusCode,
    ).toBe(400);
  });

  it('can be shared to look at or to edit, and both people see each other’s changes', async () => {
    const h = await household();
    const id = await mk(h.alice.cookie, 'birthdays');
    const key = `/api/docs/list:${id}`;
    const put = await call(h.alice.cookie, 'PUT', key, {
      data: { items: [{ id: 'b1', name: 'Anna', month: 1, day: 4 }] },
    });
    expect(put.statusCode).toBe(200);
    await call(h.alice.cookie, 'PUT', `/api/lists/${id}/shares/${h.ben.id}`, { role: 'view' });
    expect((await call(h.ben.cookie, 'GET', key)).json().data.items).toHaveLength(1);
    expect((await call(h.ben.cookie, 'PUT', key, { data: { items: [] } }, 1)).statusCode).toBe(403);
    await call(h.alice.cookie, 'PUT', `/api/lists/${id}/shares/${h.ben.id}`, { role: 'edit' });
    const added = await call(
      h.ben.cookie,
      'PUT',
      key,
      {
        data: {
          items: [
            { id: 'b1', name: 'Anna', month: 1, day: 4 },
            { id: 'b2', name: 'Nan', month: 8, day: 2 },
          ],
        },
      },
      1,
    );
    expect(added.statusCode).toBe(200);
    expect((await call(h.alice.cookie, 'GET', key)).json().data.items).toHaveLength(2);
    // A stale save is still a 409, never a silent merge (DD-06).
    expect((await call(h.alice.cookie, 'PUT', key, { data: { items: [] } }, 1)).statusCode).toBe(
      409,
    );
    // She can stop seeing it herself; only he can rename or delete it. A mis-shaped list is refused.
    expect((await call(h.ben.cookie, 'PATCH', `/api/lists/${id}`, { name: 'x' })).statusCode).toBe(
      404,
    );
    expect(
      (await call(h.alice.cookie, 'PUT', key, { data: { calendars: [] } }, 2)).statusCode,
    ).toBe(422);
    await call(h.ben.cookie, 'DELETE', `/api/lists/${id}/shares/${h.ben.id}`);
    expect((await call(h.ben.cookie, 'GET', key)).statusCode).toBe(404);
    // The admin can't be chosen; nor can you share with yourself.
    const adminId = store.db
      .prepare('SELECT id FROM accounts WHERE is_admin = 1')
      .pluck()
      .get() as string;
    for (const who of [adminId, h.alice.id])
      expect(
        (await call(h.alice.cookie, 'PUT', `/api/lists/${id}/shares/${who}`, { role: 'view' }))
          .statusCode,
      ).toBe(400);
  });

  it('are ticked per diary: all of the owner’s by default, only the ticked ones once chosen', async () => {
    const h = await household();
    const d = await diary(h.alice.cookie);
    const a = await mk(h.alice.cookie, 'birthdays', 'A');
    const b = await mk(h.alice.cookie, 'birthdays', 'B');
    await call(h.alice.cookie, 'PUT', `/api/docs/list:${a}`, {
      data: { items: [{ id: 'x', name: 'Ann', month: 3, day: 3 }] },
    });
    await call(h.alice.cookie, 'PUT', `/api/docs/list:${b}`, {
      data: { items: [{ id: 'y', name: 'Bob', month: 4, day: 4 }] },
    });
    const names = () => loadDiaryDoc(store.db, d)!.birthdays.map((x) => x.name);
    expect(names()).toEqual(['Ann', 'Bob']);
    const docs = (await call(h.alice.cookie, 'GET', `/api/diaries/${d}/docs`)).json();
    expect(docs.lists.birthdays).toHaveLength(3); // the "Birthdays" list made with the first diary, then A and B
    expect(docs.lists.birthdays.slice(1)).toEqual([a, b]);
    expect(
      docs.listInfo
        .filter((l: { kind: string }) => l.kind === 'birthdays')
        .map((l: { name: string }) => l.name),
    ).toEqual(['Birthdays', 'A', 'B']);
    // Choosing one list shows only that one.
    const s = await call(h.alice.cookie, 'PUT', `/api/docs/diary:${d}:settings`, {
      data: { title: 'D', birthdayListIds: [b] },
    });
    expect(s.statusCode).toBe(200);
    expect(names()).toEqual(['Bob']);
    // A list she can't read can't be ticked, and no more than 3 school lists.
    const hers = await mk(h.ben.cookie, 'birthdays');
    expect(
      (
        await call(
          h.alice.cookie,
          'PUT',
          `/api/docs/diary:${d}:settings`,
          { data: { title: 'D', birthdayListIds: [hers] } },
          1,
        )
      ).statusCode,
    ).toBe(422);
    const four = await Promise.all([1, 2, 3, 4].map(() => mk(h.alice.cookie, 'schools')));
    expect(
      (
        await call(
          h.alice.cookie,
          'PUT',
          `/api/docs/diary:${d}:settings`,
          { data: { title: 'D', schoolListIds: four } },
          1,
        )
      ).statusCode,
    ).toBe(422);
  });

  it('let someone looking at a shared diary see the lists it shows, and the photos on them', async () => {
    const h = await household();
    const d = await diary(h.alice.cookie);
    const list = await mk(h.alice.cookie, 'birthdays');
    const photo = await upload(h.alice.cookie);
    await call(h.alice.cookie, 'PUT', `/api/docs/list:${list}`, {
      data: {
        items: [
          {
            id: 'x',
            name: 'Ann',
            month: 3,
            day: 3,
            photo: { imageId: photo, shape: 'round', focus: { x: 50, y: 50 } },
          },
        ],
      },
    });
    const thumb = async (c: string) =>
      (await call(c, 'GET', `/api/images/${photo}/thumb`)).statusCode;
    // Unrelated people can't see the photo; the list's editor can; so can a person who looks at a diary showing it.
    store.db.prepare('UPDATE images SET owner_id = NULL WHERE id = ?').run(photo);
    expect(await thumb(h.ben.cookie)).toBe(404);
    await call(h.alice.cookie, 'PUT', `/api/diaries/${d}/shares/${h.ben.id}`, { role: 'view' });
    expect(await thumb(h.ben.cookie)).toBe(200);
    const benDocs = (await call(h.ben.cookie, 'GET', `/api/diaries/${d}/docs`)).json();
    expect(benDocs.docs.map((x: { key: string }) => x.key)).toContain(`list:${list}`);
    expect(benDocs.listInfo[0]).toMatchObject({ canEdit: false, ownerName: 'Alice' });
    expect(await thumb(h.anna.cookie)).toBe(404);
    await call(h.alice.cookie, 'PUT', `/api/lists/${list}/shares/${h.anna.id}`, { role: 'view' });
    expect(await thumb(h.anna.cookie)).toBe(200);
  });

  it('go to the person the admin hands the unclaimed diaries to, and deleting one leaves diaries working', async () => {
    const h = await household();
    // What the migration leaves: a diary and a list that nobody owns.
    const d = await diary(h.alice.cookie);
    store.db.prepare('UPDATE diaries SET owner_id = NULL WHERE id = ?').run(d);
    const lid = await mk(h.alice.cookie, 'birthdays');
    store.db.prepare('UPDATE lists SET owner_id = NULL WHERE id = ?').run(lid);
    expect((await call(h.admin, 'GET', '/api/admin/unclaimed')).json()).toMatchObject({ lists: 1 });
    const done = await call(h.admin, 'POST', '/api/admin/unclaimed/hand-over', {
      accountId: h.ben.id,
      diaryIds: [d],
    });
    expect(done.json()).toMatchObject({ diaries: 1, lists: 1 });
    expect((await call(h.ben.cookie, 'GET', '/api/lists')).json().lists).toHaveLength(1);
    expect((await call(h.ben.cookie, 'DELETE', `/api/lists/${lid}`)).statusCode).toBe(200);
    expect(loadDiaryDoc(store.db, d)!.birthdays).toEqual([]);
    expect((await call(h.ben.cookie, 'GET', `/api/diaries/${d}/docs`)).statusCode).toBe(200);
  });
});

describe('review fixes', () => {
  it('won’t delete a list somebody else uses, and a copy of a diary doesn’t carry lists its maker can only see through that diary', async () => {
    const h = await household();
    const d = await diary(h.alice.cookie);
    const list = await mk(h.alice.cookie, 'birthdays', 'Family');
    await call(h.alice.cookie, 'PUT', `/api/lists/${list}/shares/${h.ben.id}`, { role: 'view' });
    expect((await call(h.alice.cookie, 'DELETE', `/api/lists/${list}`)).statusCode).toBe(409);
    await call(h.alice.cookie, 'DELETE', `/api/lists/${list}/shares/${h.ben.id}`);
    // Ben looks at Alice's diary, which shows his list; her copy must not keep reading it once the share is withdrawn.
    await call(h.alice.cookie, 'PUT', `/api/diaries/${d}/shares/${h.ben.id}`, { role: 'view' });
    await call(h.alice.cookie, 'PUT', `/api/docs/diary:${d}:settings`, {
      data: { title: 'D', birthdayListIds: [list] },
    });
    // A diary of Alice's own showing it doesn't stop him deleting it (see the other test for another person's diary).
    const copy = (
      await call(h.ben.cookie, 'POST', `/api/diaries/${d}/duplicate`, { year: 2028 })
    ).json().id as string;
    const s = (await call(h.ben.cookie, 'GET', `/api/docs/diary:${copy}:settings`)).json().data;
    expect(s.birthdayListIds).toEqual([]);
    await call(h.alice.cookie, 'DELETE', `/api/diaries/${d}/shares/${h.ben.id}`);
    expect((await call(h.ben.cookie, 'GET', `/api/docs/list:${list}`)).statusCode).toBe(404);
  });

  it('gives the lists to the one person who owns the diaries when it upgrades a database that was already handed over', () => {
    const old = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-sole-'));
    const raw = makeDatabaseAtVersion(path.join(old, 'diary.db'), 5);
    raw
      .prepare(
        "INSERT INTO accounts (id, name, password_hash, is_admin, must_change_password, created_at) VALUES ('a_1', 'Ben', 'x', 0, 0, '2026-11-15')",
      )
      .run();
    raw.prepare("UPDATE diaries SET owner_id = 'a_1'").run();
    raw.close();
    const db = openDatabase({ dataDir: old, appVersion: 'test' });
    expect(db.prepare('SELECT owner_id FROM lists').pluck().all()).toEqual(['a_1']);
    expect(effectiveLists(db, 'd_sample').birthdays).toHaveLength(1);
    db.close();
    fs.rmSync(old, { recursive: true, force: true });
  });
});

describe('upgrading a database from before lists (G-27)', () => {
  it('folds the shared birthdays and the yearly school calendars into one list each, keeping history and photo references', () => {
    const old = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-fold-'));
    const raw = makeDatabaseAtVersion(path.join(old, 'diary.db'), 5);
    const cal = (year: number) =>
      JSON.stringify({ calendars: [{ id: `c${year}`, year, name: 'ACT' }] });
    const ins = raw.prepare(
      "INSERT INTO docs (key, diary_id, rev, data, seq, updated_at) VALUES (?, NULL, 1, ?, ?, '2026-11-15T00:00:00.000Z')",
    );
    ins.run('schoolCalendars:2027', cal(2027), 90);
    ins.run('schoolCalendars:2028', cal(2028), 91);
    raw
      .prepare(
        "INSERT INTO revisions (doc_key, rev, data, saved_at) VALUES ('schoolCalendars:2027', 1, ?, 'x')",
      )
      .run(cal(2027));
    raw
      .prepare("INSERT OR IGNORE INTO image_refs (image_id, doc_key) VALUES ('img_c', 'birthdays')")
      .run();
    raw.close();
    const db = openDatabase({ dataDir: old, appVersion: 'test' });
    const lists = db.prepare('SELECT id, kind, name, owner_id FROM lists ORDER BY kind').all() as {
      id: string;
      kind: string;
      name: string;
      owner_id: string | null;
    }[];
    expect(lists.map((l) => [l.kind, l.name, l.owner_id])).toEqual([
      ['birthdays', 'Birthdays', null],
      ['schools', 'School calendars', null],
    ]);
    const [b, sch] = lists;
    // Birthdays: same document, new name; its history and the photo it uses went with it.
    expect(db.prepare("SELECT COUNT(*) FROM docs WHERE key IN ('birthdays')").pluck().get()).toBe(
      0,
    );
    expect(
      db.prepare('SELECT COUNT(*) FROM revisions WHERE doc_key = ?').pluck().get(`list:${b!.id}`),
    ).toBeGreaterThan(0);
    expect(
      db.prepare('SELECT image_id FROM image_refs WHERE doc_key = ?').pluck().all(`list:${b!.id}`),
    ).toEqual(['img_c']);
    // Schools: both years in one document.
    const merged = JSON.parse(
      db.prepare('SELECT data FROM docs WHERE key = ?').pluck().get(`list:${sch!.id}`) as string,
    ) as { calendars: { year: number }[] };
    expect(merged.calendars.map((c) => c.year)).toEqual([2027, 2028]);
    expect(
      db.prepare("SELECT COUNT(*) FROM docs WHERE key LIKE 'schoolCalendars:%'").pluck().get(),
    ).toBe(0);
    // The diary that was there shows both lists once it has an owner... and, unowned, shows the unowned lists.
    expect(effectiveLists(db, 'd_sample')).toEqual({ birthdays: [b!.id], schools: [sch!.id] });
    db.close();
    fs.rmSync(old, { recursive: true, force: true });
  });
});
