import { createStore } from 'zustand/vanilla';

/**
 * Is the server answering? (DD-05)
 *
 * There is no offline mode: nothing is cached and no edits are queued. When the server can't be reached the
 * app stays open and read-only, shows a banner, and quietly keeps trying until the server answers again.
 */
export interface ReachabilityState {
  reachable: boolean;
}

export const reachability = createStore<ReachabilityState>(() => ({ reachable: true }));

export const markUp = () => reachability.setState({ reachable: true });
export const markDown = () => reachability.setState({ reachable: false });

export const HEALTH_PATH = '/healthz';
export const POLL_UP_MS = 20_000;
export const POLL_DOWN_MS = 4_000;

/** Asks the server's health check. Any answer at all (even an error page from the app) means it is reachable. */
export async function checkNow(fetchFn: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchFn(HEALTH_PATH, { cache: 'no-store' });
    const ok = res.ok;
    if (ok) markUp();
    else markDown();
    return ok;
  } catch {
    markDown();
    return false;
  }
}

/**
 * Starts watching: a check every 20 s while all is well, every 4 s while it isn't, and straight away when the
 * window regains focus or the device says it is back online. Returns a function that stops it.
 */
export function startMonitor(
  opts: {
    fetchFn?: typeof fetch;
    target?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  } = {},
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let run = 0;
  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(
      async () => {
        const mine = ++run;
        await checkNow(opts.fetchFn);
        if (mine === run) schedule();
      },
      reachability.getState().reachable ? POLL_UP_MS : POLL_DOWN_MS,
    );
  };
  const now = () => {
    clearTimeout(timer);
    const mine = ++run; // a newer check supersedes one still in flight, so only one timer chain runs
    void checkNow(opts.fetchFn).then(() => {
      if (mine === run) schedule();
    });
  };
  const target = opts.target ?? (typeof window !== 'undefined' ? window : undefined);
  target?.addEventListener('focus', now);
  target?.addEventListener('online', now);
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
    target?.removeEventListener('focus', now);
    target?.removeEventListener('online', now);
  };
}
