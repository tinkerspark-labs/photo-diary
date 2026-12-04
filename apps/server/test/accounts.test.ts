import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { resetAdminPassword } from '../src/db/accounts.js';
import { DbStore } from '../src/db/store.js';
import { openDatabase } from '../src/db/open.js';
import { ADMIN_NAME, ADMIN_PASSWORD, setUpAdmin, signInAs } from './signin.js';

const OLD = 'the old shared password';
let dir: string;
let app: FastifyInstance;
let store: DbStore;
let clock = Date.parse('2026-12-01T09:00:00Z');

beforeEach(async () => {
  process.env.NODE_ENV = 'test';
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-acc-'));
  store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
  clock = Date.parse('2026-12-01T09:00:00Z');
  app = await buildApp({
    store,
    password: OLD,
    secret: 'k'.repeat(40),
    dataDir: dir,
    now: () => clock,
  });
});
afterEach(async () => {
  await app.close();
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const call = (
  cookie: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: unknown,
) => app.inject({ method, url, payload: payload as object, headers: { cookie } });
const open = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as object });

/** The admin adds a person and returns their first sign-in, after they choose their own password. */
async function addPerson(adminCookie: string, name: string, password = 'ben-password-1') {
  const made = await call(adminCookie, 'POST', '/api/admin/accounts', { name });
  expect(made.statusCode).toBe(201);
  const temp = made.json().temporaryPassword as string;
  const first = await signInAs(app, name, temp);
  expect(first.status).toBe(200);
  expect(first.body.account.mustChangePassword).toBe(true);
  const changed = await call(first.cookie, 'POST', '/api/password', {
    current: temp,
    next: password,
  });
  expect(changed.statusCode).toBe(200);
  // Signing in again from the same browser keeps its device.
  return (await signInAs(app, name, password, { cookie: first.cookie })).cookie;
}

describe('first start: the old shared password makes the first admin (DD-04)', () => {
  it('says setup is needed until an account exists, then not', async () => {
    expect((await open('GET', '/api/setup-state')).json()).toMatchObject({ needsSetup: true });
    await setUpAdmin(app, OLD);
    expect((await open('GET', '/api/setup-state')).json()).toMatchObject({ needsSetup: false });
  });
  it('needs the old password, a name and a password of at least 10 characters', async () => {
    const bad = (payload: object) => open('POST', '/api/setup', payload);
    expect(
      (await bad({ bootstrapPassword: 'wrong', name: 'Cam', password: 'long-enough-1' }))
        .statusCode,
    ).toBe(401);
    expect(
      (await bad({ bootstrapPassword: OLD, name: '', password: 'long-enough-1' })).statusCode,
    ).toBe(400);
    expect((await bad({ bootstrapPassword: OLD, name: 'Cam', password: 'short' })).statusCode).toBe(
      400,
    );
    expect((await open('GET', '/api/setup-state')).json().needsSetup).toBe(true);
  });
  it('signs the new admin in, and cannot be used again once an account exists', async () => {
    const res = await open('POST', '/api/setup', {
      bootstrapPassword: OLD,
      name: 'Cam',
      password: 'long-enough-1',
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().account).toMatchObject({ name: 'Cam', isAdmin: true });
    const cookie = `pd_session=${res.cookies[0]!.value}`;
    expect((await call(cookie, 'GET', '/api/session')).json().account.name).toBe('Cam');
    const again = await open('POST', '/api/setup', {
      bootstrapPassword: OLD,
      name: 'Eve',
      password: 'long-enough-1',
    });
    expect(again.statusCode).toBe(409);
  });
  it('the old shared password no longer signs anyone in', async () => {
    await setUpAdmin(app, OLD);
    expect((await signInAs(app, ADMIN_NAME, OLD)).status).toBe(401);
  });
});

describe('signing in', () => {
  it('a wrong name and a wrong password get the same answer', async () => {
    await setUpAdmin(app, OLD);
    const wrongName = await signInAs(app, 'Nobody', ADMIN_PASSWORD);
    const wrongPass = await signInAs(app, ADMIN_NAME, 'not the password');
    expect([wrongName.status, wrongPass.status]).toEqual([401, 401]);
    expect(wrongName.body).toEqual(wrongPass.body);
  });
  it('names are not case-sensitive', async () => {
    await setUpAdmin(app, OLD);
    expect((await signInAs(app, ADMIN_NAME.toLowerCase(), ADMIN_PASSWORD)).status).toBe(200);
  });
  it('one address can never lock someone out of their own name', async () => {
    await setUpAdmin(app, OLD);
    // One address is stopped after 5 tries a minute, long before the name's own limit.
    for (let i = 0; i < 5; i++)
      expect((await signInAs(app, ADMIN_NAME, 'nope', { ip: '10.0.1.1' })).status).toBe(401);
    expect((await signInAs(app, ADMIN_NAME, 'nope', { ip: '10.0.1.1' })).status).toBe(429);
    expect((await signInAs(app, ADMIN_NAME, ADMIN_PASSWORD, { ip: '10.0.2.9' })).status).toBe(200);
  });
  it('twenty failed guesses at one name, spread over many addresses, lock that name for a minute', async () => {
    await setUpAdmin(app, OLD);
    for (let i = 0; i < 20; i++)
      expect((await signInAs(app, ADMIN_NAME, 'nope', { ip: `10.0.3.${i}` })).status).toBe(401);
    expect((await signInAs(app, ADMIN_NAME, ADMIN_PASSWORD, { ip: '10.0.4.1' })).status).toBe(429);
    clock += 61_000;
    expect((await signInAs(app, ADMIN_NAME, ADMIN_PASSWORD, { ip: '10.0.4.1' })).status).toBe(200);
  });
  it('signing in as someone else on a browser that was still signed in ends the earlier device', async () => {
    const admin = await setUpAdmin(app, OLD);
    const ben = await addPerson(admin, 'Ben');
    clock += 61_000;
    const swapped = await signInAs(app, ADMIN_NAME, ADMIN_PASSWORD, { cookie: ben });
    expect(swapped.status).toBe(200);
    // Ben's device on that browser is gone from her list, not left behind as a phantom.
    expect((await call(ben, 'GET', '/api/session')).statusCode).toBe(401);
    clock += 61_000;
    const benAgain = (await signInAs(app, 'Ben', 'ben-password-1')).cookie;
    expect((await call(benAgain, 'GET', '/api/devices')).json().devices).toHaveLength(1);
  });
  it('signing in again from the same browser keeps its device and name', async () => {
    const admin = await setUpAdmin(app, OLD);
    const id = (await call(admin, 'GET', '/api/session')).json().device.id;
    await call(admin, 'PATCH', `/api/devices/${id}`, { name: 'Kitchen laptop' });
    const again = await signInAs(app, ADMIN_NAME, ADMIN_PASSWORD, { cookie: admin });
    expect(again.body.device).toMatchObject({ id, name: 'Kitchen laptop' });
    expect((await call(admin, 'GET', '/api/devices')).json().devices).toHaveLength(1);
  });
  it('logging out ends that device, and the cookie stops working', async () => {
    const admin = await setUpAdmin(app, OLD);
    const other = (await signInAs(app, ADMIN_NAME, ADMIN_PASSWORD)).cookie;
    expect((await call(other, 'POST', '/api/logout')).statusCode).toBe(200);
    expect((await call(other, 'GET', '/api/session')).statusCode).toBe(401);
    expect((await call(admin, 'GET', '/api/session')).statusCode).toBe(200);
  });
  it('the sign-in log records good and failed tries', async () => {
    const admin = await setUpAdmin(app, OLD);
    await signInAs(app, 'Nobody', 'x');
    const log = (await call(admin, 'GET', '/api/admin/signins')).json().signins as {
      result: string;
      nameTried: string;
    }[];
    expect(log.map((l) => l.result)).toEqual(['failed', 'setup']);
    expect(log[0]!.nameTried).toBe('Nobody');
  });
});

describe('accounts and the admin', () => {
  it('only the admin can reach the admin routes and the backup', async () => {
    const admin = await setUpAdmin(app, OLD);
    const ben = await addPerson(admin, 'Ben');
    for (const [m, u] of [
      ['GET', '/api/admin/accounts'],
      ['POST', '/api/admin/accounts'],
      ['GET', '/api/admin/signins'],
      ['GET', '/api/admin/password-requests'],
      ['GET', '/api/backup'],
      ['POST', '/api/restore'],
      ['GET', '/api/restore/undo'],
    ] as const)
      expect((await call(ben, m, u, m === 'POST' ? {} : undefined)).statusCode, u).toBe(403);
    expect((await call(admin, 'GET', '/api/admin/accounts')).statusCode).toBe(200);
  });
  it('a new account starts with a temporary password that must be changed before anything else', async () => {
    const admin = await setUpAdmin(app, OLD);
    const temp = (await call(admin, 'POST', '/api/admin/accounts', { name: 'Ben' })).json()
      .temporaryPassword as string;
    const first = await signInAs(app, 'Ben', temp);
    const blocked = await call(first.cookie, 'GET', '/api/devices');
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().mustChangePassword).toBe(true);
    expect((await call(first.cookie, 'GET', '/api/session')).statusCode).toBe(200);
    expect(
      (await call(first.cookie, 'POST', '/api/password', { current: temp, next: 'short' }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await call(first.cookie, 'POST', '/api/password', {
          current: 'wrong',
          next: 'a-new-password',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await call(first.cookie, 'POST', '/api/password', { current: temp, next: 'a-new-password' }))
        .statusCode,
    ).toBe(200);
    expect((await call(first.cookie, 'GET', '/api/devices')).statusCode).toBe(200);
  });
  it('refuses a name someone already has, in any capitals', async () => {
    const admin = await setUpAdmin(app, OLD);
    expect((await call(admin, 'POST', '/api/admin/accounts', { name: 'ben' })).statusCode).toBe(
      201,
    );
    expect((await call(admin, 'POST', '/api/admin/accounts', { name: 'BEN' })).statusCode).toBe(
      409,
    );
  });
  it('a disabled account is signed out at once and cannot sign in', async () => {
    const admin = await setUpAdmin(app, OLD);
    const ben = await addPerson(admin, 'Ben');
    const id = (await call(admin, 'GET', '/api/admin/accounts'))
      .json()
      .accounts.find((a: { name: string }) => a.name === 'Ben').id;
    expect(
      (await call(admin, 'PATCH', `/api/admin/accounts/${id}`, { disabled: true })).statusCode,
    ).toBe(200);
    expect((await call(ben, 'GET', '/api/session')).statusCode).toBe(401);
    expect((await signInAs(app, 'Ben', 'ben-password-1')).status).toBe(401);
    await call(admin, 'PATCH', `/api/admin/accounts/${id}`, { disabled: false });
    expect((await signInAs(app, 'Ben', 'ben-password-1')).status).toBe(200);
  });
  it('the last admin who can sign in cannot be disabled or demoted', async () => {
    const admin = await setUpAdmin(app, OLD);
    const me = (await call(admin, 'GET', '/api/session')).json().account.id;
    expect(
      (await call(admin, 'PATCH', `/api/admin/accounts/${me}`, { disabled: true })).statusCode,
    ).toBe(409);
    expect(
      (await call(admin, 'PATCH', `/api/admin/accounts/${me}`, { isAdmin: false })).statusCode,
    ).toBe(409);
  });
  it('a temporary password from the admin signs that person out everywhere', async () => {
    const admin = await setUpAdmin(app, OLD);
    const ben = await addPerson(admin, 'Ben');
    const id = (await call(admin, 'GET', '/api/admin/accounts'))
      .json()
      .accounts.find((a: { name: string }) => a.name === 'Ben').id;
    const temp = (await call(admin, 'POST', `/api/admin/accounts/${id}/password`)).json()
      .temporaryPassword as string;
    expect((await call(ben, 'GET', '/api/session')).statusCode).toBe(401);
    expect((await signInAs(app, 'Ben', temp)).body.account.mustChangePassword).toBe(true);
  });
});

describe('forgot password: the admin approves', () => {
  it('gives the same answer for a name that exists and one that does not', async () => {
    const admin = await setUpAdmin(app, OLD);
    await addPerson(admin, 'Ben');
    const known = await open('POST', '/api/forgot', { name: 'Ben' });
    const unknown = await open('POST', '/api/forgot', { name: 'Nobody' });
    expect(known.statusCode).toBe(200);
    expect(known.json()).toEqual(unknown.json());
  });
  it('shows one open request per person, and approving it gives a temporary password once', async () => {
    const admin = await setUpAdmin(app, OLD);
    const ben = await addPerson(admin, 'Ben');
    await open('POST', '/api/forgot', { name: 'ben' });
    await open('POST', '/api/forgot', { name: 'Ben' });
    const list = (await call(admin, 'GET', '/api/admin/password-requests')).json().requests;
    expect(list).toHaveLength(1);
    expect(list[0].accountName).toBe('Ben');
    clock += 61_000; // the per-address limit is for tries in one minute
    const ok = await call(admin, 'POST', `/api/admin/password-requests/${list[0].id}/approve`);
    const temp = ok.json().temporaryPassword as string;
    expect(temp).toMatch(/^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/);
    expect((await call(admin, 'GET', '/api/admin/password-requests')).json().requests).toEqual([]);
    expect(
      (await call(admin, 'POST', `/api/admin/password-requests/${list[0].id}/approve`)).statusCode,
    ).toBe(404);
    expect((await call(ben, 'GET', '/api/session')).statusCode).toBe(401);
    expect((await signInAs(app, 'Ben', temp)).status).toBe(200);
  });
  it('a request can be dismissed', async () => {
    const admin = await setUpAdmin(app, OLD);
    await addPerson(admin, 'Ben');
    await open('POST', '/api/forgot', { name: 'Ben' });
    const id = (await call(admin, 'GET', '/api/admin/password-requests')).json().requests[0].id;
    expect(
      (await call(admin, 'POST', `/api/admin/password-requests/${id}/dismiss`)).statusCode,
    ).toBe(200);
    expect((await call(admin, 'GET', '/api/admin/password-requests')).json().requests).toEqual([]);
  });
});

describe('devices', () => {
  it('lists this account’s devices, renames one, and signs one out', async () => {
    const laptop = await setUpAdmin(app, OLD);
    const phone = (await signInAs(app, ADMIN_NAME, ADMIN_PASSWORD)).cookie;
    const mine = (await call(phone, 'GET', '/api/devices')).json().devices as {
      id: string;
      current: boolean;
    }[];
    expect(mine).toHaveLength(2);
    const phoneId = mine.find((d) => d.current)!.id;
    const laptopId = mine.find((d) => !d.current)!.id;
    expect(
      (await call(phone, 'PATCH', `/api/devices/${phoneId}`, { name: "Cam's Samsung" })).statusCode,
    ).toBe(200);
    expect((await call(phone, 'PATCH', `/api/devices/${phoneId}`, { name: '' })).statusCode).toBe(
      400,
    );
    expect(
      (await call(phone, 'PATCH', `/api/devices/${phoneId}`, { name: 'x'.repeat(41) })).statusCode,
    ).toBe(400);
    expect((await call(phone, 'DELETE', `/api/devices/${laptopId}`)).statusCode).toBe(200);
    expect((await call(laptop, 'GET', '/api/session')).statusCode).toBe(401);
    expect((await call(phone, 'GET', '/api/devices')).json().devices).toEqual([
      expect.objectContaining({ id: phoneId, name: "Cam's Samsung", current: true }),
    ]);
  });
  it("one account can't see, rename or sign out another's device", async () => {
    const admin = await setUpAdmin(app, OLD);
    const ben = await addPerson(admin, 'Ben');
    const adminDevice = (await call(admin, 'GET', '/api/devices')).json().devices[0].id;
    expect(
      (await call(ben, 'PATCH', `/api/devices/${adminDevice}`, { name: 'Mine now' })).statusCode,
    ).toBe(404);
    expect((await call(ben, 'DELETE', `/api/devices/${adminDevice}`)).statusCode).toBe(404);
    expect((await call(ben, 'GET', '/api/devices')).json().devices).toHaveLength(1);
  });
  it('the admin can sign any device out', async () => {
    const admin = await setUpAdmin(app, OLD);
    const ben = await addPerson(admin, 'Ben');
    const benId = (await call(admin, 'GET', '/api/admin/accounts'))
      .json()
      .accounts.find((a: { name: string }) => a.name === 'Ben').id;
    const dev = (await call(admin, 'GET', `/api/admin/accounts/${benId}/devices`)).json().devices;
    expect(dev).toHaveLength(1);
    expect((await call(admin, 'DELETE', `/api/admin/devices/${dev[0].id}`)).statusCode).toBe(200);
    expect((await call(ben, 'GET', '/api/session')).statusCode).toBe(401);
  });
  it('a password change signs the other devices out but keeps this one', async () => {
    const first = await setUpAdmin(app, OLD);
    const second = (await signInAs(app, ADMIN_NAME, ADMIN_PASSWORD)).cookie;
    await call(second, 'POST', '/api/password', {
      current: ADMIN_PASSWORD,
      next: 'a-fresh-password',
    });
    expect((await call(first, 'GET', '/api/session')).statusCode).toBe(401);
    expect((await call(second, 'GET', '/api/session')).statusCode).toBe(200);
  });
  it('History labels a change with the account and the device name', async () => {
    const admin = await setUpAdmin(app, OLD);
    const id = (await call(admin, 'GET', '/api/session')).json().device.id;
    await call(admin, 'PATCH', `/api/devices/${id}`, { name: 'Kitchen tablet' });
    const d = (
      await call(admin, 'POST', '/api/diaries', {
        year: 2027,
        orientation: 'portrait',
        title: 'T',
        themeId: 'classic',
      })
    ).json();
    const key = `diary:${d.id}:week:1`;
    await app.inject({
      method: 'PUT',
      url: `/api/docs/${encodeURIComponent(key)}`,
      payload: { data: { caption: 'Hi' } },
      headers: { cookie: admin, 'if-match': '0' },
    });
    const h = (await call(admin, 'GET', `/api/docs/${encodeURIComponent(key)}/history`)).json();
    expect(h.versions[0].device).toBe('Admin · Kitchen tablet');
  });
});

describe('a browser that remembers its device', () => {
  it('gets the same device back after it was signed out, with its name', async () => {
    const admin = await setUpAdmin(app, OLD);
    const id = (await call(admin, 'GET', '/api/session')).json().device.id as string;
    await call(admin, 'PATCH', `/api/devices/${id}`, { name: 'Kitchen laptop' });
    await call(admin, 'POST', '/api/logout');
    const again = await app.inject({
      method: 'POST',
      url: '/api/login',
      payload: { name: ADMIN_NAME, password: ADMIN_PASSWORD, deviceId: id },
    });
    expect(again.json().device).toMatchObject({ id, name: 'Kitchen laptop' });
    const cookie = `pd_session=${again.cookies[0]!.value}`;
    expect((await call(cookie, 'GET', '/api/devices')).json().devices).toHaveLength(1);
  });
  it("won't hand out another account's device", async () => {
    const admin = await setUpAdmin(app, OLD);
    const ben = await addPerson(admin, 'Ben');
    const adminDevice = (await call(admin, 'GET', '/api/session')).json().device.id as string;
    clock += 61_000;
    const res = await app.inject({
      method: 'POST',
      url: '/api/login',
      payload: { name: 'Ben', password: 'ben-password-1', deviceId: adminDevice },
    });
    expect(res.json().device.id).not.toBe(adminDevice);
    expect((await call(ben, 'GET', '/api/session')).statusCode).toBe(200);
  });
});

describe('RESET_ADMIN_PASSWORD (the lost-password escape)', () => {
  it('resets the first admin, makes them choose a new one, and signs their devices out', async () => {
    const admin = await setUpAdmin(app, OLD);
    const r = await resetAdminPassword(store.db, 'from-portainer-1');
    expect(r).toEqual({ ok: true, name: ADMIN_NAME });
    expect((await call(admin, 'GET', '/api/session')).statusCode).toBe(401);
    expect((await signInAs(app, ADMIN_NAME, ADMIN_PASSWORD)).status).toBe(401);
    expect(
      (await signInAs(app, ADMIN_NAME, 'from-portainer-1')).body.account.mustChangePassword,
    ).toBe(true);
  });
  it('is one-shot: leaving the same value in place does not reset again, a new value does', async () => {
    await setUpAdmin(app, OLD);
    expect((await resetAdminPassword(store.db, 'from-portainer-1')).ok).toBe(true);
    const chosen = (await signInAs(app, ADMIN_NAME, 'from-portainer-1')).cookie;
    await call(chosen, 'POST', '/api/password', {
      current: 'from-portainer-1',
      next: 'my-own-password-1',
    });
    // The variable is still set on the next start: nothing happens.
    const again = await resetAdminPassword(store.db, 'from-portainer-1');
    expect(again.ok).toBe(false);
    expect((await signInAs(app, ADMIN_NAME, 'my-own-password-1')).status).toBe(200);
    expect((await resetAdminPassword(store.db, 'a-different-value-2')).ok).toBe(true);
  });
  it('is ignored before an admin exists, and refuses a short password', async () => {
    expect((await resetAdminPassword(store.db, 'from-portainer-1')).ok).toBe(false);
    await setUpAdmin(app, OLD);
    expect((await resetAdminPassword(store.db, 'short')).ok).toBe(false);
  });
});
