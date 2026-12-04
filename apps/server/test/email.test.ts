import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/auth.js';
import { buildApp } from '../src/app.js';
import { openDatabase } from '../src/db/open.js';
import { DbStore } from '../src/db/store.js';
import { mailerFromEnv, type Mail, type Mailer } from '../src/mail.js';
import { ADMIN_NAME, ADMIN_PASSWORD, setUpAdmin, signInAs } from './signin.js';

const OLD = 'the old shared password';
let dir: string;
let app: FastifyInstance;
let store: DbStore;
let clock = Date.parse('2026-12-01T09:00:00Z');
let outbox: Mail[] = [];
const mailer: Mailer = {
  async send(m) {
    outbox.push(m);
  },
};
const flush = () => new Promise((r) => setTimeout(r, 20)); // emails go out just after the answer

async function start(m: Mailer | false = mailer) {
  outbox = [];
  store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
  app = await buildApp({
    store,
    password: OLD,
    secret: 'k'.repeat(40),
    dataDir: dir,
    now: () => clock,
    mailer: m || undefined,
    loginLimiter: new RateLimiter(50, 60_000, () => clock),
  });
  return setUpAdmin(app, OLD);
}
beforeEach(() => {
  process.env.NODE_ENV = 'test';
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-email-'));
  clock = Date.parse('2026-12-01T09:00:00Z');
});
afterEach(async () => {
  await app.close();
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

type Verb = 'GET' | 'POST' | 'PUT' | 'DELETE';
const call = (cookie: string, method: Verb, url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as object, headers: { cookie } });
const open = (url: string, payload: unknown, extra: object = {}) =>
  app.inject({ method: 'POST', url, payload: payload as object, ...extra });
const codeIn = (m: Mail | undefined) => /\b(\d{6})\b/.exec(m?.text ?? '')?.[1] ?? '';

const PW = ADMIN_PASSWORD;
async function confirmed(cookie: string, email = 'ben@example.com', password = PW) {
  const put = await call(cookie, 'PUT', '/api/email', { email, password });
  expect(put.statusCode).toBe(200);
  await flush();
  const r = await call(cookie, 'POST', '/api/email/verify', { code: codeIn(outbox.at(-1)) });
  expect(r.statusCode).toBe(200);
}
async function benSignsIn(admin: string) {
  const made = await call(admin, 'POST', '/api/admin/accounts', { name: 'Ben' });
  const temp = made.json().temporaryPassword as string;
  const first = await signInAs(app, 'Ben', temp);
  await call(first.cookie, 'POST', '/api/password', {
    current: temp,
    next: 'a quiet pond at dawn',
  });
  return (await signInAs(app, 'Ben', 'a quiet pond at dawn')).cookie;
}

describe('an address on an account', () => {
  it('is added, confirmed with a code sent to it, and then counts as confirmed', async () => {
    const admin = await start();
    expect((await call(admin, 'GET', '/api/email')).json()).toEqual({ enabled: true });
    const put = await call(admin, 'PUT', '/api/email', {
      email: 'owner@example.com',
      password: PW,
    });
    expect(put.statusCode).toBe(200);
    await flush();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ to: 'owner@example.com' });
    expect(outbox[0]!.subject).toMatch(/code/);
    expect((await call(admin, 'GET', '/api/email')).json()).toMatchObject({
      email: 'owner@example.com',
      verified: false,
    });
    expect((await call(admin, 'POST', '/api/email/verify', { code: '000000' })).statusCode).toBe(
      400,
    );
    expect(
      (await call(admin, 'POST', '/api/email/verify', { code: codeIn(outbox[0]) })).statusCode,
    ).toBe(200);
    expect((await call(admin, 'GET', '/api/email')).json()).toMatchObject({ verified: true });
    expect(
      (await call(admin, 'GET', '/api/admin/accounts')).json().accounts[0].emailConfirmed,
    ).toBe(true);
    expect((await call(admin, 'POST', '/api/email/remove', { password: PW })).statusCode).toBe(200);
    expect((await call(admin, 'GET', '/api/email')).json()).toEqual({ enabled: true });
  });
  it('needs the person’s own password to add, change or remove an address', async () => {
    const admin = await start();
    expect(
      (await call(admin, 'PUT', '/api/email', { email: 'owner@example.com' })).statusCode,
    ).toBe(400);
    expect(
      (
        await call(admin, 'PUT', '/api/email', {
          email: 'owner@example.com',
          password: 'wrong password',
        })
      ).statusCode,
    ).toBe(400);
    await flush();
    expect(outbox).toHaveLength(0);
    await confirmed(admin, 'owner@example.com');
    expect(
      (await call(admin, 'POST', '/api/email/remove', { password: 'wrong password' })).statusCode,
    ).toBe(400);
    expect((await call(admin, 'GET', '/api/email')).json()).toMatchObject({ verified: true });
  });
  it('keeps the confirmed address in use until a new one is confirmed, and tells the old one about the change', async () => {
    const admin = await start();
    await confirmed(admin, 'owner@example.com');
    outbox = [];
    await call(admin, 'PUT', '/api/email', { email: 'new@example.com', password: PW });
    await flush();
    // The code goes to the new address; the old one is warned.
    expect(outbox.map((m) => m.to).sort()).toEqual(['new@example.com', 'owner@example.com']);
    expect(outbox.find((m) => m.to === 'owner@example.com')!.subject).toMatch(/new email address/);
    expect((await call(admin, 'GET', '/api/email')).json()).toMatchObject({
      email: 'owner@example.com',
      verified: true,
      pending: 'new@example.com',
    });
    // Recovery still goes to the confirmed address while the new one waits.
    outbox = [];
    clock += 61_000;
    await open('/api/recover/start', { who: ADMIN_NAME });
    await flush();
    expect(outbox.map((m) => m.to)).toEqual(['owner@example.com']);
    // Confirming the new one switches over and tells the old one.
    outbox = [];
    const put = await call(admin, 'PUT', '/api/email', { email: 'new@example.com', password: PW });
    expect(put.statusCode).toBe(200);
    await flush();
    const code = codeIn(outbox.find((m) => m.to === 'new@example.com'));
    outbox = [];
    expect((await call(admin, 'POST', '/api/email/verify', { code })).statusCode).toBe(200);
    expect((await call(admin, 'GET', '/api/email')).json()).toEqual({
      enabled: true,
      email: 'new@example.com',
      verified: true,
    });
    await flush();
    expect(outbox.map((m) => m.to)).toEqual(['owner@example.com']);
    expect(outbox[0]!.subject).toMatch(/was changed/);
  });
  it('refuses a bad address and too many codes, and says the same thing whether or not someone else has the address', async () => {
    const admin = await start();
    expect(
      (await call(admin, 'PUT', '/api/email', { email: 'nope', password: PW })).statusCode,
    ).toBe(400);
    await confirmed(admin, 'shared@example.com');
    const ben = await benSignsIn(admin);
    outbox = [];
    const taken = await call(ben, 'PUT', '/api/email', {
      email: 'Shared@Example.com',
      password: 'a quiet pond at dawn',
    });
    const free = await call(ben, 'PUT', '/api/email', {
      email: 'free@example.com',
      password: 'a quiet pond at dawn',
    });
    expect(taken.statusCode).toBe(200);
    expect(taken.json().message.replace(/Shared@Example.com|free@example.com/i, 'X')).toBe(
      free.json().message.replace(/Shared@Example.com|free@example.com/i, 'X'),
    );
    await flush();
    expect(outbox.map((m) => m.to)).toEqual(['free@example.com']); // nothing went to the taken address
    for (let i = 0; i < 4; i++)
      await call(admin, 'PUT', '/api/email', { email: `me${i}@example.com`, password: PW });
    expect(
      (await call(admin, 'PUT', '/api/email', { email: 'again@example.com', password: PW }))
        .statusCode,
    ).toBe(429);
  });
  it('says so, not a failure, when someone else confirmed the same address first', async () => {
    const admin = await start();
    const ben = await benSignsIn(admin);
    const SP = 'a quiet pond at dawn';
    await call(admin, 'PUT', '/api/email', { email: 'both@example.com', password: PW });
    await call(ben, 'PUT', '/api/email', { email: 'both@example.com', password: SP });
    await flush();
    const [forAdmin, forBen] = outbox;
    expect(
      (await call(admin, 'POST', '/api/email/verify', { code: codeIn(forAdmin) })).statusCode,
    ).toBe(200);
    const late = await call(ben, 'POST', '/api/email/verify', { code: codeIn(forBen) });
    expect(late.statusCode).toBe(409);
    expect(late.json().error).toMatch(/Someone else confirmed that address first/);
  });
  it('is left out when no mail account is set up', async () => {
    const admin = await start(false);
    expect((await call(admin, 'GET', '/api/email')).json()).toEqual({ enabled: false });
    expect(
      (await call(admin, 'PUT', '/api/email', { email: 'owner@example.com', password: PW }))
        .statusCode,
    ).toBe(503);
    expect((await open('/api/recover/start', { who: 'Admin' })).statusCode).toBe(503);
    expect(
      (await app.inject({ method: 'GET', url: '/api/setup-state' })).json().emailRecovery,
    ).toBe(false);
  });
  it('says on the sign-in screen that email recovery is available when it is', async () => {
    await start();
    expect(
      (await app.inject({ method: 'GET', url: '/api/setup-state' })).json().emailRecovery,
    ).toBe(true);
  });
});

describe('recovering a password by email', () => {
  async function household() {
    const admin = await start();
    await confirmed(admin, 'owner@example.com');
    outbox = [];
    clock += 61_000; // the confirming code is old enough not to matter
    return admin;
  }
  const finish = (who: string, code: string, password = 'a brand new password') =>
    open('/api/recover/finish', { who, code, password });
  const ask = async (who = ADMIN_NAME) => {
    outbox = [];
    await open('/api/recover/start', { who });
    await flush();
    return codeIn(outbox[0]);
  };

  it('sends a code to a confirmed address, then sets the new password, logs every device out and says so by email', async () => {
    const admin = await household();
    const code = await ask();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ to: 'owner@example.com' });
    const done = await finish(ADMIN_NAME, code);
    expect(done.statusCode).toBe(200);
    expect((await call(admin, 'GET', '/api/session')).statusCode).toBe(401); // every device is signed out
    expect((await signInAs(app, ADMIN_NAME, ADMIN_PASSWORD)).status).toBe(401);
    expect((await signInAs(app, ADMIN_NAME, 'a brand new password')).status).toBe(200);
    await flush();
    expect(outbox.at(-1)!.subject).toMatch(/password was changed/);
    // The same address works as well as the name.
    clock += 61_000;
    await ask('OWNER@example.com');
    expect(outbox.at(-1)!.to).toBe('owner@example.com');
  });
  it('answers the same for a name that exists, one that does not, and an address that is not confirmed', async () => {
    await household();
    const real = await open('/api/recover/start', { who: ADMIN_NAME });
    const none = await open('/api/recover/start', { who: 'Nobody At All' });
    const stranger = await open('/api/recover/start', { who: 'stranger@example.com' });
    expect(real.json()).toEqual(none.json());
    expect(real.json()).toEqual(stranger.json());
    expect(real.statusCode).toBe(none.statusCode);
    await flush();
    expect(outbox).toHaveLength(1); // only the real, confirmed one got a code
  });
  it('never uses an address that has not been confirmed', async () => {
    const admin = await start();
    await call(admin, 'PUT', '/api/email', { email: 'unconfirmed@example.com', password: PW });
    await flush();
    outbox = [];
    clock += 61_000;
    await open('/api/recover/start', { who: ADMIN_NAME });
    await flush();
    expect(outbox).toHaveLength(0);
  });
  it('a code works once, for 10 minutes, with five tries', async () => {
    await household();
    let code = await ask();
    expect((await finish(ADMIN_NAME, code)).statusCode).toBe(200);
    expect((await finish(ADMIN_NAME, code, 'another new password')).statusCode).toBe(400); // once
    clock += 61_000;
    code = await ask();
    clock += 11 * 60_000;
    expect((await finish(ADMIN_NAME, code)).statusCode).toBe(400); // ten minutes
    clock += 61_000;
    code = await ask();
    for (let i = 0; i < 5; i++) {
      clock += 15_000;
      expect((await finish(ADMIN_NAME, '000000')).statusCode).toBe(400);
    }
    clock += 60_000;
    expect((await finish(ADMIN_NAME, code)).statusCode).toBe(400); // five tries
  });
  it('asking again within a minute does not replace the code that was just sent, and later it does', async () => {
    await household();
    const first = await ask();
    const again = await ask(); // within a minute: no new code is made
    expect(again).toBe('');
    clock += 61_000;
    const second = await ask();
    expect(second).toMatch(/^\d{6}$/);
    if (first !== second) expect((await finish(ADMIN_NAME, first)).statusCode).toBe(400);
    expect((await finish(ADMIN_NAME, second)).statusCode).toBe(200);
  });
  it('says the same thing about a weak password whoever it is for, and gives one refusal for a wrong name, address or code', async () => {
    await household();
    const code = await ask();
    const weakReal = await finish(ADMIN_NAME, code, 'short');
    const weakNobody = await finish('Nobody', '123456', 'short');
    expect(weakReal.statusCode).toBe(400);
    expect(weakReal.json()).toEqual(weakNobody.json());
    expect(weakReal.json().error).toMatch(/at least 10/);
    const wrongName = await finish('Nobody', code);
    const wrongCode = await finish(ADMIN_NAME, '123456');
    expect(wrongName.json()).toEqual(wrongCode.json());
    // The code was not used up by the weak password.
    expect((await finish(ADMIN_NAME, code)).statusCode).toBe(200);
  });
  it('does not flood a mailbox: at most five codes an hour for one account', async () => {
    await household();
    for (let i = 0; i < 8; i++) {
      clock += 61_000; // each ask is a minute apart, so only the hourly limit stops them
      await open('/api/recover/start', { who: ADMIN_NAME });
      await flush();
    }
    expect(outbox.length).toBe(5);
  });
});

describe('a sign-in from a new device, through the tunnel', () => {
  it('emails a person with a confirmed address once for each new device, and says nothing at home', async () => {
    store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
    outbox = [];
    app = await buildApp({
      store,
      password: OLD,
      secret: 'k'.repeat(40),
      dataDir: dir,
      now: () => clock,
      mailer,
      remote: { trustFrom: ['172.20.0.0/16'], remoteAdmin: false },
      loginLimiter: new RateLimiter(50, 60_000, () => clock),
    });
    const admin = await setUpAdmin(app, OLD);
    await confirmed(admin, 'owner@example.com');
    outbox = [];
    const login = (ip: string, deviceId?: string) =>
      app.inject({
        method: 'POST',
        url: '/api/login',
        payload: { name: ADMIN_NAME, password: ADMIN_PASSWORD, deviceId },
        remoteAddress: '172.20.0.7',
        headers: { 'x-forwarded-for': ip },
      });
    const first = await login('203.0.113.9');
    await flush();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.subject).toMatch(/new sign-in/);
    expect(outbox[0]!.text).toContain('203.0.113.9');
    // The same device again, even from a different address (a phone on a mobile network): nothing.
    await login('198.51.100.4', first.json().device.id);
    await flush();
    expect(outbox).toHaveLength(1);
    // A different device: another note.
    await login('198.51.100.4');
    await flush();
    expect(outbox).toHaveLength(2);
    await app.inject({
      method: 'POST',
      url: '/api/login',
      payload: { name: ADMIN_NAME, password: ADMIN_PASSWORD },
      remoteAddress: '192.168.1.50',
    });
    await flush();
    expect(outbox).toHaveLength(2);
  });
});

describe('the mail settings', () => {
  it('are off with no SMTP_HOST, and refuse a half-set account in plain words', () => {
    expect(mailerFromEnv({})).toBeUndefined();
    expect(() => mailerFromEnv({ SMTP_HOST: 'smtp.example.com' })).toThrow(
      /SMTP_USER, SMTP_PASSWORD and MAIL_FROM/,
    );
    expect(
      mailerFromEnv({
        SMTP_HOST: 'smtp.example.com',
        SMTP_USER: 'a',
        SMTP_PASSWORD: 'b',
        MAIL_FROM: 'a@example.com',
      }),
    ).toBeDefined();
  });
});
