import { describe, expect, it } from 'vitest';
import { INGEST_CONCURRENCY, Limiter, ingestLimiter } from '../src/images/queue.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Limiter (ingest queue)', () => {
  it('allows two ingests at once', () => {
    expect(INGEST_CONCURRENCY).toBe(2);
    expect(ingestLimiter.max).toBe(2);
  });
  it('never runs more than max at once, however many are queued', async () => {
    const q = new Limiter(2);
    let running = 0;
    let most = 0;
    await Promise.all(
      Array.from({ length: 10 }, () =>
        q.run(async () => {
          running++;
          most = Math.max(most, running);
          await sleep(5);
          running--;
        }),
      ),
    );
    expect(most).toBe(2);
    expect(q.peakInFlight).toBe(2);
    expect(q.inFlight).toBe(0);
    expect(q.queued).toBe(0);
  });
  it('starts jobs in the order they arrived', async () => {
    const q = new Limiter(2);
    const started: number[] = [];
    await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        q.run(async () => {
          started.push(i);
          await sleep(3);
        }),
      ),
    );
    expect(started).toEqual([0, 1, 2, 3, 4, 5]);
  });
  it('a failing job frees its place and the error reaches its caller', async () => {
    const q = new Limiter(1);
    const bad = q.run(async () => {
      throw new Error('boom');
    });
    const good = q.run(async () => 'ok');
    await expect(bad).rejects.toThrow('boom');
    await expect(good).resolves.toBe('ok');
    expect(q.inFlight).toBe(0);
  });
  it('rejects a limit that is not a whole number of 1 or more', () => {
    expect(() => new Limiter(0)).toThrow();
    expect(() => new Limiter(1.5)).toThrow();
  });
});

describe('Limiter hand-over (review fix)', () => {
  it('a new caller cannot slip in between a slot being freed and its waiter waking up', async () => {
    const q = new Limiter(1);
    let release!: () => void;
    const first = q.run(() => new Promise<void>((r) => (release = r)));
    let running = 0;
    let most = 0;
    const job = async () => {
      running++;
      most = Math.max(most, running);
      await sleep(5);
      running--;
    };
    const waiter = q.run(job);
    release(); // the first job finishes, which wakes the waiter...
    const latecomer = q.run(job); // ...and a brand-new caller arrives in the same turn
    await Promise.all([first, waiter, latecomer]);
    expect(most).toBe(1);
    expect(q.peakInFlight).toBe(1);
    expect(q.inFlight).toBe(0);
  });
  it('holds exactly max slots under a flood of arrivals while jobs finish', async () => {
    const q = new Limiter(2);
    let running = 0;
    let most = 0;
    const jobs: Promise<void>[] = [];
    for (let i = 0; i < 40; i++) {
      jobs.push(
        q.run(async () => {
          running++;
          most = Math.max(most, running);
          await Promise.resolve();
          await sleep(i % 3);
          running--;
        }),
      );
      if (i % 4 === 0) await sleep(1);
    }
    await Promise.all(jobs);
    expect(most).toBe(2);
  });
});
