import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OFFICEWORKS_BOUND, buildDemoDoc } from '@photo-diary/renderer';
import { buildApp } from '../src/app.js';
import { setUpAdmin } from './signin.js';
import { openDatabase } from '../src/db/open.js';
import { DbStore } from '../src/db/store.js';
import { demoImageBytes } from '../src/dev/demoImages.js';
import { ExportError, type ExportRequest } from '../src/export/job.js';
import { ExportJobs, KEEP_EXPORTS, MAX_WAITING, type ExportRunner } from '../src/export/jobs.js';
import { inProcessRunner } from '../src/export/runners.js';
import { quick } from './helpers.js';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-jobs-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const doc = buildDemoDoc();
const proof: ExportRequest = { kind: 'proof', proofPages: 4, proofWeeks: [2] };

/** A runner that writes a tiny file and waits for the test to let it finish. */
function controlled() {
  const gates: (() => void)[] = [];
  const started: string[] = [];
  const runner: ExportRunner = async ({ outFile, onProgress, request }) => {
    started.push(request.kind);
    onProgress(1, 4);
    await new Promise<void>((r) => gates.push(r));
    fs.writeFileSync(outFile, 'pdf');
    return { pages: 4, bytes: 3, warnings: [], notes: [], fileName: 'Photo-Diary-2027-Proof.pdf' };
  };
  return { runner, started, release: () => gates.shift()?.() };
}
const tick = () => new Promise((r) => setTimeout(r, 5));

describe('the export job manager', () => {
  it('runs one job at a time and queues the next behind it', async () => {
    const c = controlled();
    const jobs = new ExportJobs(dir, c.runner);
    const a = jobs.start('d1', doc, proof, OFFICEWORKS_BOUND);
    const b = jobs.start('d1', doc, { kind: 'full' }, OFFICEWORKS_BOUND);
    await tick();
    expect(a.status).toBe('running');
    expect(a.page).toBe(1);
    expect(b.status).toBe('queued');
    expect(c.started).toEqual(['proof']);
    c.release();
    await tick();
    expect(a.status).toBe('done');
    expect(b.status).toBe('running');
    c.release();
    await jobs.whenIdle();
    expect(b.status).toBe('done');
    expect(jobs.filePath(b.id)).toBeTruthy();
  });

  it('says so, in plain words, when too many are waiting, and when the request itself is wrong', async () => {
    const c = controlled();
    const jobs = new ExportJobs(dir, c.runner);
    jobs.start('d1', doc, proof, OFFICEWORKS_BOUND);
    for (let i = 0; i < MAX_WAITING; i++) jobs.start('d1', doc, proof, OFFICEWORKS_BOUND);
    expect(() => jobs.start('d1', doc, proof, OFFICEWORKS_BOUND)).toThrow(
      /Several exports are already waiting/,
    );
    expect(() => jobs.start('d1', doc, { kind: 'cover' }, OFFICEWORKS_BOUND)).toThrow(ExportError);
    for (let i = 0; i <= MAX_WAITING; i++) {
      c.release();
      await tick();
    }
  });

  it('shows a plain message when a job fails and leaves no file; an unexpected failure gives a calm one', async () => {
    let n = 0;
    const jobs = new ExportJobs(dir, async ({ outFile }) => {
      fs.writeFileSync(`${outFile}.part`, 'half');
      if (++n === 1) throw new ExportError('A photo used in the diary can’t be found.');
      throw new Error('ENOSPC: secret internal detail');
    });
    const a = jobs.start('d1', doc, proof, OFFICEWORKS_BOUND);
    await jobs.whenIdle();
    expect(a).toMatchObject({
      status: 'failed',
      error: 'A photo used in the diary can’t be found.',
    });
    const b = jobs.start('d1', doc, proof, OFFICEWORKS_BOUND);
    await jobs.whenIdle();
    expect(b.status).toBe('failed');
    expect(b.error).toMatch(/Nothing was changed, so you can try again/);
    expect(b.error).not.toMatch(/ENOSPC/);
    expect(fs.readdirSync(path.join(dir, 'exports'))).toEqual([]);
  });

  it('keeps the newest five exports, and lists them again after a restart, removing a half-written file', async () => {
    let t = Date.parse('2026-11-20T09:00:00Z');
    const now = () => new Date((t += 60_000));
    const make = async () =>
      new ExportJobs(
        dir,
        async ({ outFile }) => {
          fs.writeFileSync(outFile, 'pdf');
          return { pages: 4, bytes: 3, warnings: [], notes: [], fileName: 'x.pdf' };
        },
        now,
      );
    const jobs = await make();
    const ids: string[] = [];
    for (let i = 0; i < KEEP_EXPORTS + 2; i++) {
      ids.push(jobs.start('d1', doc, proof, OFFICEWORKS_BOUND).id);
      await jobs.whenIdle();
    }
    const left = jobs.list('d1').map((j) => j.id);
    expect(left).toHaveLength(KEEP_EXPORTS);
    expect(left).toEqual(ids.slice(-KEEP_EXPORTS).reverse());
    expect(
      fs.readdirSync(path.join(dir, 'exports')).filter((f) => f.endsWith('.pdf')),
    ).toHaveLength(KEEP_EXPORTS);
    // The server restarts, with an export half written when it stopped.
    fs.writeFileSync(path.join(dir, 'exports', 'x_deadbeefdead.pdf.part'), 'half');
    const again = await make();
    expect(again.list('d1').map((j) => j.id)).toEqual(left);
    expect(fs.existsSync(path.join(dir, 'exports', 'x_deadbeefdead.pdf.part'))).toBe(false);
    expect(again.filePath(left[0]!)).toBeTruthy();
  });
});

describe('review fixes: the job manager', () => {
  it('removes a PDF that has no record beside it when the server starts (it would never be listed or counted)', () => {
    fs.mkdirSync(path.join(dir, 'exports'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'exports', 'x_aaaaaaaaaaaa.pdf'), 'orphan');
    new ExportJobs(dir, controlled().runner);
    expect(fs.readdirSync(path.join(dir, 'exports'))).toEqual([]);
  });

  it('keeps a failed export long enough to be read, even when later exports finish and five are already kept', async () => {
    let n = 0;
    const jobs = new ExportJobs(dir, async ({ outFile }) => {
      if (++n === 1) throw new ExportError('A photo used in the diary can’t be found.');
      fs.writeFileSync(outFile, 'pdf');
      return { pages: 4, bytes: 3, warnings: [], notes: [], fileName: 'x.pdf' };
    });
    const failed = jobs.start('d1', doc, proof, OFFICEWORKS_BOUND);
    await jobs.whenIdle();
    for (let i = 0; i < KEEP_EXPORTS + 2; i++) {
      jobs.start('d1', doc, proof, OFFICEWORKS_BOUND);
      await jobs.whenIdle();
    }
    expect(jobs.get(failed.id)).toMatchObject({
      status: 'failed',
      error: 'A photo used in the diary can’t be found.',
    });
  });

  it('forgets a failed export after an hour', async () => {
    let t = Date.parse('2026-11-20T09:00:00Z');
    const now = () => new Date(t);
    const jobs = new ExportJobs(
      dir,
      async () => {
        throw new ExportError('no');
      },
      now,
    );
    const failed = jobs.start('d1', doc, proof, OFFICEWORKS_BOUND);
    await jobs.whenIdle();
    t += 61 * 60 * 1000;
    jobs.start('d1', doc, proof, OFFICEWORKS_BOUND);
    await jobs.whenIdle();
    expect(jobs.get(failed.id)).toBeUndefined();
  });

  it('close() stops a running export and drops the waiting ones, so shutting down never leaves a worker going', async () => {
    let aborted = false;
    const jobs = new ExportJobs(
      dir,
      ({ signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            aborted = true;
            reject(new ExportError('stopped'));
          });
        }),
    );
    const running = jobs.start('d1', doc, proof, OFFICEWORKS_BOUND);
    const waiting = jobs.start('d1', doc, proof, OFFICEWORKS_BOUND);
    await tick();
    await jobs.close();
    expect(aborted).toBe(true);
    expect(running.status).toBe('failed');
    expect(waiting.status).toBe('failed');
    expect(() => jobs.start('d1', doc, proof, OFFICEWORKS_BOUND)).toThrow(/shutting down/);
  });
});

describe('the export routes', () => {
  let app: FastifyInstance;
  let store: DbStore;
  let cookie = '';
  const PASSWORD = 'correct horse battery';

  beforeEach(async () => {
    process.env.NODE_ENV = 'test';
    store = new DbStore(() => openDatabase({ dataDir: dir, appVersion: 'test' }));
    const real = inProcessRunner(dir, async (id) => demoImageBytes(id));
    app = await buildApp({
      store,
      password: PASSWORD,
      secret: 'x'.repeat(40),
      dataDir: dir,
      // A low dpi keeps the tests quick; sizes in mm and page counts don't depend on it.
      exportRunner: (a) => real({ ...a, profile: quick(40) }),
    });
    cookie = await setUpAdmin(app, PASSWORD);
  });
  afterEach(async () => {
    await app.close();
    store.close();
  });

  const call = (method: 'GET' | 'POST', url: string, payload?: object, withCookie = true) =>
    app.inject({ method, url, payload, headers: withCookie ? { cookie } : {} });
  const makeDiary = async (extra: object = {}) =>
    (
      (
        await call('POST', '/api/diaries', {
          year: 2027,
          startMonth: 1,
          orientation: 'portrait',
          title: 'T',
          themeId: 'classic',
          ...extra,
        })
      ).json() as { id: string }
    ).id;
  async function waitDone(id: string) {
    for (let i = 0; i < 6000; i++) {
      const j = (await call('GET', `/api/exports/${id}`)).json() as {
        status: string;
        error?: string;
        page?: number;
      };
      if (j.status === 'done' || j.status === 'failed') return j;
      await tick();
    }
    throw new Error(
      'the export never finished: ' +
        JSON.stringify((await call('GET', `/api/exports/${id}`)).json()),
    );
  }

  it('needs the login on every export route', async () => {
    for (const [m, u] of [
      ['POST', '/api/diaries/d_x/exports'],
      ['GET', '/api/diaries/d_x/exports'],
      ['GET', '/api/exports/x_aaaaaaaaaaaa'],
      ['GET', '/api/exports/x_aaaaaaaaaaaa/file'],
    ] as const)
      expect((await call(m, u, undefined, false)).statusCode, u).toBe(401);
  });

  it('makes a proof, reports it done, and serves the PDF under its proper name', async () => {
    const id = await makeDiary();
    const start = await call('POST', `/api/diaries/${id}/exports`, {
      kind: 'proof',
      proofPages: 4,
      proofWeeks: [3],
    });
    expect(start.statusCode).toBe(202);
    const { jobId } = start.json() as { jobId: string };
    expect(jobId).toMatch(/^x_[a-f0-9]{12}$/);
    const done = (await waitDone(jobId)) as {
      status: string;
      total: number;
      page: number;
      fileName: string;
      bytes: number;
    };
    expect(done).toMatchObject({
      status: 'done',
      total: 4,
      page: 4,
      fileName: 'Photo-Diary-2027-Proof.pdf',
    });
    const file = await call('GET', `/api/exports/${jobId}/file`);
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.headers['content-disposition']).toContain('Photo-Diary-2027-Proof.pdf');
    const pdf = await PDFDocument.load(file.rawPayload);
    expect(pdf.getPageCount()).toBe(4);
    const listed = (await call('GET', `/api/diaries/${id}/exports`)).json() as {
      exports: { id: string }[];
    };
    expect(listed.exports.map((e) => e.id)).toEqual([jobId]);
  });

  it('makes a full diary: 116 pages combined; 114 inside and a 2-page cover file when separate', async () => {
    const combined = await makeDiary();
    const a = (
      (await call('POST', `/api/diaries/${combined}/exports`, { kind: 'full' })).json() as {
        jobId: string;
      }
    ).jobId;
    await waitDone(a);
    expect(
      (
        await PDFDocument.load((await call('GET', `/api/exports/${a}/file`)).rawPayload)
      ).getPageCount(),
    ).toBe(116);
    const sep = await makeDiary();
    await app.inject({
      method: 'PATCH',
      url: `/api/diaries/${sep}`,
      payload: { coverMode: 'separate' },
      headers: { cookie },
    });
    const inside = (
      (await call('POST', `/api/diaries/${sep}/exports`, { kind: 'full' })).json() as {
        jobId: string;
      }
    ).jobId;
    const cover = (
      (await call('POST', `/api/diaries/${sep}/exports`, { kind: 'cover' })).json() as {
        jobId: string;
      }
    ).jobId;
    await waitDone(inside);
    await waitDone(cover);
    expect(
      (
        await PDFDocument.load((await call('GET', `/api/exports/${inside}/file`)).rawPayload)
      ).getPageCount(),
    ).toBe(114);
    expect(
      (
        await PDFDocument.load((await call('GET', `/api/exports/${cover}/file`)).rawPayload)
      ).getPageCount(),
    ).toBe(2);
    expect((await call('GET', `/api/exports/${inside}`)).json()).toMatchObject({
      fileName: 'Photo-Diary-2027-Inside.pdf',
    });
  }, 120_000);

  it('refuses bad requests in plain words, and a diary that is not there', async () => {
    const id = await makeDiary();
    const bad = async (body: object) =>
      (await call('POST', `/api/diaries/${id}/exports`, body)).json() as { error: string };
    expect((await bad({ kind: 'nonsense' })).error).toMatch(/Choose a proof/);
    expect((await bad({ kind: 'proof', proofPages: 5 })).error).toMatch(/4, 6 or 8/);
    expect((await bad({ kind: 'proof', proofPages: 4, proofWeeks: [null, ''] })).error).toMatch(
      /up to three weeks/,
    );
    expect((await bad({ kind: 'proof', proofPages: 8, proofWeeks: [1, 2, 3, 4] })).error).toMatch(
      /up to three weeks/,
    );
    expect((await bad({ kind: 'proof', proofPages: 8, proofWeeks: 'all' })).error).toMatch(
      /up to three weeks/,
    );
    expect((await bad({ kind: 'proof', proofPages: 6, proofWeeks: [1] })).error).toMatch(
      /room for 2 week spreads/,
    );
    expect((await bad({ kind: 'cover' })).error).toMatch(/Cover printed on its own/);
    expect((await bad({ kind: 'full', profileId: 'professional' })).error).toMatch(
      /isn’t available/,
    );
    expect((await call('POST', '/api/diaries/d_nope/exports', { kind: 'full' })).statusCode).toBe(
      404,
    );
    expect((await call('GET', '/api/exports/x_000000000000')).statusCode).toBe(404);
    expect((await call('GET', '/api/exports/..%2F..%2Fetc/file')).statusCode).toBe(404);
  });

  it('a photo that is missing from the library fails the export with a plain message', async () => {
    const id = await makeDiary();
    const put = await app.inject({
      method: 'PUT',
      url: `/api/docs/${encodeURIComponent(`diary:${id}:week:1`)}`,
      payload: {
        data: {
          photo: { imageId: 'i_00000000000000000000', fit: 'fill', focus: { x: 50, y: 50 } },
        },
      },
      headers: { cookie, 'if-match': '0' },
    });
    expect(put.statusCode).toBe(200);
    // The real photo loader (not the demo one) looks in the data folder and doesn't find it.
    const { printBytesFrom } = await import('../src/export/runners.js');
    await expect(printBytesFrom(dir)('i_00000000000000000000', 'print')).rejects.toThrow(
      /can’t be found/,
    );
    await expect(printBytesFrom(dir)('../../etc/passwd', 'print')).rejects.toThrow(
      /isn’t in the photo library/,
    );
  });
});
