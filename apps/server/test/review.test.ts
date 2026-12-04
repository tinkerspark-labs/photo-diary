import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { ADMIN_NAME, ADMIN_PASSWORD, setUpAdmin, signInAs } from './signin.js';
import { buildDiaryFromFolder } from '../src/cli/buildDiary.js';
import { createDiary } from '../src/db/diaries.js';
import { createList } from '../src/db/lists.js';
import { putDoc } from '../src/db/docs.js';
import { loadDiaryDoc } from '../src/db/loadDoc.js';
import { openDatabase, pruneSnapshots } from '../src/db/open.js';
import { DbStore } from '../src/db/store.js';
import { restoreBackup } from '../src/backup/restore.js';
import { createBackupStream } from '../src/backup/zip.js';
import { pipeline } from 'node:stream/promises';

let dir: string;
let app: FastifyInstance;
let store: DbStore;
let cookie: string;
beforeEach(async () => {
  process.env.NODE_ENV = 'test';
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-rev-'));
  store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
  app = await buildApp({ store, password: 'pw', secret: 's'.repeat(40), dataDir: dir });
  cookie = await setUpAdmin(app, 'pw');
});
afterEach(async () => {
  await app.close();
  try {
    store.close();
  } catch {
    /* closed */
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
const j = (
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  url: string,
  payload?: unknown,
  headers: Record<string, string> = {},
) => app.inject({ method, url, payload: payload as object, headers: { cookie, ...headers } });

describe('found in code review', () => {
  it('percent-encoded paths cannot skip the login (G-14)', async () => {
    for (const url of [
      '/%61pi/diaries',
      '/api%2Fdiaries',
      '/%61pi/backup',
      '/api/%64iaries',
      '/%2561pi/diaries',
      '/API/diaries',
    ]) {
      const r = await app.inject({ url });
      // Either refused, or the app's own page (never API data).
      if (r.statusCode === 200) expect(r.headers['content-type'], url).toContain('text/html');
      else expect([401, 404, 400], url).toContain(r.statusCode);
      expect(r.body, url).not.toContain('"diaries"');
    }
    expect((await app.inject({ method: 'POST', url: '/%61pi/restore' })).statusCode).not.toBe(200);
    expect((await signInAs(app, ADMIN_NAME, ADMIN_PASSWORD)).status).toBe(200);
  });

  it('pruning snapshots keeps the newest by time, not by version text', () => {
    const d = path.join(dir, 'snaps');
    fs.mkdirSync(d);
    const names = [
      'pre-upgrade-0.9.0-20261001-100000.db',
      'pre-upgrade-0.9.1-20261002-100000.db',
      'pre-upgrade-0.9.2-20261003-100000.db',
      'pre-upgrade-0.9.3-20261004-100000.db',
      'pre-upgrade-0.9.4-20261005-100000.db',
      'pre-upgrade-0.10.0-20261201-100000.db',
    ];
    for (const n of names) fs.writeFileSync(path.join(d, n), '');
    expect(pruneSnapshots(d, 'pre-upgrade-', 5)).toEqual(['pre-upgrade-0.9.0-20261001-100000.db']);
    expect(fs.readdirSync(d)).toContain('pre-upgrade-0.10.0-20261201-100000.db');
  });

  it('duplicating updates the title and hidden holidays, and says how many events were dropped', async () => {
    const { id } = (
      await j('POST', '/api/diaries', {
        year: 2028,
        orientation: 'portrait',
        title: 'Our Year 2028',
        themeId: 'classic',
      })
    ).json();
    await j(
      'PUT',
      `/api/docs/diary:${id}:settings`,
      { data: { title: 'Our Year 2028', hiddenHolidays: ['2028-01-26', '2028-02-29'] } },
      { 'if-match': '0' },
    );
    await j(
      'PUT',
      `/api/docs/diary:${id}:events`,
      {
        data: {
          items: [
            { id: 'a', date: '2028-02-29', text: 'Leap' },
            { id: 'b', date: '2028-03-01', text: 'Ok' },
          ],
        },
      },
      { 'if-match': '0' },
    );
    const copy = (await j('POST', `/api/diaries/${id}/duplicate`, { year: 2029 })).json();
    expect(copy.droppedEvents).toBe(1);
    const s = (await j('GET', `/api/docs/diary:${copy.id}:settings`)).json().data;
    expect(s.title).toBe('Our Year 2029');
    expect(s.hiddenHolidays).toEqual(['2029-01-26']);
  });

  it('a restore moves the sync counter forward so devices see the restored diary', async () => {
    const { id } = (
      await j('POST', '/api/diaries', {
        year: 2027,
        orientation: 'portrait',
        title: 't',
        themeId: 'classic',
      })
    ).json();
    await j(
      'PUT',
      `/api/docs/diary:${id}:week:1`,
      { data: { caption: 'old' } },
      { 'if-match': '0' },
    );
    const zip = path.join(dir, 'b.zip');
    await pipeline(createBackupStream(store.db, dir, 't'), fs.createWriteStream(zip));
    for (let rev = 1; rev <= 6; rev++)
      await j(
        'PUT',
        `/api/docs/diary:${id}:week:1`,
        { data: { caption: `new ${rev}` } },
        { 'if-match': String(rev) },
      );
    const phoneSince = (await j('GET', `/api/diaries/${id}/docs?since=0`)).json().seq as number; // the phone has read this far
    await restoreBackup({ zipFile: zip, dataDir: dir, store });
    const after = (await j('GET', `/api/diaries/${id}/docs?since=${phoneSince}`)).json();
    expect(after.docs.map((d: { key: string }) => d.key)).toContain(`diary:${id}:week:1`);
    expect(after.docs[0].data.caption).toBe('old');
    expect(after.seq).toBeGreaterThan(phoneSince);
    // New saves keep counting upward.
    const r = (
      await j('PUT', `/api/docs/diary:${id}:week:2`, { data: {} }, { 'if-match': '0' })
    ).json();
    expect(r.seq).toBeGreaterThan(after.seq);
  });

  it('malformed documents are refused plainly, not with a server error', async () => {
    const make = async (kind: string) =>
      ((await j('POST', '/api/lists', { kind, name: 'L' })).json() as { id: string }).id;
    const schools = await make('schools');
    const birthdays = await make('birthdays');
    for (const body of [
      { calendars: [null] },
      { calendars: [{ year: 2027, name: 'x' }] },
      { calendars: 'no' },
    ]) {
      const r = await j('PUT', `/api/docs/list:${schools}`, { data: body }, { 'if-match': '0' });
      expect(r.statusCode, JSON.stringify(body)).toBe(422);
    }
    expect(
      (
        await j(
          'PUT',
          `/api/docs/list:${birthdays}`,
          { data: { items: [null] } },
          { 'if-match': '0' },
        )
      ).statusCode,
    ).toBe(422);
  });

  it('notes pages are limited to what the page builder allows', async () => {
    const { id } = (
      await j('POST', '/api/diaries', {
        year: 2027,
        orientation: 'portrait',
        title: 't',
        themeId: 'classic',
      })
    ).json();
    expect((await j('PATCH', `/api/diaries/${id}`, { notesPages: 20 })).json().notesPages).toBe(4);
    expect((await j('PATCH', `/api/diaries/${id}`, { notesPages: 0 })).json().notesPages).toBe(4);
    expect((await j('PATCH', `/api/diaries/${id}`, { notesPages: 6 })).json().notesPages).toBe(6);
  });

  it("a July diary exports with the next year's school calendars too", () => {
    const d = createDiary(store.db, {
      year: 2027,
      startMonth: 7,
      orientation: 'portrait',
      title: 'J',
      themeId: 'classic',
    });
    const cal = (year: number) => ({
      calendars: [
        {
          id: `c${year}`,
          name: 'School',
          colour: '#336699',
          year,
          terms: [],
          schoolDays: [],
          importedFromAct: false,
        },
      ],
    });
    const list = createList(store.db, null, 'schools', 'School calendars');
    putDoc(store.db, {
      key: `list:${list}`,
      diaryId: null,
      ifMatch: 0,
      data: { calendars: [...cal(2027).calendars, ...cal(2028).calendars] },
    });
    expect(loadDiaryDoc(store.db, d.id)!.schoolCalendars.map((c) => c.year)).toEqual([2027, 2028]);
    const jan = createDiary(store.db, {
      year: 2027,
      orientation: 'portrait',
      title: 'J',
      themeId: 'classic',
    });
    expect(loadDiaryDoc(store.db, jan.id)!.schoolCalendars.map((c) => c.year)).toEqual([2027]);
  });

  it('Plan B gives a plain message for a bad start month or notes count', async () => {
    const photos = fs.mkdtempSync(path.join(dir, 'ph-'));
    for (const startMonth of [13, 0, Number.NaN])
      await expect(
        buildDiaryFromFolder({ photosDir: photos, year: 2027, out: 'x', startMonth }),
      ).rejects.toThrow(/start month must be a number from 1 to 12/);
    await expect(
      buildDiaryFromFolder({ photosDir: photos, year: 2027, out: 'x', notesPages: 99 }),
    ).rejects.toThrow(/notes pages must be from 2 to 8/);
  });
});
