import { beforeEach, describe, expect, it } from 'vitest';
import { createIdPool } from './ids.js';
import { markUp } from './reachability.js';

let calls: unknown[];
let counter: number;
const fake = (async (_p: unknown, init: RequestInit) => {
  const { count } = JSON.parse(String(init.body)) as { count: number };
  calls.push(JSON.parse(String(init.body)));
  return new Response(
    JSON.stringify({
      ids: Array.from({ length: count }, () => `e_${String(++counter).padStart(12, '0')}`),
    }),
    { status: 200 },
  );
}) as unknown as typeof fetch;

beforeEach(() => {
  markUp();
  calls = [];
  counter = 0;
});

describe('server-made ids (G-16)', () => {
  it('asks the server and hands out distinct ids from a pool', async () => {
    const pool = createIdPool(fake);
    const first = await pool.next('event');
    const second = await pool.next('event');
    expect(first).not.toBe(second);
    expect(calls).toEqual([{ kind: 'event', count: 10 }]);
  });
  it('tops the pool up before it runs out', async () => {
    const pool = createIdPool(fake);
    for (let i = 0; i < 9; i++) await pool.next('event');
    await new Promise((r) => setTimeout(r, 0));
    expect(calls.length).toBe(2);
  });
  it('never makes an id in the browser: a failed request is an error, not a fake id', async () => {
    const down = (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch;
    await expect(createIdPool(down).next('event')).rejects.toThrow(/couldn't make a new item/);
  });
});
