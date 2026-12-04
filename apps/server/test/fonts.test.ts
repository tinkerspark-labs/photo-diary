import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FontLibrary, buildDemoDoc } from '@photo-diary/renderer';
import { buildApp } from '../src/app.js';
import { setUpAdmin } from './signin.js';
import { openDatabase } from '../src/db/open.js';
import { DbStore } from '../src/db/store.js';
import { loadCatalogue, searchCatalogue } from '../src/fonts/catalogue.js';
import { FontUnavailableError, ensureFamily, loadOverrideFonts } from '../src/fonts/families.js';
import { presetFontDir } from '../src/fonts/library.js';
import { ExportError } from '../src/export/job.js';
import { inProcessRunner } from '../src/export/runners.js';
import { demoImageBytes } from '../src/dev/demoImages.js';
import { quick } from './helpers.js';

const PASSWORD = 'correct horse battery';
const TTF = fs.readFileSync(path.join(presetFontDir(), 'Lato', 'normal-400.ttf'));

/** A stand-in for Google: CSS for what is asked, and one real font file for every address. */
function fakeGoogle(opts: { offline?: boolean; missing?: string[] } = {}) {
  const calls: string[] = [];
  const fn = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (opts.offline) throw new TypeError('offline');
    if (url.startsWith('https://fonts.googleapis.com/css2')) {
      const family = decodeURIComponent(/family=([^:&]+)/.exec(url)![1]!.replace(/\+/g, ' '));
      if (opts.missing?.includes(family)) return new Response('no', { status: 400 });
      const wanted = /@([\d,;]+)/.exec(url)![1]!.split(';');
      if (wanted.some((w) => w.startsWith('1,')) && family === 'Plain Font')
        return new Response('no', { status: 400 }); // this family has no italic
      const css = wanted
        .map((w) => {
          const [ital, wght] = w.split(',');
          return `@font-face {\n font-style: ${ital === '1' ? 'italic' : 'normal'};\n font-weight: ${wght};\n src: url(https://fonts.gstatic.com/fake/${ital}-${wght}.ttf) format('truetype');\n}`;
        })
        .join('\n');
      return new Response(css);
    }
    if (url.startsWith('https://fonts.gstatic.com/')) return new Response(TTF);
    if (url.startsWith('https://www.googleapis.com/webfonts/')) {
      return Response.json({
        items: [
          { family: 'Zilla Slab', category: 'serif' },
          { family: 'Bad/Name', category: 'serif' },
          { family: 'Zeyada', category: 'handwriting' },
        ],
      });
    }
    return new Response('?', { status: 404 });
  }) as typeof fetch;
  return { fn, calls };
}

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-fonts-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('the font list', () => {
  it('uses the built-in list when there is no key', async () => {
    const c = await loadCatalogue(dir, {});
    expect(c.source).toBe('bundled');
    expect(c.fonts.length).toBeGreaterThan(70);
    expect(c.fonts.length).toBeLessThan(120);
    expect(new Set(c.fonts.map((f) => f.family)).size).toBe(c.fonts.length);
  });

  it('fetches the full list with a key, keeps it for a week, and drops names it cannot use', async () => {
    const g = fakeGoogle();
    let now = 1_000_000;
    const first = await loadCatalogue(dir, { apiKey: 'k', fetchFn: g.fn, now: () => now });
    expect(first.source).toBe('google');
    expect(first.fonts.map((f) => f.family)).toEqual(['Zilla Slab', 'Zeyada']);
    now += 6 * 24 * 3600 * 1000;
    await loadCatalogue(dir, { apiKey: 'k', fetchFn: g.fn, now: () => now });
    expect(g.calls.filter((u) => u.includes('webfonts'))).toHaveLength(1);
    now += 2 * 24 * 3600 * 1000;
    await loadCatalogue(dir, { apiKey: 'k', fetchFn: g.fn, now: () => now });
    expect(g.calls.filter((u) => u.includes('webfonts'))).toHaveLength(2);
  });

  it('keeps what it had when Google cannot be reached, and falls back to the built-in list with nothing kept', async () => {
    const g = fakeGoogle();
    await loadCatalogue(dir, { apiKey: 'k', fetchFn: g.fn, now: () => 0 });
    const offline = fakeGoogle({ offline: true });
    const kept = await loadCatalogue(dir, {
      apiKey: 'k',
      fetchFn: offline.fn,
      now: () => 99 * 24 * 3600 * 1000,
    });
    expect(kept.fonts).toHaveLength(2);
    const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-fonts2-'));
    const none = await loadCatalogue(fresh, { apiKey: 'k', fetchFn: offline.fn });
    expect(none.source).toBe('bundled');
    fs.rmSync(fresh, { recursive: true, force: true });
  });

  it('searches by words in any order, one kind at a time, with names that start with the words first', async () => {
    const { fonts } = await loadCatalogue(dir, {});
    expect(searchCatalogue(fonts, 'garamond').map((f) => f.family)).toEqual(
      expect.arrayContaining(['EB Garamond', 'Cormorant Garamond']),
    );
    expect(searchCatalogue(fonts, 'gar')[0]!.family.toLowerCase()).toMatch(/^gar|garamond/);
    expect(
      searchCatalogue(fonts, '', 'handwriting').every((f) => f.category === 'handwriting'),
    ).toBe(true);
    expect(searchCatalogue(fonts, 'zzzz')).toEqual([]);
  });
});

describe('downloading a picked family', () => {
  it('gets regular, bold and italic, once, and then serves them without going back to Google', async () => {
    const g = fakeGoogle();
    const files = await ensureFamily(dir, 'Fake Font', g.fn);
    expect(files.map((f) => `${f.italic ? 'italic' : 'normal'}-${f.weight}`)).toEqual([
      'normal-400',
      'italic-400',
      'normal-700',
    ]);
    const before = g.calls.length;
    await ensureFamily(dir, 'Fake Font', g.fn);
    expect(g.calls.length).toBe(before);
  });

  it('keeps going without an italic, and refuses names that could wander off', async () => {
    const files = await ensureFamily(dir, 'Plain Font', fakeGoogle().fn);
    expect(files.every((f) => !f.italic)).toBe(true);
    await expect(ensureFamily(dir, '../etc', fakeGoogle().fn)).rejects.toThrow(
      FontUnavailableError,
    );
  });

  it('does not settle for the regular face after a dropped connection, so bold is fetched next time', async () => {
    const g = fakeGoogle();
    let drop = true;
    const flaky = (async (u: string | URL | Request, i?: RequestInit) => {
      if (drop && String(u).includes('gstatic')) throw new TypeError('dropped');
      return g.fn(u, i);
    }) as typeof fetch;
    await expect(ensureFamily(dir, 'Flaky Font', flaky)).rejects.toThrow(/couldn't be downloaded/);
    drop = false;
    const files = await ensureFamily(dir, 'Flaky Font', flaky);
    expect(files.some((f) => f.weight === 700)).toBe(true);
  });

  it('leaves no half-written font behind when a download stops', async () => {
    const g = fakeGoogle();
    const stops = (async (u: string | URL | Request, i?: RequestInit) => {
      if (String(u).includes('gstatic')) throw new TypeError('stopped');
      return g.fn(u, i);
    }) as typeof fetch;
    await expect(ensureFamily(dir, 'Stopped Font', stops)).rejects.toThrow();
    const left = fs.existsSync(path.join(dir, 'fonts', 'Stopped-Font'))
      ? fs.readdirSync(path.join(dir, 'fonts', 'Stopped-Font'))
      : [];
    expect(left.filter((f) => f.endsWith('.ttf'))).toEqual([]);
  });

  it('says so in plain words when the font cannot be had', async () => {
    await expect(
      ensureFamily(dir, 'Nowhere Sans', fakeGoogle({ missing: ['Nowhere Sans'] }).fn),
    ).rejects.toThrow(/couldn't be downloaded/);
    await expect(
      ensureFamily(dir, 'Offline Font', fakeGoogle({ offline: true }).fn),
    ).rejects.toThrow(/reach the internet/);
  });

  it('puts the diary’s chosen fonts into the library, leaving preset ones alone', async () => {
    const lib = new FontLibrary();
    lib.add('Inter', 400, false, TTF);
    await loadOverrideFonts(
      dir,
      { heading: { family: 'Fake Font', weight: 700 }, body: { family: 'Inter', weight: 400 } },
      lib,
      fakeGoogle().fn,
    );
    expect(lib.has('Fake Font')).toBe(true);
    expect(lib.resolve({ family: 'Fake Font', weight: 700 })?.weight).toBe(700);
  });
});

describe('an export uses the fonts she picked', () => {
  const run = (family: string, fetchFn: typeof fetch) => {
    const doc = buildDemoDoc({});
    doc.fontOverrides = { heading: { family, weight: 700 } };
    return inProcessRunner(
      dir,
      async (id) => demoImageBytes(id),
      fetchFn,
    )({
      doc,
      request: { kind: 'proof', proofPages: 4, proofWeeks: [1] },
      profile: quick(40),
      outFile: path.join(dir, 'out.pdf'),
      signal: new AbortController().signal,
      onProgress: () => undefined,
    });
  };

  it('downloads the font first and makes the file', async () => {
    const r = await run('Fake Font', fakeGoogle().fn);
    expect(r.pages).toBe(4);
    expect(fs.existsSync(path.join(dir, 'out.pdf'))).toBe(true);
  });

  it('stops with a plain message, and no file, when the font cannot be downloaded', async () => {
    await expect(run('Offline Font', fakeGoogle({ offline: true }).fn)).rejects.toThrow(
      ExportError,
    );
    expect(fs.existsSync(path.join(dir, 'out.pdf'))).toBe(false);
  });
});

describe('the font routes', () => {
  let app: FastifyInstance;
  let store: DbStore;
  let cookie = '';
  beforeEach(async () => {
    process.env.NODE_ENV = 'test';
    store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
    app = await buildApp({
      store,
      password: PASSWORD,
      secret: 'x'.repeat(40),
      dataDir: dir,
      fetchFn: fakeGoogle().fn,
    });
    cookie = await setUpAdmin(app, PASSWORD);
  });
  afterEach(async () => {
    await app.close();
    store.close();
  });
  const get = (url: string, withCookie = true) =>
    app.inject({ method: 'GET', url, headers: withCookie ? { cookie } : {} });

  it('needs the login', async () => {
    expect((await get('/api/fonts/catalogue', false)).statusCode).toBe(401);
    expect((await get('/api/fonts/family/Fake%20Font', false)).statusCode).toBe(401);
  });

  it('lists fonts, marking the ones that ship with the diary', async () => {
    const body = (await get('/api/fonts/catalogue?q=lato')).json() as {
      source: string;
      fonts: { family: string; preset: boolean }[];
    };
    expect(body.source).toBe('bundled');
    expect(body.fonts[0]).toMatchObject({ family: 'Lato', preset: true });
    expect((await get('/api/fonts/catalogue?category=nonsense')).statusCode).toBe(400);
  });

  it('downloads a family on first ask and serves its files', async () => {
    const r = await get('/api/fonts/family/Fake%20Font');
    expect(r.statusCode).toBe(200);
    const body = r.json() as { files: { file: string }[] };
    expect(body.files.map((f) => f.file)).toContain('normal-400.ttf');
    const file = await get('/api/fonts/family/Fake%20Font/file/normal-400.ttf');
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('font/ttf');
    expect(file.rawPayload.length).toBe(TTF.length);
    expect((await get('/api/fonts/family/Fake%20Font/file/..%2F..%2Fdiary.db')).statusCode).toBe(
      404,
    );
    expect((await get('/api/fonts/family/Fake%20Font/file/bold.ttf')).statusCode).toBe(404);
    expect((await get('/api/fonts/family/..%2Fx')).statusCode).toBe(400);
  });
});
