import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ServerUnreachableError } from './client.js';
import {
  POLL_DOWN_MS,
  POLL_UP_MS,
  checkNow,
  markUp,
  reachability,
  startMonitor,
} from './reachability.js';

const ok = (status = 200) => ({ ok: status < 400, status }) as Response;
const reachable = () => reachability.getState().reachable;

beforeEach(() => {
  vi.useFakeTimers();
  markUp();
});
afterEach(() => vi.useRealTimers());

describe('server unreachable: read-only, no offline cache (DD-05)', () => {
  it('a failed request marks the server unreachable, and the next good answer clears it', async () => {
    const down = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(api('/api/diaries', { fetchFn: down })).rejects.toBeInstanceOf(
      ServerUnreachableError,
    );
    expect(reachable()).toBe(false);
    await api('/api/diaries', { fetchFn: vi.fn().mockResolvedValue(ok()) }); // reads are still tried
    expect(reachable()).toBe(true);
  });

  it('a gateway error counts as unreachable; an ordinary error does not', async () => {
    await expect(
      api('/api/x', { fetchFn: vi.fn().mockResolvedValue(ok(502)) }),
    ).rejects.toBeInstanceOf(ServerUnreachableError);
    expect(reachable()).toBe(false);
    markUp();
    const res = await api('/api/x', { fetchFn: vi.fn().mockResolvedValue(ok(409)) });
    expect(res.status).toBe(409); // a 409 is the sync conflict, handled by the caller
    expect(reachable()).toBe(true);
  });

  it('while unreachable nothing that changes data is even sent', async () => {
    await expect(
      api('/api/x', { fetchFn: vi.fn().mockRejectedValue(new TypeError('x')) }),
    ).rejects.toThrow();
    const fetchFn = vi.fn().mockResolvedValue(ok());
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      await expect(
        api('/api/docs/birthdays', { method, body: { a: 1 }, fetchFn }),
      ).rejects.toBeInstanceOf(ServerUnreachableError);
    }
    expect(fetchFn).not.toHaveBeenCalled(); // no queue either: it is simply refused (G-08)
    const err = await api('/api/x', { method: 'PUT', fetchFn }).catch((e: Error) => e);
    expect((err as Error).message).toBe(
      'The diary can’t be reached right now, so nothing was changed.',
    );
  });

  it('sends the save, with its version header, when the server is there', async () => {
    const fetchFn = vi.fn().mockResolvedValue(ok());
    await api('/api/docs/birthdays', {
      method: 'PUT',
      body: { data: {} },
      headers: { 'If-Match': '3' },
      fetchFn,
    });
    const [, init] = fetchFn.mock.calls[0]!;
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'If-Match': '3' });
    expect(init.credentials).toBe('same-origin');
    expect(init.body).toBe('{"data":{}}');
  });

  it('the health check marks it down and up', async () => {
    expect(await checkNow(vi.fn().mockRejectedValue(new TypeError('x')))).toBe(false);
    expect(reachable()).toBe(false);
    expect(await checkNow(vi.fn().mockResolvedValue(ok()))).toBe(true);
    expect(reachable()).toBe(true);
    expect(await checkNow(vi.fn().mockResolvedValue(ok(503)))).toBe(false);
  });

  it('keeps trying quietly: every 20 s when well, every 4 s when not, and stops when told', async () => {
    let up = true;
    const fetchFn = vi.fn(async () => {
      if (!up) throw new TypeError('x');
      return ok();
    });
    const target = new EventTarget() as unknown as Pick<
      Window,
      'addEventListener' | 'removeEventListener'
    >;
    const stop = startMonitor({ fetchFn: fetchFn as unknown as typeof fetch, target });
    await vi.advanceTimersByTimeAsync(POLL_UP_MS);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(reachable()).toBe(true);
    up = false;
    await vi.advanceTimersByTimeAsync(POLL_UP_MS);
    expect(reachable()).toBe(false);
    const calls = fetchFn.mock.calls.length;
    await vi.advanceTimersByTimeAsync(POLL_DOWN_MS * 3);
    expect(fetchFn.mock.calls.length).toBe(calls + 3);
    up = true;
    await vi.advanceTimersByTimeAsync(POLL_DOWN_MS);
    expect(reachable()).toBe(true); // the banner clears by itself
    stop();
    const after = fetchFn.mock.calls.length;
    await vi.advanceTimersByTimeAsync(POLL_UP_MS * 3);
    expect(fetchFn.mock.calls.length).toBe(after);
  });

  it('checks straight away when the window is focused or the device comes back online', async () => {
    const fetchFn = vi.fn().mockResolvedValue(ok());
    const target = new EventTarget();
    const stop = startMonitor({
      fetchFn,
      target: target as unknown as Pick<Window, 'addEventListener' | 'removeEventListener'>,
    });
    target.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    target.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    stop();
    target.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});
