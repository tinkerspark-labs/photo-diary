import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/auth.js';
import { buildApp } from '../src/app.js';
import { passwordProblem } from '../src/db/accounts.js';
import { openDatabase } from '../src/db/open.js';
import { DbStore } from '../src/db/store.js';
import { inRanges, remoteFromEnv, type RemoteConfig } from '../src/remote.js';
import { ADMIN_NAME, ADMIN_PASSWORD, setUpAdmin } from './signin.js';

const OLD = 'the old shared password';
const TUNNEL = '172.20.0.7'; // the cloudflared container
const VISITOR = '203.0.113.9';
const TEAM = 'ourfamily';
const AUD = 'aud-tag-123';

let dir: string;
let app: FastifyInstance | undefined;
let store: DbStore | undefined;
let clock = Date.parse('2026-12-01T09:00:00Z');
const server = () => app!;
const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });

const b64 = (o: unknown) =>
  Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function token(over: Record<string, unknown> = {}, key = keys.privateKey, kid = 'k1') {
  const head = b64({ alg: 'RS256', kid, typ: 'JWT' });
  const body = b64({
    aud: [AUD],
    iss: `https://${TEAM}.cloudflareaccess.com`,
    exp: Math.floor(clock / 1000) + 3600,
    ...over,
  });
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url');
  return `${head}.${body}.${sig}`;
}
/** Cloudflare's published keys, as the app fetches them. */
const fetchFn = (async () =>
  new Response(
    JSON.stringify({ keys: [{ ...keys.publicKey.export({ format: 'jwk' }), kid: 'k1' }] }),
    {
      headers: { 'content-type': 'application/json' },
    },
  )) as unknown as typeof fetch;

async function start(remote: RemoteConfig, limiter?: RateLimiter) {
  store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
  app = await buildApp({
    store,
    password: OLD,
    secret: 'k'.repeat(40),
    dataDir: dir,
    now: () => clock,
    remote,
    fetchFn,
    loginLimiter: limiter,
  });
  await setUpAdmin(server(), OLD);
}
beforeEach(() => {
  process.env.NODE_ENV = 'test';
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-remote-'));
  clock = Date.parse('2026-12-01T09:00:00Z');
});
afterEach(async () => {
  await app?.close();
  store?.close();
  app = undefined;
  store = undefined;
  fs.rmSync(dir, { recursive: true, force: true });
});

const viaTunnel = (extra: Record<string, string> = {}) => ({
  remoteAddress: TUNNEL,
  headers: { 'x-forwarded-for': VISITOR, 'x-forwarded-proto': 'https', ...extra },
});
const config = (over: Partial<RemoteConfig> = {}): RemoteConfig => ({
  trustFrom: ['172.20.0.0/16'],
  remoteAdmin: false,
  ...over,
});

describe('addresses and settings', () => {
  it('knows which addresses are in a range, including IPv4 wrapped as IPv6', () => {
    expect(inRanges('172.20.5.6', ['172.20.0.0/16'])).toBe(true);
    expect(inRanges('::ffff:172.20.5.6', ['172.20.0.0/16'])).toBe(true);
    expect(inRanges('172.21.0.1', ['172.20.0.0/16'])).toBe(false);
    expect(inRanges('10.0.0.1', ['10.0.0.1'])).toBe(true);
    expect(inRanges('10.0.0.2', ['10.0.0.1'])).toBe(false);
    expect(inRanges('192.168.1.20', ['192.168.1.32/28'])).toBe(false);
    expect(inRanges('192.168.1.20', ['192.168.1.16/28'])).toBe(true);
    expect(inRanges(undefined, ['10.0.0.0/8'])).toBe(false);
    expect(inRanges('10.0.0.1', [])).toBe(false);
    expect(inRanges('fd00::5', ['fd00::/8'])).toBe(true);
  });
  it('reads the settings and refuses the half-set or the mistyped, in plain words', () => {
    expect(remoteFromEnv({})).toEqual({ trustFrom: [], access: undefined, remoteAdmin: false });
    expect(
      remoteFromEnv({
        TRUST_PROXY_FROM: '172.20.0.0/16',
        CF_ACCESS_TEAM: 'a',
        CF_ACCESS_AUD: 'b',
        REMOTE_ADMIN: '1',
      }),
    ).toMatchObject({
      trustFrom: ['172.20.0.0/16'],
      access: { team: 'a', aud: 'b' },
      remoteAdmin: true,
    });
    expect(() => remoteFromEnv({ TRUST_PROXY_FROM: 'banana' })).toThrow(
      /not an address or a range/,
    );
    expect(() => remoteFromEnv({ CF_ACCESS_TEAM: 'a' })).toThrow(
      /both CF_ACCESS_TEAM and CF_ACCESS_AUD/,
    );
    expect(() => remoteFromEnv({ CF_ACCESS_TEAM: 'a', CF_ACCESS_AUD: 'b' })).toThrow(
      /TRUST_PROXY_FROM/,
    );
  });
});

describe('the real visitor address, believed only on the tunnel connection', () => {
  const fail = (
    extra:
      ReturnType<typeof viaTunnel> | { remoteAddress?: string; headers?: Record<string, string> },
  ) =>
    server().inject({
      method: 'POST',
      url: '/api/login',
      payload: { name: 'Nobody', password: 'wrong-password-1' },
      ...extra,
    });

  it('limits each visitor on their own, even though they all arrive on the connector’s address', async () => {
    await start(config(), new RateLimiter(5, 60_000, () => clock));
    for (let i = 0; i < 5; i++) expect((await fail(viaTunnel())).statusCode).toBe(401);
    expect((await fail(viaTunnel())).statusCode).toBe(429);
    // Someone else arriving through the same connector is not locked out with them.
    expect((await fail(viaTunnel({ 'x-forwarded-for': '198.51.100.4' }))).statusCode).toBe(401);
  });

  it('ignores a made-up forwarded address on a direct connection, so the limit can’t be dodged on the home network', async () => {
    await start(config(), new RateLimiter(5, 60_000, () => clock));
    const status: number[] = [];
    for (let i = 0; i < 7; i++)
      status.push(
        (
          await fail({
            remoteAddress: '192.168.1.50',
            headers: { 'x-forwarded-for': `203.0.113.${i + 1}` },
          })
        ).statusCode,
      );
    expect(status).toEqual([401, 401, 401, 401, 401, 429, 429]);
  });
});

describe('cookies', () => {
  const signIn = (extra: object) =>
    server().inject({
      method: 'POST',
      url: '/api/login',
      payload: { name: ADMIN_NAME, password: ADMIN_PASSWORD },
      ...extra,
    });
  it('is Secure and lasts 30 days over the tunnel on HTTPS, and is the old kind at home', async () => {
    await start(config());
    const remote = (await signIn(viaTunnel())).cookies.find((c) => c.name === 'pd_session')!;
    expect(remote.secure).toBe(true);
    expect(remote.maxAge).toBe(30 * 86400);
    const plain = (await signIn(viaTunnel({ 'x-forwarded-proto': 'http' }))).cookies.find(
      (c) => c.name === 'pd_session',
    )!;
    expect(plain.secure).toBeFalsy();
    const home = (
      await signIn({ remoteAddress: '192.168.1.50', headers: { 'x-forwarded-proto': 'https' } })
    ).cookies.find((c) => c.name === 'pd_session')!;
    expect(home.secure).toBeFalsy();
    expect(home.maxAge).toBe(180 * 86400);
  });
  it('a sign-in made through the tunnel stops working after 30 days, while the same sign-in at home would not', async () => {
    await start(config());
    const res = await signIn(viaTunnel());
    const cookie = `pd_session=${res.cookies.find((c) => c.name === 'pd_session')!.value}`;
    const ask = (extra: { remoteAddress?: string; headers?: Record<string, string> }) =>
      server().inject({
        method: 'GET',
        url: '/api/session',
        ...extra,
        headers: { ...extra.headers, cookie },
      });
    expect((await ask(viaTunnel())).statusCode).toBe(200);
    clock += 31 * 86400_000;
    expect((await ask(viaTunnel())).statusCode).toBe(401);
    expect((await ask({ remoteAddress: '192.168.1.50' })).statusCode).toBe(200);
  });
});

describe('what the tunnel may not reach', () => {
  it('refuses the admin’s screens, backup, restore and the first-admin set-up, and notes it', async () => {
    await start(config());
    for (const [method, url] of [
      ['GET', '/api/admin/accounts'],
      ['GET', '/api/backup'],
      ['POST', '/api/restore'],
      ['POST', '/api/setup'],
      ['GET', '/api/%61dmin/accounts'],
    ] as const) {
      const r = await server().inject({ method, url, ...viaTunnel() });
      expect(r.statusCode, url).toBe(403);
      expect(r.json().error, url).toMatch(/home Wi-Fi/);
    }
    const log = store!.db
      .prepare("SELECT COUNT(*) FROM signin_log WHERE result = 'blocked-remote'")
      .pluck()
      .get();
    // The last two ask for the same thing, from the same visitor, within a minute: one note.
    expect(log).toBe(4);
  });
  it('opens the admin’s routes (still needing a sign-in) only when REMOTE_ADMIN is on, and never the first-admin set-up', async () => {
    await start(config({ remoteAdmin: true }));
    expect(
      (await server().inject({ method: 'GET', url: '/api/admin/accounts', ...viaTunnel() }))
        .statusCode,
    ).toBe(401);
    expect(
      (await server().inject({ method: 'POST', url: '/api/setup', ...viaTunnel() })).statusCode,
    ).toBe(403);
  });
  it('is no different on the home network', async () => {
    await start(config());
    expect(
      (
        await server().inject({
          method: 'GET',
          url: '/api/admin/accounts',
          remoteAddress: '192.168.1.50',
        })
      ).statusCode,
    ).toBe(401);
  });
  it('with no tunnel set up, nothing changes: a made-up connector address gets nothing special', async () => {
    await start({ trustFrom: [], remoteAdmin: false });
    expect(
      (await server().inject({ method: 'GET', url: '/api/admin/accounts', remoteAddress: TUNNEL }))
        .statusCode,
    ).toBe(401);
  });
});

describe('Cloudflare Access', () => {
  const guarded = () => config({ access: { team: TEAM, aud: AUD } });
  const open = (t?: string) =>
    server().inject({
      method: 'GET',
      url: '/api/setup-state',
      ...viaTunnel(t === undefined ? {} : { 'cf-access-jwt-assertion': t }),
    });
  it('lets a request with Cloudflare’s own token through, and refuses everything else on the tunnel', async () => {
    await start(guarded());
    expect((await open(token())).statusCode).toBe(200);
    expect((await open()).statusCode).toBe(403);
    expect((await open('not.a.token')).statusCode).toBe(403);
    expect((await open(token({ exp: Math.floor(clock / 1000) - 10 }))).statusCode).toBe(403);
    expect((await open(token({ aud: ['someone-elses-app'] }))).statusCode).toBe(403);
    expect((await open(token({ iss: 'https://evil.cloudflareaccess.com' }))).statusCode).toBe(403);
    expect((await open(token({}, other.privateKey))).statusCode).toBe(403);
    expect((await open(token({}, keys.privateKey, 'unknown-key'))).statusCode).toBe(403);
    // A token with the right shape but the signature of a different message.
    const [h, p] = token().split('.');
    expect(
      (await open(`${h}.${p}.${Buffer.from('forged').toString('base64url')}`)).statusCode,
    ).toBe(403);
  });
  it('is not asked for on the home network', async () => {
    await start(guarded());
    expect(
      (
        await server().inject({
          method: 'GET',
          url: '/api/setup-state',
          remoteAddress: '192.168.1.50',
        })
      ).statusCode,
    ).toBe(200);
  });
  it('refuses when Cloudflare’s keys can’t be read, never lets anyone in', async () => {
    store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
    app = await buildApp({
      store,
      password: OLD,
      secret: 'k'.repeat(40),
      dataDir: dir,
      now: () => clock,
      remote: { ...guarded(), access: { team: 'unreachable-team', aud: AUD } },
      fetchFn: (async () => new Response('no', { status: 500 })) as unknown as typeof fetch,
    });
    const r = await server().inject({
      method: 'GET',
      url: '/api/setup-state',
      ...viaTunnel({ 'cf-access-jwt-assertion': token() }),
    });
    expect(r.statusCode).toBe(403);
  });
});

describe('keeping the family signed in when Cloudflare is slow', () => {
  it('uses the last good keys when a refresh fails, and gives up on a stalled fetch', async () => {
    store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
    let calls = 0;
    let working = true;
    const flaky = (async (_url: unknown, init?: { signal?: AbortSignal }) => {
      calls++;
      expect(init?.signal).toBeDefined(); // a stalled fetch is cut off, not waited on
      if (!working) return new Response('down', { status: 503 });
      return new Response(
        JSON.stringify({ keys: [{ ...keys.publicKey.export({ format: 'jwk' }), kid: 'k1' }] }),
      );
    }) as unknown as typeof fetch;
    app = await buildApp({
      store,
      password: OLD,
      secret: 'k'.repeat(40),
      dataDir: dir,
      now: () => clock,
      remote: config({ access: { team: 'staleteam', aud: AUD } }),
      fetchFn: flaky,
    });
    const ask = () =>
      server().inject({
        method: 'GET',
        url: '/api/setup-state',
        ...viaTunnel({
          'cf-access-jwt-assertion': token({
            iss: 'https://staleteam.cloudflareaccess.com',
            exp: Math.floor(clock / 1000) + 4 * 3600,
          }),
        }),
      });
    expect((await ask()).statusCode).toBe(200);
    clock += 2 * 3600_000; // the hour is up, and Cloudflare is down
    working = false;
    expect((await ask()).statusCode).toBe(200);
    expect(calls).toBe(2);
  });
  it('does not fetch again for every request that names a key it has never heard of', async () => {
    store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
    let calls = 0;
    const counting = (async () => {
      calls++;
      return new Response(
        JSON.stringify({ keys: [{ ...keys.publicKey.export({ format: 'jwk' }), kid: 'k1' }] }),
      );
    }) as unknown as typeof fetch;
    app = await buildApp({
      store,
      password: OLD,
      secret: 'k'.repeat(40),
      dataDir: dir,
      now: () => clock,
      remote: config({ access: { team: 'strangersteam', aud: AUD } }),
      fetchFn: counting,
    });
    for (let i = 0; i < 6; i++)
      await server().inject({
        method: 'GET',
        url: '/api/setup-state',
        ...viaTunnel({
          'cf-access-jwt-assertion': token(
            { iss: 'https://strangersteam.cloudflareaccess.com' },
            keys.privateKey,
            'never-heard-of-it',
          ),
        }),
      });
    expect(calls).toBeLessThanOrEqual(1);
  });
  it('notes a refused request only once a minute, however many are sent', async () => {
    await start(config());
    for (let i = 0; i < 10; i++)
      await server().inject({ method: 'GET', url: '/api/admin/accounts', ...viaTunnel() });
    expect(
      store!.db
        .prepare("SELECT COUNT(*) FROM signin_log WHERE result = 'blocked-remote'")
        .pluck()
        .get(),
    ).toBe(1);
  });
});

describe('headers', () => {
  it('every answer carries the security headers, and HSTS only when it came over HTTPS', async () => {
    await start(config());
    const home = await server().inject({
      method: 'GET',
      url: '/api/session',
      remoteAddress: '192.168.1.50',
    });
    expect(home.headers['content-security-policy']).toMatch(/default-src 'self'/);
    expect(home.headers['content-security-policy']).toMatch(/frame-ancestors 'none'/);
    expect(home.headers['x-frame-options']).toBe('DENY');
    expect(home.headers['x-content-type-options']).toBe('nosniff');
    expect(home.headers['referrer-policy']).toBe('same-origin');
    expect(home.headers['strict-transport-security']).toBeUndefined();
    const remote = await server().inject({ method: 'GET', url: '/api/session', ...viaTunnel() });
    expect(remote.headers['strict-transport-security']).toMatch(/max-age=31536000/);
  });
});

describe('passwords', () => {
  it('needs 10 characters, and refuses the ones everyone tries first', () => {
    expect(passwordProblem('abcdefghi')).toMatch(/at least 10/);
    expect(passwordProblem('Password123')).toMatch(/people try first/);
    expect(passwordProblem('admin12345')).toMatch(/people try first/);
    expect(passwordProblem('aaaaaaaaaaaa')).toMatch(/people try first/);
    expect(passwordProblem('a quiet pond at dawn')).toBeUndefined();
    expect(passwordProblem(undefined)).toMatch(/at least 10/);
  });
});
