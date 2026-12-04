import { describe, expect, it } from 'vitest';
import {
  estimateBytes,
  describeSize,
  printInstruction,
  startExport,
  watchExport,
  type ExportView,
} from './exports.js';
import { markUp } from './reachability.js';

const view = (status: ExportView['status'], page = 0): ExportView => ({
  id: 'x_1',
  diaryId: 'd1',
  kind: 'proof',
  status,
  page,
  total: 4,
  bytes: 0,
  fileName: 'x.pdf',
  warnings: [],
  notes: [],
  createdAt: '',
});

describe('export requests', () => {
  it('sends the choice with the print setting, and returns the job id', async () => {
    markUp();
    let sent: unknown;
    const fetchFn = (async (_u: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ jobId: 'x_abc' }), { status: 202 });
    }) as unknown as typeof fetch;
    expect(
      await startExport('d1', { kind: 'proof', proofPages: 4, proofWeeks: [1] }, fetchFn),
    ).toEqual({ jobId: 'x_abc' });
    expect(sent).toMatchObject({
      kind: 'proof',
      proofPages: 4,
      proofWeeks: [1],
      profileId: 'officeworks-bound',
    });
  });
  it('passes on the reason in plain words when it is refused', async () => {
    markUp();
    const fetchFn = (async () =>
      new Response(JSON.stringify({ error: 'A proof has 4, 6 or 8 pages.' }), {
        status: 400,
      })) as unknown as typeof fetch;
    expect(await startExport('d1', { kind: 'proof' }, fetchFn)).toEqual({
      error: 'A proof has 4, 6 or 8 pages.',
    });
  });
});

describe('watching an export', () => {
  function timers() {
    const queue: (() => void)[] = [];
    return {
      setTimer: (fn: () => void) => (queue.push(fn), queue.length),
      clearTimer: () => queue.splice(0),
      run: async () => {
        await queue.shift()?.();
        await new Promise((r) => setTimeout(r, 0));
      },
      queue,
    };
  }
  it('asks again until the job is done, then stops', async () => {
    markUp();
    const answers = [view('queued'), view('running', 2), view('running', 4), view('done', 4)];
    const seen: string[] = [];
    const t = timers();
    const fetchFn = (async () =>
      new Response(JSON.stringify(answers.shift()))) as unknown as typeof fetch;
    watchExport('x_1', (v) => seen.push(`${v?.status}:${v?.page}`), {
      fetchFn,
      setTimer: t.setTimer,
      clearTimer: t.clearTimer,
    });
    await new Promise((r) => setTimeout(r, 0));
    for (let i = 0; i < 6; i++) await t.run();
    expect(seen).toEqual(['queued:0', 'running:2', 'running:4', 'done:4']);
    expect(t.queue).toHaveLength(0);
  });
  it('keeps watching through a busy server (a 500), and only a 404 ends the watch', async () => {
    markUp();
    const answers = [
      new Response('{}', { status: 502 }),
      new Response('{}', { status: 500 }),
      new Response(JSON.stringify(view('running', 3))),
      new Response(JSON.stringify(view('done', 4))),
    ];
    const seen: string[] = [];
    const t = timers();
    const fetchFn = (async () => answers.shift()!) as unknown as typeof fetch;
    watchExport('x_1', (v) => seen.push(String(v?.status)), {
      fetchFn,
      setTimer: t.setTimer,
      clearTimer: t.clearTimer,
    });
    await new Promise((r) => setTimeout(r, 0));
    for (let i = 0; i < 6; i++) await t.run();
    expect(seen).toEqual(['running', 'done']); // the two failed polls were not reported as "gone"
  });

  it('ends when the server no longer knows the job, and a stop ends it early', async () => {
    markUp();
    const t = timers();
    const seen: unknown[] = [];
    const gone = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch;
    watchExport('x_1', (v) => seen.push(v), {
      fetchFn: gone,
      setTimer: t.setTimer,
      clearTimer: t.clearTimer,
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual([undefined]);
    expect(t.queue).toHaveLength(0);
    const running = (async () =>
      new Response(JSON.stringify(view('running', 1)))) as unknown as typeof fetch;
    const stop = watchExport('x_1', (v) => seen.push(v), {
      fetchFn: running,
      setTimer: t.setTimer,
      clearTimer: t.clearTimer,
    });
    await new Promise((r) => setTimeout(r, 0));
    stop();
    const n = seen.length;
    await t.run();
    expect(seen.length).toBe(n);
  });
});

describe('what the screen says', () => {
  it('estimates size from the page count, in plain units', () => {
    expect(describeSize(estimateBytes(116))).toBe('104 MB');
    expect(describeSize(estimateBytes(4))).toBe('3.6 MB');
  });
  it('says how to flip the paper for each shape', () => {
    expect(printInstruction('portrait')).toContain('long edge');
    expect(printInstruction('landscape')).toContain('short edge');
  });
});
