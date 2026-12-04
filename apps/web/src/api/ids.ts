import { api } from './client.js';

/**
 * Ids for new items (events, birthdays, stickers) come from the server (G-16): the browser has no secure random
 * id on LAN HTTP. A few are fetched ahead of time, so adding an item is instant.
 */
export type IdKind = 'event' | 'birthday' | 'sticker' | 'calendar' | 'term';
const BATCH = 10;

export function createIdPool(fetchFn?: typeof fetch) {
  const pools = new Map<IdKind, string[]>();
  const inflight = new Map<IdKind, Promise<void>>();

  async function refill(kind: IdKind): Promise<void> {
    const running = inflight.get(kind);
    if (running) return running;
    const p = (async () => {
      const res = await api('/api/ids', { method: 'POST', body: { kind, count: BATCH }, fetchFn });
      if (!res.ok) throw new Error("The diary couldn't make a new item just now. Try again.");
      const { ids } = (await res.json()) as { ids: string[] };
      pools.set(kind, [...(pools.get(kind) ?? []), ...ids]);
    })().finally(() => inflight.delete(kind));
    inflight.set(kind, p);
    return p;
  }

  return {
    /** Gets ready for a kind of item (call when its editor opens). Never throws: a later `next` tries again. */
    prefetch: (kind: IdKind) => refill(kind).catch(() => undefined),
    /** The next id. Uses the pool when it has one, and tops it up in the background. */
    async next(kind: IdKind): Promise<string> {
      if (!pools.get(kind)?.length) await refill(kind);
      const pool = pools.get(kind) ?? [];
      const id = pool.shift();
      if (!id) throw new Error("The diary couldn't make a new item just now. Try again.");
      if (pool.length < 3) void refill(kind).catch(() => undefined);
      return id;
    },
  };
}

export const ids = createIdPool();
