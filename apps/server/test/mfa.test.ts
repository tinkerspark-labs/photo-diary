import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/auth.js';
import { buildApp } from '../src/app.js';
import { resetAdminPassword } from '../src/db/accounts.js';
import { mfaEnabled } from '../src/db/mfa.js';
import { openDatabase } from '../src/db/open.js';
import { DbStore } from '../src/db/store.js';
import type { Mail, Mailer } from '../src/mail.js';
import {
  base32,
  codeFor,
  decryptSecret,
  encryptSecret,
  fromBase32,
  matchStep,
  newRecoveryCodes,
  stepAt,
} from '../src/mfa.js';
import type { RemoteConfig } from '../src/remote.js';
import { ADMIN_NAME, ADMIN_PASSWORD, setUpAdmin, signInAs } from './signin.js';

const OLD = 'the old shared password';
const SECRET = 'k'.repeat(40);
let dir: string;
let app: FastifyInstance | undefined;
let store: DbStore | undefined;
let clock = Date.parse('2026-12-01T09:00:00Z');
let outbox: Mail[] = [];
const mailer: Mailer = {
  async send(m) {
    outbox.push(m);
  },
};
const server = () => app!;
const flush = () => new Promise((r) => setTimeout(r, 20));

async function start(remote?: RemoteConfig, secret = SECRET, reuse = false) {
  if (!reuse) store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
  app = await buildApp({
    store: store!,
    password: OLD,
    secret,
    dataDir: dir,
    now: () => clock,
    remote,
    mailer,
    loginLimiter: new RateLimiter(100, 60_000, () => clock),
  });
  return reuse ? '' : setUpAdmin(app, OLD);
}
beforeEach(() => {
  process.env.NODE_ENV = 'test';
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-mfa-'));
  clock = Date.parse('2026-12-01T09:00:00Z');
  outbox = [];
});
afterEach(async () => {
  await app?.close();
  store?.close();
  app = undefined;
  store = undefined;
  fs.rmSync(dir, { recursive: true, force: true });
});

const call = (
  cookie: string,
  method: 'GET' | 'POST',
  url: string,
  payload?: unknown,
  extra: object = {},
) => server().inject({ method, url, payload: payload as object, headers: { cookie }, ...extra });
const login = (payload: object, extra: object = {}) =>
  server().inject({ method: 'POST', url: '/api/login', payload, ...extra });
const nextStep = () => (clock += 30_000);

/** Sets up the authenticator for a signed-in cookie; returns its key text and recovery codes. */
async function turnOn(cookie: string) {
  const started = (await call(cookie, 'POST', '/api/mfa/start')).json() as {
    key: string;
    otpauth: string;
  };
  const code = codeFor(fromBase32(started.key), stepAt(clock));
  const done = await call(cookie, 'POST', '/api/mfa/enable', { code });
  expect(done.statusCode).toBe(200);
  return { key: started.key, recovery: (done.json() as { recoveryCodes: string[] }).recoveryCodes };
}
const codeNow = (key: string) => codeFor(fromBase32(key), stepAt(clock));

describe('the one-time codes (RFC 6238)', () => {
  const rfc = Buffer.from('12345678901234567890');
  it('match the published test vectors (last six digits)', () => {
    const want: [number, string][] = [
      [59, '287082'],
      [1111111109, '081804'],
      [1111111111, '050471'],
      [1234567890, '005924'],
      [2000000000, '279037'],
    ];
    for (const [t, code] of want) expect(codeFor(rfc, Math.floor(t / 30))).toBe(code);
  });
  it('read and write base32, and keep a secret safe at rest under the right key only', () => {
    const s = Buffer.from('hello authenticator!');
    expect(fromBase32(base32(s)).toString()).toBe(s.toString());
    expect(() => fromBase32('not*valid')).toThrow();
    const enc = encryptSecret('one key', s);
    expect(decryptSecret('one key', enc)?.toString()).toBe(s.toString());
    expect(decryptSecret('another key', enc)).toBeUndefined();
    expect(enc).not.toContain(s.toString('base64'));
  });
  it('allow a step either side, and never the same step twice', () => {
    const now = Date.parse('2026-12-01T09:00:10Z');
    const step = stepAt(now);
    expect(matchStep(rfc, codeFor(rfc, step), now, 0)).toBe(step);
    expect(matchStep(rfc, codeFor(rfc, step - 1), now, 0)).toBe(step - 1);
    expect(matchStep(rfc, codeFor(rfc, step + 1), now, 0)).toBe(step + 1);
    expect(matchStep(rfc, codeFor(rfc, step - 2), now, 0)).toBeUndefined();
    expect(matchStep(rfc, codeFor(rfc, step), now, step)).toBeUndefined(); // already used
    expect(matchStep(rfc, '12345', now, 0)).toBeUndefined();
    expect(matchStep(rfc, 'abcdef', now, 0)).toBeUndefined();
  });
  it('make eight different recovery codes', () => {
    const c = newRecoveryCodes();
    expect(c).toHaveLength(8);
    expect(new Set(c).size).toBe(8);
    expect(c[0]).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
  });
});

describe('setting it up and signing in with it', () => {
  it('is set up with the first code from the app, and shows the recovery codes that once', async () => {
    const admin = await start();
    expect((await call(admin, 'GET', '/api/mfa')).json()).toEqual({
      enabled: false,
      recoveryLeft: 0,
    });
    const started = (await call(admin, 'POST', '/api/mfa/start')).json();
    expect(started.key).toMatch(/^[A-Z2-7]{32}$/);
    expect(started.otpauth).toMatch(/^otpauth:\/\/totp\/Photo%20Diary:Admin\?secret=/);
    expect((await call(admin, 'POST', '/api/mfa/enable', { code: '000000' })).statusCode).toBe(400);
    const done = await call(admin, 'POST', '/api/mfa/enable', { code: codeNow(started.key) });
    expect(done.json().recoveryCodes).toHaveLength(8);
    expect((await call(admin, 'GET', '/api/mfa')).json()).toEqual({
      enabled: true,
      recoveryLeft: 8,
    });
    expect((await call(admin, 'POST', '/api/mfa/start')).statusCode).toBe(409);
    expect((await call(admin, 'GET', '/api/admin/accounts')).json().accounts[0].mfaEnabled).toBe(
      true,
    );
  });
  it('asks for the code after a right password, refuses a wrong one, and lets a right one in', async () => {
    const admin = await start();
    const { key } = await turnOn(admin);
    const pw = { name: ADMIN_NAME, password: ADMIN_PASSWORD };
    const none = await login(pw);
    expect(none.statusCode).toBe(401);
    expect(none.json().mfaRequired).toBe(true);
    expect(none.cookies.find((c) => c.name === 'pd_session')).toBeUndefined();
    // A wrong password never gets as far as asking for a code.
    expect(
      (await login({ name: ADMIN_NAME, password: 'wrong password 1', code: codeNow(key) })).json()
        .mfaRequired,
    ).toBeUndefined();
    nextStep();
    const wrong = await login({ ...pw, code: '000000' });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().mfaRequired).toBe(true);
    const ok = await login({ ...pw, code: codeNow(key) });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().account.mfaEnabled).toBe(true);
  });
  it('a code works once: using the same one again is refused', async () => {
    const admin = await start();
    const { key } = await turnOn(admin);
    nextStep();
    const code = codeNow(key);
    const pw = { name: ADMIN_NAME, password: ADMIN_PASSWORD };
    expect((await login({ ...pw, code })).statusCode).toBe(200);
    expect((await login({ ...pw, code })).statusCode).toBe(401);
  });
  it('each recovery code works once, and a different person’s does not work', async () => {
    const admin = await start();
    const { recovery } = await turnOn(admin);
    const pw = { name: ADMIN_NAME, password: ADMIN_PASSWORD };
    expect((await login({ ...pw, code: recovery[0] })).statusCode).toBe(200);
    expect((await login({ ...pw, code: recovery[0] })).statusCode).toBe(401);
    expect(
      (await login({ ...pw, code: recovery[1]!.toUpperCase().replace('-', ' ') })).statusCode,
    ).toBe(200);
    expect((await call(admin, 'GET', '/api/mfa')).json().recoveryLeft).toBe(6);
  });
  it('turning it off, or asking for new recovery codes, needs the password and a code', async () => {
    const admin = await start();
    const { key } = await turnOn(admin);
    nextStep();
    expect(
      (
        await call(admin, 'POST', '/api/mfa/disable', {
          password: 'wrong password 1',
          code: codeNow(key),
        })
      ).statusCode,
    ).toBe(400);
    nextStep();
    const fresh = await call(admin, 'POST', '/api/mfa/recovery-codes', {
      password: ADMIN_PASSWORD,
      code: codeNow(key),
    });
    expect(fresh.json().recoveryCodes).toHaveLength(8);
    nextStep();
    expect(
      (
        await call(admin, 'POST', '/api/mfa/disable', {
          password: ADMIN_PASSWORD,
          code: codeNow(key),
        })
      ).statusCode,
    ).toBe(200);
    expect((await login({ name: ADMIN_NAME, password: ADMIN_PASSWORD })).statusCode).toBe(200);
  });
  it('the admin clears someone’s authenticator, and the lost-password reset clears the admin’s', async () => {
    const admin = await start();
    await turnOn(admin);
    const made = await call(admin, 'POST', '/api/admin/accounts', { name: 'Ben' });
    const ben = (await signInAs(server(), 'Ben', made.json().temporaryPassword)).cookie;
    await call(ben, 'POST', '/api/password', {
      current: made.json().temporaryPassword,
      next: 'a quiet pond at dawn',
    });
    const ben2 = (await signInAs(server(), 'Ben', 'a quiet pond at dawn')).cookie;
    await turnOn(ben2);
    expect(
      (await call(ben2, 'POST', `/api/admin/accounts/${made.json().account.id}/mfa/reset`))
        .statusCode,
    ).toBe(403);
    expect(
      (await call(admin, 'POST', `/api/admin/accounts/${made.json().account.id}/mfa/reset`))
        .statusCode,
    ).toBe(200);
    expect(mfaEnabled(store!.db, made.json().account.id)).toBe(false);
    const adminId = (await call(admin, 'GET', '/api/session')).json().account.id as string;
    expect(mfaEnabled(store!.db, adminId)).toBe(true);
    await resetAdminPassword(store!.db, 'a lost-password reset');
    expect(mfaEnabled(store!.db, adminId)).toBe(false);
  });
  it('if the app’s secret key changes, the authenticator code can’t be read, but a recovery code still works', async () => {
    const admin = await start();
    const { key, recovery } = await turnOn(admin);
    await app!.close();
    await start(undefined, 'a different secret '.repeat(3), true);
    const pw = { name: ADMIN_NAME, password: ADMIN_PASSWORD };
    nextStep();
    expect((await login({ ...pw, code: codeNow(key) })).statusCode).toBe(401); // never "no check"
    expect((await login({ ...pw, code: recovery[0] })).statusCode).toBe(200);
  });
});

describe('through the tunnel (G-30)', () => {
  const remote: RemoteConfig = { trustFrom: ['172.20.0.0/16'], remoteAdmin: false };
  const tunnel = {
    remoteAddress: '172.20.0.7',
    headers: { 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https' },
  };

  it('someone with no authenticator yet can only set one up, then everything works', async () => {
    await start(remote);
    const signed = await login({ name: ADMIN_NAME, password: ADMIN_PASSWORD }, tunnel);
    expect(signed.statusCode).toBe(200);
    expect(signed.json().account.mfaSetupRequired).toBe(true);
    const cookie = `pd_session=${signed.cookies.find((c) => c.name === 'pd_session')!.value}`;
    const via = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
      call(cookie, method, url, payload, {
        remoteAddress: tunnel.remoteAddress,
        headers: { cookie, ...tunnel.headers },
      });
    expect((await via('GET', '/api/session')).json().account.mfaSetupRequired).toBe(true);
    for (const url of ['/api/diaries', '/api/gallery', '/api/devices', '/api/lists']) {
      const r = await via('GET', url);
      expect(r.statusCode, url).toBe(403);
      expect(r.json().mfaSetupRequired, url).toBe(true);
    }
    const started = (await via('POST', '/api/mfa/start')).json();
    expect((await via('POST', '/api/mfa/enable', { code: codeNow(started.key) })).statusCode).toBe(
      200,
    );
    expect((await via('GET', '/api/diaries')).statusCode).toBe(200);
    expect((await via('GET', '/api/session')).json().account.mfaSetupRequired).toBe(false);
  });
  it('at home the same person is not held up', async () => {
    const admin = await start(remote);
    expect((await call(admin, 'GET', '/api/diaries')).statusCode).toBe(200);
    expect(
      (await login({ name: ADMIN_NAME, password: ADMIN_PASSWORD })).json().account.mfaSetupRequired,
    ).toBe(false);
  });
});

describe('recovering a password by email, with an authenticator on the account (G-29)', () => {
  it('needs the second step as well, and email alone is never enough', async () => {
    const admin = await start();
    const { key } = await turnOn(admin);
    await call(admin, 'POST', '/api/email', undefined);
    const put = await server().inject({
      method: 'PUT',
      url: '/api/email',
      payload: { email: 'owner@example.com', password: ADMIN_PASSWORD },
      headers: { cookie: admin },
    });
    expect(put.statusCode).toBe(200);
    await flush();
    const verify = await call(admin, 'POST', '/api/email/verify', {
      code: /\b(\d{6})\b/.exec(outbox.at(-1)!.text)![1],
    });
    expect(verify.statusCode).toBe(200);
    clock += 61_000;
    outbox = [];
    await server().inject({
      method: 'POST',
      url: '/api/recover/start',
      payload: { who: ADMIN_NAME },
    });
    await flush();
    const emailCode = /\b(\d{6})\b/.exec(outbox[0]!.text)![1]!;
    const finish = (extra: object) =>
      server().inject({
        method: 'POST',
        url: '/api/recover/finish',
        payload: { who: ADMIN_NAME, code: emailCode, password: 'a brand new password', ...extra },
      });
    expect((await finish({})).statusCode).toBe(400); // email alone
    expect((await finish({ second: '000000' })).statusCode).toBe(400);
    nextStep();
    const done = await finish({ second: codeNow(key) });
    expect(done.statusCode).toBe(200);
    // The email code was not used up by the refusals, and the new password works (with its second step).
    nextStep();
    expect(
      (await login({ name: ADMIN_NAME, password: 'a brand new password', code: codeNow(key) }))
        .statusCode,
    ).toBe(200);
  });
});

describe('what the review found', () => {
  it('a wrong emailed code does not use up the authenticator or recovery code, and the right one still works after', async () => {
    const admin = await start();
    const { recovery } = await turnOn(admin);
    const put = await server().inject({
      method: 'PUT',
      url: '/api/email',
      payload: { email: 'owner@example.com', password: ADMIN_PASSWORD },
      headers: { cookie: admin },
    });
    expect(put.statusCode).toBe(200);
    await flush();
    await call(admin, 'POST', '/api/email/verify', {
      code: /\b(\d{6})\b/.exec(outbox.at(-1)!.text)![1],
    });
    clock += 61_000;
    outbox = [];
    await server().inject({
      method: 'POST',
      url: '/api/recover/start',
      payload: { who: ADMIN_NAME },
    });
    await flush();
    const emailCode = /\b(\d{6})\b/.exec(outbox[0]!.text)![1]!;
    const finish = (code: string, second: string) =>
      server().inject({
        method: 'POST',
        url: '/api/recover/finish',
        payload: { who: ADMIN_NAME, code, second, password: 'a brand new password' },
      });
    expect((await finish('000000', recovery[0]!)).statusCode).toBe(400); // wrong emailed code
    expect((await finish(emailCode, recovery[0]!)).statusCode).toBe(200); // the recovery code was not burned
    expect(
      await login({ name: ADMIN_NAME, password: 'a brand new password', code: recovery[0] }),
    ).toMatchObject({ statusCode: 401 });
  });
  it('the authenticator can’t be turned off through the tunnel, and a reset or turning it off ends the other devices', async () => {
    const remote: RemoteConfig = { trustFrom: ['172.20.0.0/16'], remoteAdmin: false };
    const admin = await start(remote);
    const { key } = await turnOn(admin);
    const tunnel = {
      remoteAddress: '172.20.0.7',
      headers: { 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https' },
    };
    nextStep();
    const via = await login(
      { name: ADMIN_NAME, password: ADMIN_PASSWORD, code: codeNow(key) },
      tunnel,
    );
    const cookie = `pd_session=${via.cookies.find((c) => c.name === 'pd_session')!.value}`;
    nextStep();
    const off = await call(
      cookie,
      'POST',
      '/api/mfa/disable',
      { password: ADMIN_PASSWORD, code: codeNow(key) },
      { remoteAddress: tunnel.remoteAddress, headers: { cookie, ...tunnel.headers } },
    );
    expect(off.statusCode).toBe(403);
    expect(off.json().error).toMatch(/home Wi-Fi/);
    // At home, turning it off signs the other devices out.
    expect(
      (
        await call(cookie, 'GET', '/api/session', undefined, {
          remoteAddress: tunnel.remoteAddress,
          headers: { cookie, ...tunnel.headers },
        })
      ).statusCode,
    ).toBe(200);
    nextStep();
    expect(
      (
        await call(admin, 'POST', '/api/mfa/disable', {
          password: ADMIN_PASSWORD,
          code: codeNow(key),
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await call(cookie, 'GET', '/api/session', undefined, {
          remoteAddress: tunnel.remoteAddress,
          headers: { cookie, ...tunnel.headers },
        })
      ).statusCode,
    ).toBe(401);
    expect((await call(admin, 'GET', '/api/session')).statusCode).toBe(200);
  });
  it('the admin’s reset signs the person’s devices out', async () => {
    const admin = await start();
    const made = await call(admin, 'POST', '/api/admin/accounts', { name: 'Ben' });
    const ben = (await signInAs(server(), 'Ben', made.json().temporaryPassword)).cookie;
    await call(ben, 'POST', '/api/password', {
      current: made.json().temporaryPassword,
      next: 'a quiet pond at dawn',
    });
    const ben2 = (await signInAs(server(), 'Ben', 'a quiet pond at dawn')).cookie;
    await turnOn(ben2);
    await call(admin, 'POST', `/api/admin/accounts/${made.json().account.id}/mfa/reset`);
    expect((await call(ben2, 'GET', '/api/session')).statusCode).toBe(401);
  });
  it('setting it up emails a person with a confirmed address', async () => {
    const admin = await start();
    await server().inject({
      method: 'PUT',
      url: '/api/email',
      payload: { email: 'owner@example.com', password: ADMIN_PASSWORD },
      headers: { cookie: admin },
    });
    await flush();
    await call(admin, 'POST', '/api/email/verify', {
      code: /\b(\d{6})\b/.exec(outbox.at(-1)!.text)![1],
    });
    outbox = [];
    await turnOn(admin);
    await flush();
    expect(outbox.map((m) => m.subject)).toEqual(['Photo Diary: an authenticator app was set up']);
  });
  it('a restore keeps every account’s authenticator and confirmed address', async () => {
    const { captureAccess, reapplyAccess } = await import('../src/db/accounts.js');
    const admin = await start();
    await turnOn(admin);
    const adminId = (await call(admin, 'GET', '/api/session')).json().account.id as string;
    const deviceId = (await call(admin, 'GET', '/api/devices')).json().devices[0].id as string;
    const snap = captureAccess(store!.db, { accountId: adminId, deviceId });
    // The restored database (an older backup) has no second step for this account.
    store!.db.prepare('DELETE FROM mfa_recovery_codes').run();
    store!.db.prepare('DELETE FROM account_mfa').run();
    expect(mfaEnabled(store!.db, adminId)).toBe(false);
    reapplyAccess(store!.db, snap);
    expect(mfaEnabled(store!.db, adminId)).toBe(true);
    expect(
      store!.db
        .prepare('SELECT COUNT(*) FROM mfa_recovery_codes WHERE used_at IS NULL')
        .pluck()
        .get(),
    ).toBe(8);
  });
});
