import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { setUpAdmin } from './signin.js';
import { openDatabase } from '../src/db/open.js';
import { DbStore } from '../src/db/store.js';

let dir: string;
let app: FastifyInstance;
let store: DbStore;
let cookie = '';
beforeEach(async () => {
  process.env.NODE_ENV = 'test';
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-dup-'));
  store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
  app = await buildApp({ store, password: 'pw-pw-pw-pw', secret: 'x'.repeat(40), dataDir: dir });
  cookie = await setUpAdmin(app, 'pw-pw-pw-pw');
});
afterEach(async () => {
  await app.close();
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('duplicating a diary into a new year', () => {
  it('does not carry over the school calendars chosen for the old year (they belong to that year)', async () => {
    const make = await app.inject({
      method: 'POST',
      url: '/api/diaries',
      headers: { cookie },
      payload: {
        year: 2027,
        startMonth: 1,
        orientation: 'portrait',
        title: 'Our 2027',
        themeId: 'classic',
      },
    });
    const id = (make.json() as { id: string }).id;
    const put = await app.inject({
      method: 'PUT',
      url: `/api/docs/${encodeURIComponent(`diary:${id}:settings`)}`,
      headers: { cookie, 'if-match': '0' },
      payload: {
        data: { title: 'Our 2027', showDst: false, schoolCalendarIds: ['c_aaa', 'c_bbb'] },
      },
    });
    expect(put.statusCode).toBe(200);
    const dup = await app.inject({
      method: 'POST',
      url: `/api/diaries/${id}/duplicate`,
      headers: { cookie },
      payload: { year: 2028 },
    });
    const newId = (dup.json() as { id: string }).id;
    const settings = await app.inject({
      method: 'GET',
      url: `/api/docs/${encodeURIComponent(`diary:${newId}:settings`)}`,
      headers: { cookie },
    });
    const data = (settings.json() as { data: Record<string, unknown> }).data;
    expect(data.showDst).toBe(false); // the rest of the settings are copied
    expect(data.title).toBe('Our 2028');
    expect('schoolCalendarIds' in data).toBe(false); // the new year starts with its own choice
  });
});
