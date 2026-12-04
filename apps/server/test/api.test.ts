import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/auth.js';
import { buildApp } from '../src/app.js';
import { ADMIN_NAME, ADMIN_PASSWORD, setUpAdmin } from './signin.js';
import { openDatabase } from '../src/db/open.js';
import { DbStore } from '../src/db/store.js';
import { makeP3Jpeg, PATCHES } from '../src/images/fixtures.js';
import { HEIC_MESSAGE } from '../src/images/ingest.js';

const PASSWORD = 'correct horse battery';
let dir: string;
let app: FastifyInstance;
let store: DbStore;
let clock = Date.parse('2026-12-01T09:00:00Z');

beforeEach(async () => {
  process.env.NODE_ENV = 'test';
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-api-'));
  store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
  clock = Date.parse('2026-12-01T09:00:00Z');
  app = await buildApp({
    store,
    password: PASSWORD,
    secret: 'x'.repeat(40),
    dataDir: dir,
    now: () => clock,
  });
  await setUpAdmin(app, PASSWORD);
});
afterEach(async () => {
  await app.close();
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function login(password = ADMIN_PASSWORD, ip?: string, name = ADMIN_NAME) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/login',
    payload: { name, password },
    remoteAddress: ip,
  });
  const c = res.cookies.find((x) => x.name === 'pd_session');
  return { res, cookie: c ? `pd_session=${c.value}` : '' };
}
async function session() {
  return (await login()).cookie;
}
/** Makes a list and returns the key its document is saved under. */
const mkList = async (cookie: string, kind: 'birthdays' | 'schools' = 'birthdays') =>
  `list:${((await call(cookie, 'POST', '/api/lists', { kind, name: 'Test list' })).json() as { id: string }).id}`;
const call = (
  cookie: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: unknown,
  headers: Record<string, string> = {},
) => app.inject({ method, url, payload: payload as object, headers: { cookie, ...headers } });

describe('login (DD-04, G-14)', () => {
  it('the right password sets a signed, httpOnly, 180-day, non-Secure cookie', async () => {
    const { res } = await login();
    expect(res.statusCode).toBe(200);
    const c = res.cookies.find((x) => x.name === 'pd_session')!;
    expect(c.httpOnly).toBe(true);
    expect(c.sameSite).toBe('Lax');
    expect(c.secure).toBeFalsy();
    expect(c.maxAge).toBe(180 * 86400);
    expect(c.value).toContain('.'); // signed
  });
  it('a wrong password is refused, and sets no cookie', async () => {
    const { res, cookie } = await login('nope');
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe("That name or password isn't right.");
    expect(cookie).toBe('');
  });
  it('a tampered or unsigned cookie is rejected', async () => {
    const cookie = await session();
    expect((await call(cookie.slice(0, -2) + 'xx', 'GET', '/api/session')).statusCode).toBe(401);
    expect((await call('pd_session=' + String(clock), 'GET', '/api/session')).statusCode).toBe(401);
    expect((await call(cookie, 'GET', '/api/session')).statusCode).toBe(200);
  });
  it('a session lasts 180 days and then asks again', async () => {
    const cookie = await session();
    clock += 179 * 86400_000;
    expect((await call(cookie, 'GET', '/api/session')).statusCode).toBe(200);
    clock += 2 * 86400_000;
    expect((await call(cookie, 'GET', '/api/session')).statusCode).toBe(401);
  });
  it('the 6th try in a minute gets 429, and the minute passes', async () => {
    const limiter = new RateLimiter(5, 60_000, () => clock);
    await app.close();
    app = await buildApp({
      store,
      password: PASSWORD,
      secret: 'y'.repeat(40),
      dataDir: dir,
      now: () => clock,
      loginLimiter: limiter,
    });
    for (let i = 0; i < 5; i++)
      expect((await login('wrong', '10.0.0.5', 'nobody')).res.statusCode).toBe(401);
    const sixth = await login(ADMIN_PASSWORD, '10.0.0.5');
    expect(sixth.res.statusCode).toBe(429);
    expect(sixth.res.json().error).toBe('Too many tries. Wait a minute and try again.');
    expect((await login(ADMIN_PASSWORD, '10.0.0.6')).res.statusCode).toBe(200); // another address is separate
    clock += 61_000;
    expect((await login(ADMIN_PASSWORD, '10.0.0.5')).res.statusCode).toBe(200);
  });
  it('logging out clears the cookie', async () => {
    const res = await call(await session(), 'POST', '/api/logout');
    expect(res.cookies.find((c) => c.name === 'pd_session')!.value).toBe('');
  });
});

describe('every /api route needs the cookie except login (G-14)', () => {
  it('walks the route table, so a new route cannot be forgotten', async () => {
    const routes: { method: string; url: string }[] = [];
    // printRoutes lists methods per path; collect them through a fresh app so onRoute sees every route.
    const seen: { method: string | string[]; url: string }[] = [];
    const probe = (await import('fastify')).default();
    probe.addHook('onRoute', (r) => void seen.push({ method: r.method, url: r.url }));
    const { registerRoutes } = await import('../src/api/routes.js');
    const { registerImageRoutes } = await import('../src/api/images.js');
    const { registerAccountRoutes } = await import('../src/api/accounts.js');
    registerRoutes(probe, store);
    registerImageRoutes(probe, store, dir);
    registerAccountRoutes(probe, {
      store,
      bootstrapPassword: PASSWORD,
      limiter: new RateLimiter(5, 60_000, () => clock),
      now: () => clock,
      secret: 'x'.repeat(40),
    });
    for (const r of seen)
      for (const m of ([] as string[]).concat(r.method))
        if (m !== 'HEAD') routes.push({ method: m, url: r.url });
    expect(routes.length).toBeGreaterThan(15);
    for (const r of routes) {
      const url = r.url
        .replace(/:key/g, 'birthdays')
        .replace(/:size/g, 'thumb')
        .replace(/:year/g, '2027')
        .replace(/:rev/g, '1')
        .replace(/:id/g, 'x');
      if (['/api/login', '/api/setup', '/api/setup-state', '/api/forgot'].includes(url)) continue;
      const res = await app.inject({ method: r.method as 'GET', url });
      expect(res.statusCode, `${r.method} ${url}`).toBe(401);
    }
    await probe.close();
    for (const url of ['/api/session', '/api/logout', '/api/nothing-here']) {
      expect(
        (await app.inject({ method: url === '/api/logout' ? 'POST' : 'GET', url })).statusCode,
        url,
      ).toBe(401);
    }
    expect((await app.inject({ url: '/healthz' })).statusCode).toBe(200);
  });
});

describe('diaries and documents over HTTP (DD-06, DD-24)', () => {
  const create = async (
    cookie: string,
    orientation: 'portrait' | 'landscape' = 'portrait',
    year = 2027,
  ) =>
    (
      await call(cookie, 'POST', '/api/diaries', {
        year,
        orientation,
        title: 'Ours',
        themeId: 'classic',
      })
    ).json() as { id: string };
  const put = (
    cookie: string,
    key: string,
    rev: number,
    data: unknown,
    headers: Record<string, string> = {},
  ) =>
    call(
      cookie,
      'PUT',
      `/api/docs/${encodeURIComponent(key)}`,
      { data },
      { 'if-match': String(rev), ...headers },
    );

  for (const orientation of ['portrait', 'landscape'] as const) {
    it(`two devices: the second stale save gets a 409 with the current document, and is not applied (${orientation})`, async () => {
      // Two real devices of one account, each with its own name.
      const named = async (deviceName: string) => {
        const c = (await login()).cookie;
        const me = (await call(c, 'GET', '/api/session')).json().device.id as string;
        await call(c, 'PATCH', `/api/devices/${me}`, { name: deviceName });
        return c;
      };
      const laptop = await named('Laptop');
      const phone = await named('Phone');
      const { id } = await create(laptop, orientation);
      const key = `diary:${id}:week:1`;
      const first = await put(laptop, key, 0, { caption: 'Laptop' });
      expect(first.statusCode).toBe(200);
      expect(first.json().rev).toBe(1);
      const stale = await put(phone, key, 0, { caption: 'Phone' });
      expect(stale.statusCode).toBe(409);
      expect(stale.json().current).toEqual({ rev: 1, data: { caption: 'Laptop' } });
      expect(
        (await call(phone, 'GET', `/api/docs/${encodeURIComponent(key)}`)).json().data,
      ).toEqual({ caption: 'Laptop' });
      const reapplied = await put(phone, key, 1, { caption: 'Phone' });
      expect(reapplied.json().rev).toBe(2);
      const hist = (await call(phone, 'GET', `/api/docs/${encodeURIComponent(key)}/history`)).json()
        .versions;
      expect(hist.map((h: { rev: number; device: string }) => [h.rev, h.device])).toEqual([
        [2, 'Admin · Phone'],
        [1, 'Admin · Laptop'],
      ]);
    });
  }

  it('a save without If-Match gets 428, and nothing is saved', async () => {
    const cookie = await session();
    const { id } = await create(cookie);
    const res = await call(cookie, 'PUT', `/api/docs/diary:${id}:week:1`, { data: {} });
    expect(res.statusCode).toBe(428);
    expect((await call(cookie, 'GET', `/api/docs/diary:${id}:week:1`)).json().rev).toBe(0);
  });

  it('rejects stray keys, missing diaries, weeks past the end, oversize bodies and bad content', async () => {
    const cookie = await session();
    const { id } = await create(cookie);
    expect((await put(cookie, 'something-else', 0, {})).statusCode).toBe(400);
    expect((await put(cookie, 'diary:d_nope:week:1', 0, {})).statusCode).toBe(404);
    expect((await put(cookie, `diary:${id}:week:54`, 0, {})).statusCode).toBe(400); // 2027 has 53
    expect((await put(cookie, `diary:${id}:week:53`, 0, {})).statusCode).toBe(200);
    expect(
      (await put(cookie, `diary:${id}:week:2`, 0, { caption: 'x'.repeat(1_100_000) })).statusCode,
    ).toBe(413);
    const bday = await mkList(cookie);
    const badBirthday = await put(cookie, bday, 0, {
      items: [{ id: 'b', name: 'Tom', month: 2, day: 30 }],
    });
    expect(badBirthday.statusCode).toBe(422);
    expect(badBirthday.json().error).toContain('real date');
    expect(
      (await put(cookie, bday, 0, { items: [{ id: 'b', name: 'Tom', month: 2, day: 29 }] }))
        .statusCode,
    ).toBe(200);
    expect(
      (
        await put(cookie, `diary:${id}:events`, 0, {
          items: [{ id: 'e', date: '2027-02-30', text: 'x' }],
        })
      ).statusCode,
    ).toBe(422);
  });

  it('school calendars: errors refuse the save, warnings come back with it', async () => {
    const cookie = await session();
    const term = (start: string, end: string) => ({ term: 1, start, end });
    const cal = (terms: unknown[]) => ({
      calendars: [
        {
          id: 'c',
          name: 'ACT',
          colour: '#336699',
          year: 2027,
          terms,
          schoolDays: [],
          importedFromAct: false,
        },
      ],
    });
    const sch = await mkList(cookie, 'schools');
    const backwards = await put(cookie, sch, 0, cal([term('2027-04-10', '2027-04-01')]));
    expect(backwards.statusCode).toBe(422);
    const ok = await put(cookie, sch, 0, cal([term('2027-01-31', '2027-04-01')])); // starts on a Sunday
    expect(ok.statusCode).toBe(200);
    expect(ok.json().warnings.length).toBeGreaterThan(0);
  });

  it('a refresh with ?since= shows what another device changed', async () => {
    const cookie = await session();
    const { id } = await create(cookie);
    const first = (await call(cookie, 'GET', `/api/diaries/${id}/docs?since=0`)).json();
    expect(first.docs).toEqual([]);
    await put(cookie, `diary:${id}:week:3`, 0, { caption: 'Beach' });
    const bday = await mkList(cookie);
    await put(cookie, bday, 0, { items: [] });
    const next = (await call(cookie, 'GET', `/api/diaries/${id}/docs?since=${first.seq}`)).json();
    expect(next.docs.map((d: { key: string }) => d.key)).toEqual([`diary:${id}:week:3`, bday]);
    expect(
      (await call(cookie, 'GET', `/api/diaries/${id}/docs?since=${next.seq}`)).json().docs,
    ).toEqual([]);
  });

  it('a restore is a new revision and can be undone', async () => {
    const cookie = await session();
    const { id } = await create(cookie);
    const key = encodeURIComponent(`diary:${id}:week:1`);
    await put(cookie, `diary:${id}:week:1`, 0, { v: 1 });
    await put(cookie, `diary:${id}:week:1`, 1, { v: 2 });
    const r = await call(cookie, 'POST', `/api/docs/${key}/restore`, { rev: 1, baseRev: 2 });
    expect(r.json().rev).toBe(3);
    expect((await call(cookie, 'GET', `/api/docs/${key}`)).json().data).toEqual({ v: 1 });
    expect(
      (await call(cookie, 'POST', `/api/docs/${key}/restore`, { rev: 2, baseRev: 2 })).statusCode,
    ).toBe(409); // stale base
    expect(
      (await call(cookie, 'POST', `/api/docs/${key}/restore`, { rev: 2, baseRev: 3 })).json().rev,
    ).toBe(4);
    expect((await call(cookie, 'GET', `/api/docs/${key}/history/2`)).json().data).toEqual({ v: 2 });
  });

  it('locks the year once there is content, and lets the bin bring a diary back', async () => {
    const cookie = await session();
    const { id } = await create(cookie);
    expect((await call(cookie, 'PATCH', `/api/diaries/${id}`, { year: 2028 })).statusCode).toBe(
      200,
    );
    await put(cookie, `diary:${id}:week:1`, 0, { caption: 'Hello' });
    const locked = await call(cookie, 'PATCH', `/api/diaries/${id}`, { year: 2029 });
    expect(locked.statusCode).toBe(409);
    expect(locked.json().error).toContain("can't change");
    expect((await call(cookie, 'DELETE', `/api/diaries/${id}`)).statusCode).toBe(200);
    expect((await call(cookie, 'GET', '/api/diaries')).json().diaries).toEqual([]);
    expect((await call(cookie, 'GET', '/api/diaries?bin=1')).json().bin).toHaveLength(1);
    expect(
      (await call(cookie, 'PUT', `/api/docs/diary:${id}:week:2`, { data: {} }, { 'if-match': '0' }))
        .statusCode,
    ).toBe(404);
    expect((await call(cookie, 'POST', `/api/diaries/${id}/restore`)).statusCode).toBe(200);
    expect((await call(cookie, 'GET', '/api/diaries')).json().diaries).toHaveLength(1);
  });

  it('a diary summary says its pages and how many weeks have a photo; landscape and portrait both work', async () => {
    const cookie = await session();
    const p = await create(cookie, 'portrait');
    const l = await create(cookie, 'landscape');
    await put(cookie, `diary:${p.id}:week:1`, 0, { photo: { imageId: 'i_x' } });
    const list = (await call(cookie, 'GET', '/api/diaries')).json().diaries as {
      id: string;
      pages: number;
      weeks: number;
      progress: number;
    }[];
    const mine = list.find((d) => d.id === p.id)!;
    expect(mine.weeks).toBe(53);
    expect(mine.pages).toBe(116);
    expect(mine.progress).toBeCloseTo(1 / 53);
    expect(list.find((d) => d.id === l.id)!.pages).toBe(116);
  });

  it('duplicating into a new year keeps settings, shifts events, shares birthdays and leaves weeks empty and independent', async () => {
    const cookie = await session();
    const { id } = await create(cookie);
    await put(cookie, `diary:${id}:settings`, 0, { title: 'Ours', dayNames: 'full' });
    await put(cookie, `diary:${id}:events`, 0, {
      items: [
        { id: 'e1', date: '2027-03-20', text: 'Fair' },
        { id: 'e2', date: '2027-12-31', text: 'NYE' },
      ],
    });
    const bday = await mkList(cookie);
    await put(cookie, bday, 0, { items: [{ id: 'b', name: 'Anna', month: 1, day: 4 }] });
    await put(cookie, `diary:${id}:week:1`, 0, { caption: 'First week' });
    const copy = (
      await call(cookie, 'POST', `/api/diaries/${id}/duplicate`, { year: 2028 })
    ).json() as { id: string; year: number };
    expect(copy.year).toBe(2028);
    const docs = (await call(cookie, 'GET', `/api/diaries/${copy.id}/docs`)).json().docs as {
      key: string;
      data: unknown;
    }[];
    expect(docs.map((d) => d.key).sort()).toEqual(
      [bday, `diary:${copy.id}:events`, `diary:${copy.id}:settings`].sort(),
    );
    expect(docs.find((d) => d.key.endsWith(':events'))!.data).toEqual({
      items: [
        { id: 'e1', date: '2028-03-20', text: 'Fair' },
        { id: 'e2', date: '2028-12-31', text: 'NYE' },
      ],
    });
    expect(docs.find((d) => d.key.endsWith(':settings'))!.data).toEqual({
      title: 'Ours',
      dayNames: 'full',
    });
    // Independent: changing the copy leaves the original alone.
    await put(cookie, `diary:${copy.id}:settings`, 1, { title: 'Changed' });
    expect((await call(cookie, 'GET', `/api/docs/diary:${id}:settings`)).json().data.title).toBe(
      'Ours',
    );
    expect((await call(cookie, 'GET', `/api/docs/diary:${copy.id}:week:1`)).json().rev).toBe(0);
    expect(
      (await call(cookie, 'POST', `/api/diaries/${id}/duplicate`, { year: 1999 })).statusCode,
    ).toBe(400);
  });

  it('built-in dates say plainly when a year has no data (G-12)', async () => {
    const cookie = await session();
    const ok = await call(cookie, 'GET', '/api/dates/act/2027');
    expect(ok.json().publicHolidays.length).toBeGreaterThan(5);
    expect(ok.json().checkedOn).toBeTruthy();
    const none = await call(cookie, 'GET', '/api/dates/act/2031');
    expect(none.statusCode).toBe(404);
    expect(none.json().error).toBe('No holiday data for 2031');
  });
});

describe('photos: many at once, size limit, library, bin (DD-20, G-10)', () => {
  function multipart(files: { name: string; data: Buffer; type?: string }[]) {
    const boundary = '----pdtest' + Math.random().toString(16).slice(2);
    const chunks: Buffer[] = [];
    for (const f of files) {
      chunks.push(
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${f.name}"\r\nContent-Type: ${f.type ?? 'image/jpeg'}\r\n\r\n`,
        ),
        f.data,
        Buffer.from('\r\n'),
      );
    }
    chunks.push(Buffer.from(`--${boundary}--\r\n`));
    return {
      payload: Buffer.concat(chunks),
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    };
  }
  const upload = async (cookie: string, files: { name: string; data: Buffer }[]) => {
    const m = multipart(files);
    return app.inject({
      method: 'POST',
      url: '/api/images',
      payload: m.payload,
      headers: { cookie, ...m.headers },
    });
  };
  type R = {
    name: string;
    id?: string;
    width?: number;
    height?: number;
    error?: string;
    lowRes?: boolean;
  };

  it('stores several photos in one request; a bad one and a HEIC one fail alone, with plain messages', async () => {
    const cookie = await session();
    const good = await makeP3Jpeg(1600, 1200);
    const heic = Buffer.concat([
      Buffer.from([0, 0, 0, 24]),
      Buffer.from('ftypheic'),
      Buffer.alloc(40),
    ]);
    const res = await upload(cookie, [
      { name: 'a.jpg', data: good },
      { name: 'broken.jpg', data: Buffer.from('not a picture') },
      { name: 'IMG.HEIC', data: heic },
      { name: 'b.jpg', data: good },
    ]);
    expect(res.statusCode).toBe(201);
    const r = res.json().results as R[];
    expect(r.map((x) => !!x.id)).toEqual([true, false, false, true]);
    expect(r[1]!.error).toMatch(/couldn't read|can't read|isn't a photo|could not/i);
    expect(r[2]!.error).toBe(HEIC_MESSAGE);
    expect(fs.readdirSync(path.join(dir, 'images'))).toHaveLength(2); // nothing left behind for the failures
    for (const f of ['thumb.webp', 'preview.webp', 'print.jpg'])
      expect(fs.existsSync(path.join(dir, 'images', r[0]!.id!, f))).toBe(true);
    expect(
      fs.readdirSync(path.join(dir, 'images', r[0]!.id!)).some((f) => f.startsWith('original.')),
    ).toBe(true);
    expect(r[0]!.lowRes).toBe(true); // 1600 px on the long side is under 200 dpi at A5
  });

  it('a Display P3 photo comes out in sRGB through the route', async () => {
    const cookie = await session();
    const r = (await upload(cookie, [{ name: 'p3.jpg', data: await makeP3Jpeg() }])).json()
      .results[0] as R;
    const img = await app.inject({ url: `/api/images/${r.id}/print`, headers: { cookie } });
    const meta = await sharp(img.rawPayload).metadata();
    expect(meta.space).toBe('srgb');
    const { data, info } = await sharp(img.rawPayload).raw().toBuffer({ resolveWithObject: true });
    const px = (x: number, y: number) =>
      [0, 1, 2].map((c) => data[(y * info.width + x) * info.channels + c]!);
    const size = Math.round(info.height / 5);
    const red = px(40 + Math.round(size / 2), info.height - 40 - Math.round(size / 2));
    for (let c = 0; c < 3; c++) expect(Math.abs(red[c]! - PATCHES.red[c]!)).toBeLessThan(14);
  });

  it('a photo over 64 MB is refused with its own message, and the others in the same request still succeed', async () => {
    const cookie = await session();
    const big = Buffer.alloc(64 * 1024 * 1024 + 1024, 1);
    const res = await upload(cookie, [
      { name: 'huge.jpg', data: big },
      { name: 'ok.jpg', data: await makeP3Jpeg(800, 600) },
    ]);
    expect(res.statusCode).toBe(201);
    const r = res.json().results as R[];
    expect(r[0]!.error).toBe('That photo is too big (the limit is 64 MB).');
    expect(r[1]!.id).toBeTruthy();
  });

  it('a 50 MP photo (generated) goes through the multipart route, upright, in sRGB, in four sizes', async () => {
    const cookie = await session();
    // 8160 x 6120 = 49.9 MP, stored landscape with EXIF orientation 6 (a phone held upright).
    const raw = await sharp({
      create: { width: 8160, height: 6120, channels: 3, background: '#7aa7c7' },
    })
      .withMetadata({ orientation: 6 })
      .jpeg({ quality: 70 })
      .toBuffer();
    expect(raw.length).toBeLessThan(64 * 1024 * 1024);
    const res = await upload(cookie, [{ name: 'big.jpg', data: raw }]);
    const r = res.json().results[0] as R;
    expect(r.error).toBeUndefined();
    expect([r.width, r.height]).toEqual([6120, 8160]); // upright
    const files = fs.readdirSync(path.join(dir, 'images', r.id!)).sort();
    expect(files).toEqual(['original.jpg', 'preview.webp', 'print.jpg', 'thumb.webp']);
    const print = await sharp(path.join(dir, 'images', r.id!, 'print.jpg')).metadata();
    expect(Math.max(print.width!, print.height!)).toBe(3000);
    expect(print.height!).toBeGreaterThan(print.width!);
    expect(print.space).toBe('srgb');
  }, 60_000);

  const samsung = path.resolve(import.meta.dirname, '../../../fixtures/local/samsung-50mp.jpg');
  it.skipIf(!fs.existsSync(samsung))(
    'the real 50 MP Samsung JPEG passes the multipart limit and is stored upright',
    async () => {
      const cookie = await session();
      const data = fs.readFileSync(samsung);
      const r = (await upload(cookie, [{ name: 'samsung-50mp.jpg', data }])).json().results[0] as R;
      expect(r.error).toBeUndefined();
      const meta = await sharp(data).metadata();
      const rotated = (meta.orientation ?? 1) >= 5;
      expect([r.width, r.height]).toEqual(
        rotated ? [meta.height, meta.width] : [meta.width, meta.height],
      );
      expect(r.width! * r.height!).toBeGreaterThan(45_000_000);
      expect((await sharp(path.join(dir, 'images', r.id!, 'print.jpg')).metadata()).space).toBe(
        'srgb',
      );
    },
    60_000,
  );

  it('serves the sizes with long-lived caching, lists the library, and keeps a used photo out of the bin', async () => {
    const cookie = await session();
    const [a, b] = (
      await upload(cookie, [
        { name: 'a.jpg', data: await makeP3Jpeg(900, 600) },
        { name: 'b.jpg', data: await makeP3Jpeg(900, 600) },
      ])
    ).json().results as R[];
    const thumb = await app.inject({ url: `/api/images/${a!.id}/thumb`, headers: { cookie } });
    expect(thumb.headers['content-type']).toBe('image/webp');
    expect(thumb.headers['cache-control']).toContain('immutable');
    expect(
      (await app.inject({ url: `/api/images/${a!.id}/huge`, headers: { cookie } })).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ url: '/api/images/..%2F..%2Fetc/thumb', headers: { cookie } }))
        .statusCode,
    ).toBe(404);
    const lib = (await call(cookie, 'GET', '/api/images?limit=1')).json();
    expect(lib.items).toHaveLength(1);
    expect(lib.next).toBeTruthy();
    const page2 = (
      await call(cookie, 'GET', `/api/images?limit=1&cursor=${encodeURIComponent(lib.next)}`)
    ).json();
    expect(page2.items[0].id).not.toBe(lib.items[0].id);
    expect(page2.next).toBeNull();

    const { id } = (
      await call(cookie, 'POST', '/api/diaries', {
        year: 2027,
        orientation: 'portrait',
        title: 't',
        themeId: 'classic',
      })
    ).json();
    await call(
      cookie,
      'PUT',
      `/api/docs/diary:${id}:week:1`,
      { data: { photo: { imageId: a!.id } } },
      { 'if-match': '0' },
    );
    const refused = await call(cookie, 'DELETE', `/api/images/${a!.id}`);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toBe('This photo is used on 1 page. Take it off first.');
    expect((await call(cookie, 'DELETE', `/api/images/${b!.id}`)).statusCode).toBe(200);
    expect(
      (await call(cookie, 'GET', '/api/images')).json().items.map((i: { id: string }) => i.id),
    ).toEqual([a!.id]);
    expect(
      (await call(cookie, 'GET', '/api/images?bin=1'))
        .json()
        .items.map((i: { id: string }) => i.id),
    ).toEqual([b!.id]);
    expect((await call(cookie, 'POST', `/api/images/${b!.id}/restore`)).statusCode).toBe(200);
  });

  it('asks for a photo when none is sent', async () => {
    const cookie = await session();
    expect((await call(cookie, 'POST', '/api/images', {})).statusCode).toBe(400);
  });
});
