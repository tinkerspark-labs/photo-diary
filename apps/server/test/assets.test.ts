import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { setUpAdmin } from './signin.js';
import { openDatabase } from '../src/db/open.js';
import { DbStore } from '../src/db/store.js';

const PASSWORD = 'correct horse battery';
let dir: string;
let app: FastifyInstance;
let store: DbStore;
let cookie = '';

beforeEach(async () => {
  process.env.NODE_ENV = 'test';
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-assets-'));
  store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
  app = await buildApp({ store, password: PASSWORD, secret: 'x'.repeat(40), dataDir: dir });
  cookie = await setUpAdmin(app, PASSWORD);
});
afterEach(async () => {
  await app.close();
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const get = (url: string, withCookie = true) =>
  app.inject({ method: 'GET', url, headers: withCookie ? { cookie } : {} });

describe('preset fonts for the browser (G-15)', () => {
  it('needs the login', async () => {
    expect((await get('/api/fonts/preset', false)).statusCode).toBe(401);
    expect((await get('/api/fonts/preset/file/Inter/normal-400.ttf', false)).statusCode).toBe(401);
  });

  it('lists the families without saying where they were downloaded from', async () => {
    const body = (await get('/api/fonts/preset')).json() as {
      version: string;
      fonts: { family: string; weight: number; italic: boolean; file: string; source?: string }[];
    };
    expect(body.fonts.length).toBeGreaterThan(10);
    expect(body.fonts.every((f) => f.source === undefined)).toBe(true);
    expect(body.fonts.some((f) => f.family === 'Inter' && f.weight === 400)).toBe(true);
  });

  it('serves a listed file with a long cache, and nothing else', async () => {
    const list = (await get('/api/fonts/preset')).json() as { fonts: { file: string }[] };
    const res = await get(`/api/fonts/preset/file/${list.fonts[0]!.file}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toContain('immutable');
    expect(res.rawPayload.length).toBeGreaterThan(10_000);
    for (const bad of [
      '/api/fonts/preset/file/manifest.json',
      '/api/fonts/preset/file/../manifest.json',
      '/api/fonts/preset/file/..%2Fmanifest.json',
      '/api/fonts/preset/file/Inter/nothing.ttf',
    ])
      expect((await get(bad)).statusCode).toBe(404);
  });
});

describe('ids for new items (G-16)', () => {
  const post = (payload: Record<string, unknown>, withCookie = true) =>
    app.inject({ method: 'POST', url: '/api/ids', payload, headers: withCookie ? { cookie } : {} });

  it('needs the login', async () => {
    expect((await post({ kind: 'event' }, false)).statusCode).toBe(401);
  });

  it('makes distinct ids with a readable start', async () => {
    const { ids } = (await post({ kind: 'event', count: 30 })).json() as { ids: string[] };
    expect(ids).toHaveLength(30);
    expect(new Set(ids).size).toBe(30);
    expect(ids.every((i) => /^e_[a-f0-9]{12}$/.test(i))).toBe(true);
    const b = (await post({ kind: 'birthday' })).json() as { ids: string[] };
    expect(b.ids[0]).toMatch(/^b_/);
  });

  it('refuses an unknown kind and an unreasonable count, in plain words', async () => {
    const kind = await post({ kind: 'nonsense' });
    expect(kind.statusCode).toBe(400);
    expect((kind.json() as { error: string }).error).toMatch(/not one the diary knows/);
    for (const count of [0, 51, 1.5, 'lots'])
      expect((await post({ kind: 'event', count })).statusCode).toBe(400);
  });
});
