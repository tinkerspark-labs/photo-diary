import { beforeEach, describe, expect, it } from 'vitest';
import { createDocStore, KEEPALIVE_LIMIT, SAVE_DELAY_MS, summarise } from './docs.js';
import { FakeServer } from './fakeServer.js';
import { markDown, markUp, reachability } from './reachability.js';
import { session } from './sessionStore.js';

/** Timers the test moves by hand. */
function clock() {
  let now = 0;
  let next = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    setTimer: (fn: () => void, ms: number) => {
      const id = next++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimer: (id: unknown) => void timers.delete(id as number),
    advance: async (ms: number) => {
      now += ms;
      for (const [id, t] of [...timers]) {
        if (t.at <= now) {
          timers.delete(id);
          t.fn();
        }
      }
      await settle();
    },
    pending: () => timers.size,
  };
}
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};

const setDay = (text: string) => (cur: unknown) => ({
  ...((cur as object | null) ?? {}),
  text,
});

let server: FakeServer;
let c: ReturnType<typeof clock>;
let d: ReturnType<typeof createDocStore>;
const KEY = 'diary:d1:week:1';

beforeEach(() => {
  markUp();
  session.setState({ phase: 'in' });
  server = new FakeServer();
  c = clock();
  d = createDocStore({
    fetchFn: server.fetch as typeof fetch,
    setTimer: c.setTimer,
    clearTimer: c.clearTimer,
  });
});

describe('saving', () => {
  it('shows an edit at once and saves it once, about 800 ms after the last change', async () => {
    d.edit(KEY, setDay('Dentist'));
    expect(d.store.getState().docs[KEY]!.data).toEqual({ text: 'Dentist' });
    expect(summarise(d.store.getState())).toBe('saving');
    await c.advance(SAVE_DELAY_MS - 100);
    d.edit(KEY, setDay('Dentist at 3'));
    await c.advance(SAVE_DELAY_MS - 100);
    expect(server.puts()).toHaveLength(0); // the second edit restarted the wait
    await c.advance(200);
    expect(server.puts()).toHaveLength(1);
    expect(server.puts()[0]).toMatchObject({
      ifMatch: '0',
      body: { data: { text: 'Dentist at 3' } },
    });
    expect(d.store.getState().docs[KEY]).toMatchObject({ rev: 1, status: 'clean' });
    expect(summarise(d.store.getState())).toBe('saved');
  });

  it('sends the edit that was made while a save was in flight in the next save', async () => {
    d.edit(KEY, setDay('one'));
    const first = d.save(KEY);
    d.edit(KEY, setDay('two')); // typed while the first save is out
    await first;
    await c.advance(1);
    await settle();
    expect(server.puts().map((p) => (p.body as { data: { text: string } }).data.text)).toEqual([
      'one',
      'two',
    ]);
    expect(server.puts()[1]!.ifMatch).toBe('1');
    expect(d.store.getState().docs[KEY]!.status).toBe('clean');
  });
});

describe('never losing typing', () => {
  it('sends pending text when the page is hidden, with keepalive, and only once', async () => {
    const events = new Map<string, () => void>();
    const doc = {
      visibilityState: 'visible' as DocumentVisibilityState,
      addEventListener: (n: string, f: () => void) => void events.set(n, f),
      removeEventListener: () => {},
    };
    const win = {
      addEventListener: (n: string, f: () => void) => void events.set(n, f),
      removeEventListener: () => {},
      document: doc,
    };
    d.attach(win as never);
    d.edit(KEY, setDay('typed 100 ms ago'));
    await c.advance(100);
    expect(server.puts()).toHaveLength(0);
    doc.visibilityState = 'hidden';
    events.get('visibilitychange')!();
    await settle();
    expect(server.puts()).toHaveLength(1);
    expect(server.puts()[0]).toMatchObject({ keepalive: true, ifMatch: '0' });
    // The same text isn't sent again by pagehide or by the timer that was waiting.
    events.get('pagehide')!();
    await c.advance(SAVE_DELAY_MS * 2);
    expect(server.puts()).toHaveLength(1);
  });

  it('sends pending text on pagehide too', async () => {
    const events = new Map<string, () => void>();
    const win = {
      addEventListener: (n: string, f: () => void) => void events.set(n, f),
      removeEventListener: () => {},
    };
    d.attach(win as never);
    d.edit(KEY, setDay('bye'));
    events.get('pagehide')!();
    await settle();
    expect(server.puts()).toHaveLength(1);
    expect(server.puts()[0]!.keepalive).toBe(true);
  });

  it('sends pending text when she moves to another page (flush)', async () => {
    d.edit(KEY, setDay('before moving on'));
    d.edit('diary:d1:week:2', setDay('and here'));
    await c.advance(50);
    await d.flush();
    expect(server.puts().map((p) => p.path)).toEqual([
      `/api/docs/${encodeURIComponent(KEY)}`,
      `/api/docs/${encodeURIComponent('diary:d1:week:2')}`,
    ]);
    expect(server.puts().every((p) => p.keepalive === false || p.keepalive === undefined)).toBe(
      true,
    );
    await c.advance(SAVE_DELAY_MS * 2);
    expect(server.puts()).toHaveLength(2); // the waiting timers were cancelled
  });

  it('does not use keepalive for a body over the browser limit', async () => {
    d.edit(KEY, setDay('x'.repeat(KEEPALIVE_LIMIT + 10)));
    await d.flush({ keepalive: true });
    expect(server.puts()[0]!.keepalive).toBeFalsy();
  });

  it('keeps typing when the session has ended and sends it after she logs in again', async () => {
    d.attach({ addEventListener: () => {}, removeEventListener: () => {} } as never);
    server.forceStatus = 401;
    d.edit(KEY, setDay('typed while logged out'));
    await c.advance(SAVE_DELAY_MS);
    expect(d.store.getState().docs[KEY]).toMatchObject({
      status: 'error',
      error: expect.stringContaining('Log in'),
    });
    expect(session.getState().phase).toBe('expired');
    expect(d.store.getState().docs[KEY]!.data).toEqual({ text: 'typed while logged out' });
    // She logs in again.
    server.forceStatus = undefined;
    session.getState().markIn();
    await settle();
    expect(server.puts().at(-1)!.body).toEqual({ data: { text: 'typed while logged out' } });
    expect(d.store.getState().docs[KEY]!.status).toBe('clean');
  });

  it('keeps what was typed before the server went away, and sends it when it is back', async () => {
    d.attach({ addEventListener: () => {}, removeEventListener: () => {} } as never);
    d.edit(KEY, setDay('typed before it went away'));
    markDown(); // the banner goes up before the save fires; the save is refused at the door
    await c.advance(SAVE_DELAY_MS);
    expect(server.puts()).toHaveLength(0);
    expect(d.store.getState().docs[KEY]).toMatchObject({ status: 'error' });
    expect(d.store.getState().docs[KEY]!.error).toMatch(/kept/);
    markUp();
    await settle();
    expect(server.puts()).toHaveLength(1);
    expect(d.store.getState().docs[KEY]!.status).toBe('clean');
    expect(reachability.getState().reachable).toBe(true);
  });

  it('is read-only while the server is away: a change made now is not taken, so nothing is queued (DD-05, G-08)', async () => {
    d.attach({ addEventListener: () => {}, removeEventListener: () => {} } as never);
    markDown();
    d.edit(KEY, setDay('typed while away'));
    expect(d.store.getState().docs[KEY]).toBeUndefined();
    markUp();
    await settle();
    expect(server.puts()).toHaveLength(0);
  });
});

describe('typing while a save is being answered', () => {
  it('is kept: the edit made while the answer is read is saved next, not lost', async () => {
    let calls = 0;
    const fetchFn = (async (_p: string, init: RequestInit) => {
      calls++;
      const body = JSON.parse(String(init.body)) as { data: { text: string } };
      const n = calls;
      return {
        ok: true,
        status: 200,
        // Reading the answer takes a moment, and she types during it.
        json: async () => {
          if (n === 1) d2.edit(KEY, setDay('typed during the answer'));
          return { rev: n, seq: n, saved: body.data.text };
        },
      } as unknown as Response;
    }) as unknown as typeof fetch;
    const d2 = createDocStore({ fetchFn, setTimer: c.setTimer, clearTimer: c.clearTimer });
    d2.edit(KEY, setDay('first'));
    await c.advance(SAVE_DELAY_MS);
    await c.advance(1);
    await settle();
    expect(calls).toBe(2);
    expect(d2.store.getState().docs[KEY]).toMatchObject({
      data: { text: 'typed during the answer' },
      rev: 2,
      status: 'clean',
    });
  });
});

describe('a stale save (DD-06, G-08)', () => {
  it('takes the server copy, keeps my edits, and Reapply my change puts them on top', async () => {
    server.docs.set(KEY, { rev: 1, data: { text: 'old', caption: 'Anna' }, seq: 1 });
    await d.loadDiary('d1');
    // Another device changes the caption and the server moves to rev 2.
    server.docs.set(KEY, { rev: 2, data: { text: 'old', caption: 'Anna and Tom' }, seq: 2 });
    d.edit(KEY, setDay('My Monday'));
    await c.advance(SAVE_DELAY_MS);
    const entry = d.store.getState().docs[KEY]!;
    expect(entry.conflict).toBeTruthy();
    expect(entry.data).toEqual({ text: 'old', caption: 'Anna and Tom' }); // theirs, nothing merged silently
    expect(server.docs.get(KEY)!.rev).toBe(2); // mine was not applied
    d.reapply(KEY);
    expect(d.store.getState().docs[KEY]!.data).toEqual({
      text: 'My Monday',
      caption: 'Anna and Tom',
    });
    await c.advance(1);
    await settle();
    expect(server.docs.get(KEY)).toMatchObject({
      rev: 3,
      data: { text: 'My Monday', caption: 'Anna and Tom' },
    });
    expect(d.store.getState().docs[KEY]).toMatchObject({
      status: 'clean',
      conflict: undefined,
      rev: 3,
    });
  });

  it('lets her drop her change instead', async () => {
    server.docs.set(KEY, { rev: 1, data: { text: 'theirs' }, seq: 1 });
    d.edit(KEY, setDay('mine')); // never loaded, so it saves at rev 0 and conflicts
    await c.advance(SAVE_DELAY_MS);
    expect(d.store.getState().docs[KEY]!.conflict).toBeTruthy();
    d.dismissConflict(KEY);
    expect(d.store.getState().docs[KEY]).toMatchObject({
      data: { text: 'theirs' },
      conflict: undefined,
      status: 'clean',
    });
    expect(server.puts()).toHaveLength(1);
  });
});

describe('review fixes', () => {
  it('a 409 for a document the server no longer has is handled as revision 0, never left saving', async () => {
    const fetchFn = (async () =>
      new Response(JSON.stringify({ error: 'Updated on another device.', current: null }), {
        status: 409,
      })) as unknown as typeof fetch;
    const d3 = createDocStore({ fetchFn, setTimer: c.setTimer, clearTimer: c.clearTimer });
    d3.edit(KEY, setDay('mine'));
    await c.advance(SAVE_DELAY_MS);
    const e = d3.store.getState().docs[KEY]!;
    expect(e.status).not.toBe('saving');
    expect(e.conflict).toBeTruthy();
    expect(e.rev).toBe(0);
    // And she can carry on: Reapply sends it again.
    d3.reapply(KEY);
    expect(d3.store.getState().docs[KEY]!.status).toBe('dirty');
  });

  it('an answer that cannot be read leaves the document with an error, not stuck saving', async () => {
    const fetchFn = (async () =>
      new Response('<html>oops</html>', { status: 200 })) as unknown as typeof fetch;
    const d3 = createDocStore({ fetchFn, setTimer: c.setTimer, clearTimer: c.clearTimer });
    d3.edit(KEY, setDay('mine'));
    await c.advance(SAVE_DELAY_MS);
    expect(d3.store.getState().docs[KEY]!.status).not.toBe('saving');
  });

  it('a refresh keeps an unanswered conflict even when a newer version has arrived', async () => {
    server.docs.set(KEY, { rev: 1, data: { text: 'old' }, seq: 1 });
    await d.loadDiary('d1');
    server.docs.set(KEY, { rev: 2, data: { text: 'theirs' }, seq: 2 });
    d.edit(KEY, setDay('mine'));
    await c.advance(SAVE_DELAY_MS);
    expect(d.store.getState().docs[KEY]!.conflict).toBeTruthy();
    server.docs.set(KEY, { rev: 3, data: { text: 'even newer' }, seq: 3 });
    await d.loadDiary('d1');
    expect(d.store.getState().docs[KEY]!.conflict).toBeTruthy(); // still there to Reapply (G-08)
  });

  it('only a 404 means a diary is missing; any other failure is an error to retry', async () => {
    const fetchFn = (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch;
    const d3 = createDocStore({ fetchFn, setTimer: c.setTimer, clearTimer: c.clearTimer });
    await expect(d3.loadDiary('d1')).rejects.toThrow(/couldn't be loaded/);
    const gone = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch;
    const d4 = createDocStore({ fetchFn: gone, setTimer: c.setTimer, clearTimer: c.clearTimer });
    await expect(d4.loadDiary('d1')).resolves.toBeUndefined();
  });
});

describe('flushing before an export', () => {
  it('waits for a save already on its way and for what was typed meanwhile, then says everything is saved', async () => {
    d.edit(KEY, setDay('first'));
    const inFlight = d.save(KEY); // the 800 ms wait is over and the save is out
    d.edit(KEY, setDay('second, typed while it was out'));
    const ok = await d.flush();
    await inFlight;
    expect(ok).toBe(true);
    expect(server.docs.get(KEY)!.data).toEqual({ text: 'second, typed while it was out' });
    expect(d.store.getState().docs[KEY]!.status).toBe('clean');
  });

  it('says it is not saved when a save fails, so an export is not made from an older copy', async () => {
    server.forceStatus = 500;
    d.edit(KEY, setDay('this cannot be saved'));
    expect(await d.flush()).toBe(false);
  });
});

describe('review fixes (2)', () => {
  it('reads everything again when the server counter went down (a restore on another device)', async () => {
    server.docs.set(KEY, { rev: 1, data: { text: 'before' }, seq: 500 });
    await d.loadDiary('d1');
    expect(d.store.getState().seqs['d1']).toBe(500);
    // A restore elsewhere: the server is now at a much lower counter, with other content.
    server.docs.clear();
    server.docs.set(KEY, { rev: 4, data: { text: 'restored' }, seq: 120 });
    await d.loadDiary('d1');
    expect(d.store.getState().docs[KEY]).toMatchObject({ rev: 4, data: { text: 'restored' } });
    expect(d.store.getState().seqs['d1']).toBe(120);
  });

  it('measures the save in bytes for keepalive, so accented text over the browser limit is sent the ordinary way', async () => {
    // 21,000 euro signs are 21,000 characters but 63,000 bytes.
    d.edit(KEY, setDay('€'.repeat(21_000)));
    await d.flush({ keepalive: true });
    expect(server.puts()[0]!.keepalive).toBeFalsy();
  });
});

describe('refreshing', () => {
  it('reads what changed and leaves a document she is typing in alone', async () => {
    server.docs.set('diary:d1:week:1', { rev: 1, data: { text: 'a' }, seq: 1 });
    server.docs.set('diary:d1:week:2', { rev: 1, data: { text: 'b' }, seq: 2 });
    await d.loadDiary('d1');
    expect(Object.keys(d.store.getState().docs)).toHaveLength(2);
    server.docs.set('diary:d1:week:1', { rev: 2, data: { text: 'a from elsewhere' }, seq: 3 });
    server.docs.set('diary:d1:week:2', { rev: 2, data: { text: 'b from elsewhere' }, seq: 4 });
    d.edit('diary:d1:week:2', setDay('typing right now'));
    await d.loadDiary('d1');
    const docs = d.store.getState().docs;
    expect(docs['diary:d1:week:1']!.data).toEqual({ text: 'a from elsewhere' });
    expect(docs['diary:d1:week:2']!.data).toEqual({ text: 'typing right now' });
    expect(server.calls.at(-1)!.path).toBe('/api/diaries/d1/docs?since=2'); // only what changed since the first read
  });
});

describe('restoring an earlier version', () => {
  it('brings it back as a new revision and shows it', async () => {
    d.edit(KEY, setDay('first'));
    await c.advance(SAVE_DELAY_MS);
    d.edit(KEY, setDay('second'));
    await c.advance(SAVE_DELAY_MS);
    expect(server.docs.get(KEY)!.rev).toBe(2);
    const r = await d.restore(KEY, 1);
    expect(r).toEqual({ ok: true });
    const e = d.store.getState().docs[KEY]!;
    expect(e.rev).toBe(3);
    expect(e.data).toEqual({ text: 'first' });
    // The restore is a revision of its own, so it can be undone.
    expect(server.versions.get(KEY)!.map((v) => v.rev)).toEqual([1, 2, 3]);
  });

  it('saves what was just typed before it restores, so that is in the history too', async () => {
    d.edit(KEY, setDay('first'));
    await c.advance(SAVE_DELAY_MS);
    d.edit(KEY, setDay('typing'));
    const r = await d.restore(KEY, 1);
    expect(r.ok).toBe(true);
    expect(server.versions.get(KEY)!.map((v) => (v.data as { text: string }).text)).toEqual([
      'first',
      'typing',
      'first',
    ]);
  });

  it('keeps the server’s copy and says so when another device changed it', async () => {
    d.edit(KEY, setDay('first'));
    await c.advance(SAVE_DELAY_MS);
    server.docs.set(KEY, { rev: 5, data: { text: 'elsewhere' }, seq: 99 });
    const r = await d.restore(KEY, 1);
    expect(r.ok).toBe(false);
    expect(d.store.getState().docs[KEY]!.data).toEqual({ text: 'elsewhere' });
  });

  it('keeps what was typed while the restore was on its way, on top of the restored version', async () => {
    d.edit(KEY, setDay('first'));
    await c.advance(SAVE_DELAY_MS);
    d.edit(KEY, setDay('second'));
    await c.advance(SAVE_DELAY_MS);
    // Typed while the restore's answers are still coming back.
    server.duringRestore = () =>
      d.edit(KEY, (cur) => ({ ...(cur as object), extra: 'typed meanwhile' }));
    expect(await d.restore(KEY, 1)).toEqual({ ok: true });
    const e = d.store.getState().docs[KEY]!;
    expect(e.data).toMatchObject({ text: 'first', extra: 'typed meanwhile' });
    await c.advance(SAVE_DELAY_MS);
    expect(server.docs.get(KEY)!.data).toMatchObject({ extra: 'typed meanwhile' });
  });
});
