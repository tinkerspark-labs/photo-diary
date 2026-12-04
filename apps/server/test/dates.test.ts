import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { setUpAdmin } from './signin.js';
import { parseDatesCsv, splitCsv, writeDatesCsv } from '../src/dates/csv.js';
import { openDatabase } from '../src/db/open.js';
import { DbStore } from '../src/db/store.js';

describe('the dates file (DD-30)', () => {
  it('reads every kind of row, with or without the header, comments, blank lines and Excel quirks', () => {
    const f = parseDatesCsv(
      '﻿type,date,text,extra\r\n' +
        '# a comment\r\n\r\n' +
        'title,,Our Year at the Lake,\r\n' +
        'owner,,Jess Morgan,\r\n' +
        'phone,,0400 000 000,\r\n' +
        'address,,12 Example Street,\r\n' +
        'address,,"Canberra, ACT 2600",\r\n' +
        'birthday,2022-01-04,Anna,anna.jpg\r\n' +
        'Birthday,--08-02,Nan,\r\n' +
        'birthday,2020-02-29,Leo\r\n' +
        'birthday,--02-29,Leap Pop\r\n' +
        'event,2027-03-20,"School fair, ""big one""",\r\n',
    );
    expect(f.errors).toEqual([]);
    expect(f.title).toBe('Our Year at the Lake');
    expect(f.owner).toBe('Jess Morgan');
    expect(f.phone).toBe('0400 000 000');
    expect(f.address).toEqual(['12 Example Street', 'Canberra, ACT 2600']);
    expect(f.birthdays).toEqual([
      { name: 'Anna', month: 1, day: 4, year: 2022 },
      { name: 'Nan', month: 8, day: 2 },
      { name: 'Leo', month: 2, day: 29, year: 2020 },
      { name: 'Leap Pop', month: 2, day: 29 },
    ]);
    expect(f.birthdayPhotoFiles).toEqual({ anna: 'anna.jpg' });
    expect(f.events).toEqual([{ date: '2027-03-20', text: 'School fair, "big one"' }]);
  });

  it('names the line and says what is wrong in plain English', () => {
    const f = parseDatesCsv(
      [
        'type,date,text',
        'event,2027-02-30,Bad day', // line 2
        'birthday,2023-02-29,Leo', // line 3: not a leap year
        'birthday,--13-01,Nobody', // line 4
        'birthday,2020-01-01,', // line 5
        'event,2027-03-01,', // line 6
        'party,2027-03-01,Fun', // line 7
        'event,,No date', // line 8
        'title,,', // line 9
      ].join('\n'),
    );
    expect(f.errors).toEqual([
      "Line 2: 2027-02-30 isn't a real date. Use the form 2027-03-20.",
      'Line 3: "2023-02-29" isn\'t a real date. Use 2022-01-04, or --01-04 if you don\'t know the year.',
      'Line 4: "--13-01" isn\'t a real date. Use 2022-01-04, or --01-04 if you don\'t know the year.',
      'Line 5: a birthday needs a name in the third column.',
      'Line 6: an event needs some text in the third column.',
      'Line 7: "party" isn\'t a kind of row. Use birthday, event, title, owner, phone, address.',
      'Line 8: an event needs a date. Use the form 2027-03-20.',
      'Line 9: a title row needs its text in the third column.',
    ]);
    expect(parseDatesCsv('event,2027-01-01,"never closed\nmore').errors[0]).toBe(
      'Line 1: a quote mark was opened but never closed.',
    );
  });

  it('counts lines correctly after a quoted line break', () => {
    const { records } = splitCsv('event,2027-01-01,"two\nlines"\nevent,2027-01-02,next');
    expect(records.map((r) => r.line)).toEqual([1, 3]);
  });

  it('round-trips through the writer, including commas, quotes and 29 Feb', () => {
    const data = {
      title: 'Ours, with "quotes"',
      owner: 'Jess',
      phone: '0400',
      address: ['1 A St', 'B, C'],
      birthdays: [
        { name: 'Anna', month: 1, day: 4, year: 2022 },
        { name: 'Leap', month: 2, day: 29 },
      ],
      events: [
        { date: '2027-06-01', text: 'Later' },
        { date: '2027-03-20', text: 'Fair, big' },
      ],
    };
    const back = parseDatesCsv(writeDatesCsv(data));
    expect(back.errors).toEqual([]);
    expect(back.title).toBe(data.title);
    expect(back.address).toEqual(data.address);
    expect(back.birthdays).toEqual(data.birthdays);
    expect(back.events).toEqual([...data.events].reverse()); // written in date order
  });
});

describe('importing and exporting dates in the app', () => {
  let dir: string;
  let app: FastifyInstance;
  let store: DbStore;
  let cookie: string;
  beforeEach(async () => {
    process.env.NODE_ENV = 'test';
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-dates-'));
    store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
    app = await buildApp({ store, password: 'pw', secret: 's'.repeat(40), dataDir: dir });
    cookie = await setUpAdmin(app, 'pw');
  });
  afterEach(async () => {
    await app.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const j = (
    method: 'GET' | 'POST' | 'PUT',
    url: string,
    payload?: unknown,
    headers: Record<string, string> = {},
  ) => app.inject({ method, url, payload: payload as object, headers: { cookie, ...headers } });
  const newDiary = async (year = 2027) =>
    (
      await j('POST', '/api/diaries', {
        year,
        orientation: 'portrait',
        title: `Diary ${year}`,
        themeId: 'classic',
      })
    ).json().id as string;
  const dump = () => ({
    docs: store.db.prepare('SELECT key, rev, data FROM docs ORDER BY key').all(),
    revisions: store.db.prepare('SELECT COUNT(*) FROM revisions').pluck().get(),
  });
  /** The key of the birthday list the app made or the test made. */
  const bkey = () =>
    store.db
      .prepare("SELECT key FROM docs WHERE key LIKE 'list:%' ORDER BY seq DESC")
      .pluck()
      .get() as string;
  const CSV =
    'title,,Our Year at the Lake\nowner,,Jess Morgan\nbirthday,2022-01-04,Anna\nbirthday,--08-02,Nan\nevent,2027-03-20,School fair\nevent,2027-09-04,Footy final\n';

  it('a preview shows what would be added and changes nothing', async () => {
    const id = await newDiary();
    const before = dump();
    const r = (await j('POST', `/api/diaries/${id}/dates/import`, { text: CSV })).json();
    expect(r.applied).toBe(false);
    expect(r.errors).toEqual([]);
    expect(r.add.birthdays.map((b: { name: string }) => b.name)).toEqual(['Anna', 'Nan']);
    expect(r.add.events).toHaveLength(2);
    expect(r.set).toEqual({ title: 'Our Year at the Lake', owner: 'Jess Morgan' });
    expect(dump()).toEqual(before);
  });

  it('applying adds new rows, each as its own saved version, and a second import adds nothing', async () => {
    const id = await newDiary();
    const r = (await j('POST', `/api/diaries/${id}/dates/import?apply=1`, { text: CSV })).json();
    expect(r.applied).toBe(true);
    expect(
      (await j('GET', `/api/docs/${bkey()}`))
        .json()
        .data.items.map((b: { name: string; id: string }) => [b.name, b.id.startsWith('b_')]),
    ).toEqual([
      ['Anna', true],
      ['Nan', true],
    ]);
    const events = (await j('GET', `/api/docs/diary:${id}:events`)).json();
    expect(events.rev).toBe(1);
    expect(events.data.items.map((e: { text: string }) => e.text)).toEqual([
      'School fair',
      'Footy final',
    ]);
    const settings = (await j('GET', `/api/docs/diary:${id}:settings`)).json().data;
    expect(settings.title).toBe('Our Year at the Lake');
    expect(settings.frontMatter.owner).toBe('Jess Morgan');
    expect(settings.cover.layout).toBe('full-photo'); // a complete settings document was created
    const hist = (
      await j('GET', `/api/docs/${encodeURIComponent(`diary:${id}:events`)}/history`)
    ).json().versions;
    expect(hist).toHaveLength(1);

    const again = (
      await j('POST', `/api/diaries/${id}/dates/import?apply=1`, { text: CSV })
    ).json();
    expect(again.add).toEqual({ birthdays: [], events: [] });
    expect(again.skipped.birthdays).toHaveLength(2);
    expect(again.set).toEqual({});
    expect((await j('GET', `/api/docs/diary:${id}:events`)).json().rev).toBe(1); // no new revision
  });

  it('never overwrites what she has typed, and never deletes', async () => {
    const id = await newDiary();
    await j(
      'PUT',
      `/api/docs/diary:${id}:settings`,
      {
        data: {
          ...(await (async () =>
            (await import('@photo-diary/renderer')).defaultSettings('My own title'))()),
          frontMatter: { owner: 'Me', phone: '', address: [], contactLines: 4 },
        },
      },
      { 'if-match': '0' },
    );
    await j(
      'PUT',
      `/api/docs/diary:${id}:events`,
      {
        data: {
          items: [
            { id: 'mine', date: '2027-03-20', text: 'school FAIR' },
            { id: 'other', date: '2027-04-01', text: 'Mine only' },
          ],
        },
      },
      { 'if-match': '0' },
    );
    const made = (await j('POST', '/api/lists', { kind: 'birthdays', name: 'Mine' })).json();
    await j(
      'PUT',
      `/api/docs/list:${made.id}`,
      {
        data: {
          items: [
            {
              id: 'x',
              name: 'anna',
              month: 1,
              day: 4,
              photo: { imageId: 'i_x', shape: 'round', focus: { x: 1, y: 2 } },
            },
          ],
        },
      },
      { 'if-match': '0' },
    );
    const r = (
      await j('POST', `/api/diaries/${id}/dates/import?apply=1`, {
        text: CSV + 'phone,,0400 111 222\n',
      })
    ).json();
    expect(r.keptOwn).toEqual(['title', 'owner']);
    expect(r.set).toEqual({ phone: '0400 111 222' });
    const s = (await j('GET', `/api/docs/diary:${id}:settings`)).json().data;
    expect([s.title, s.frontMatter.owner, s.frontMatter.phone]).toEqual([
      'My own title',
      'Me',
      '0400 111 222',
    ]);
    const ev = (await j('GET', `/api/docs/diary:${id}:events`)).json().data.items;
    expect(ev.map((e: { text: string }) => e.text)).toEqual([
      'school FAIR',
      'Mine only',
      'Footy final',
    ]); // her wording kept, duplicate skipped
    const b = (await j('GET', `/api/docs/list:${made.id}`)).json().data.items;
    // New birthdays go into the first list the diary shows (the one made with her first diary), so the one she typed in is untouched.
    expect(b.map((x: { name: string }) => x.name)).toEqual(['anna']);
    const first = (await j('GET', `/api/docs/${bkey()}`)).json().data.items;
    expect(first.map((x: { name: string }) => x.name)).toEqual(['Nan']);
    expect(b[0].photo.imageId).toBe('i_x'); // her photo is still there
  });

  it('a file with a problem is not applied at all, and says which lines to fix', async () => {
    const id = await newDiary();
    const before = dump();
    const r = await j('POST', `/api/diaries/${id}/dates/import?apply=1`, {
      text: 'event,2027-03-20,Fine\nevent,2027-02-30,Bad\n',
    });
    expect(r.statusCode).toBe(422);
    expect(r.json().errors).toEqual([
      "Line 2: 2027-02-30 isn't a real date. Use the form 2027-03-20.",
    ]);
    expect(dump()).toEqual(before);
    expect((await j('POST', `/api/diaries/${id}/dates/import`, {})).statusCode).toBe(400);
    expect((await j('POST', `/api/diaries/d_nope/dates/import`, { text: CSV })).statusCode).toBe(
      404,
    );
  });

  it('accepts the file as an upload too', async () => {
    const id = await newDiary();
    const b = '----csv';
    const payload = Buffer.from(
      `--${b}\r\nContent-Disposition: form-data; name="file"; filename="dates.csv"\r\nContent-Type: text/csv\r\n\r\n${CSV}\r\n--${b}--\r\n`,
    );
    const r = await app.inject({
      method: 'POST',
      url: `/api/diaries/${id}/dates/import?apply=1`,
      payload,
      headers: { cookie, 'content-type': `multipart/form-data; boundary=${b}` },
    });
    expect(r.json().add.events).toHaveLength(2);
  });

  it('every import change can be undone from the history (G-11)', async () => {
    const id = await newDiary();
    await j(
      'PUT',
      `/api/docs/diary:${id}:events`,
      { data: { items: [{ id: 'a', date: '2027-01-01', text: 'First' }] } },
      { 'if-match': '0' },
    );
    await j('POST', `/api/diaries/${id}/dates/import?apply=1`, {
      text: 'event,2027-05-05,Added\n',
    });
    const key = encodeURIComponent(`diary:${id}:events`);
    expect((await j('GET', `/api/docs/${key}`)).json().data.items).toHaveLength(2);
    expect(
      (await j('POST', `/api/docs/${key}/restore`, { rev: 1, baseRev: 2 }, {})).json().rev,
    ).toBe(3);
    expect(
      (await j('GET', `/api/docs/${key}`)).json().data.items.map((e: { text: string }) => e.text),
    ).toEqual(['First']);
  });

  it('export, then import into a fresh diary, reproduces the same dates', async () => {
    const a = await newDiary();
    await j('POST', `/api/diaries/${a}/dates/import?apply=1`, {
      text: CSV + 'address,,"1 Test St, Unit 2"\nphone,,0400 000 000\n',
    });
    const res = await j('GET', `/api/diaries/${a}/dates.csv`);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('Photo-Diary-2027-dates.csv');
    const b = await newDiary(2028);
    // A fresh list, so the birthdays are not already there.
    const k = bkey();
    store.db.prepare('DELETE FROM docs WHERE key = ?').run(k);
    store.db.prepare('DELETE FROM revisions WHERE doc_key = ?').run(k);
    await j('POST', `/api/diaries/${b}/dates/import?apply=1`, { text: res.body });
    const read = async (id: string) => ({
      s: (await j('GET', `/api/docs/diary:${id}:settings`)).json().data,
      e: (await j('GET', `/api/docs/diary:${id}:events`))
        .json()
        .data.items.map((x: { date: string; text: string }) => [x.date, x.text]),
    });
    const ra = await read(a);
    const rb = await read(b);
    expect(rb.e).toEqual(ra.e);
    expect(rb.s.frontMatter).toEqual(ra.s.frontMatter);
    expect(rb.s.title).toBe(ra.s.title);
    expect(
      (await j('GET', `/api/docs/${bkey()}`))
        .json()
        .data.items.map((x: { name: string; month: number; day: number; year?: number }) => [
          x.name,
          x.month,
          x.day,
          x.year,
        ]),
    ).toEqual([
      ['Anna', 1, 4, 2022],
      ['Nan', 8, 2, undefined],
    ]);
  });
});
