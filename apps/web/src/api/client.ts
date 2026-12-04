import { markDown, markUp, reachability } from './reachability.js';
import { session } from './sessionStore.js';

/** The server can't be reached, so nothing was sent. The message is for a person. */
export class ServerUnreachableError extends Error {
  constructor() {
    super('The diary can’t be reached right now, so nothing was changed.');
    this.name = 'ServerUnreachableError';
  }
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  fetchFn?: typeof fetch;
  /** Lets the request finish after the page is hidden or closed (the browser caps the body at 64 KB). */
  keepalive?: boolean;
}

/** Gateways answering for a server that is down (a reverse proxy, or the NAS restarting the container). */
const DOWN_STATUSES = new Set([502, 503, 504]);

/**
 * Every call to the server goes through here. While the server is unreachable, anything that would change
 * something is refused before it is sent (the app is read-only, DD-05); reads are still tried, and a read that
 * works brings the app back to normal. Nothing is cached and nothing is queued (G-08).
 */
export async function api(path: string, opts: ApiOptions = {}): Promise<Response> {
  const method = opts.method ?? 'GET';
  if (method !== 'GET' && !reachability.getState().reachable) throw new ServerUnreachableError();
  const isForm = typeof FormData !== 'undefined' && opts.body instanceof FormData;
  let res: Response;
  try {
    res = await (opts.fetchFn ?? fetch)(path, {
      method,
      credentials: 'same-origin',
      keepalive: opts.keepalive,
      headers: {
        ...(opts.body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}),
        ...opts.headers,
      },
      body:
        opts.body === undefined
          ? undefined
          : isForm
            ? (opts.body as FormData)
            : JSON.stringify(opts.body),
    });
  } catch {
    markDown();
    throw new ServerUnreachableError();
  }
  if (DOWN_STATUSES.has(res.status)) {
    markDown();
    throw new ServerUnreachableError();
  }
  markUp();
  // A 401 anywhere but the login itself means the session ended: the screens show the login over the top
  // and keep what she typed (the document store resends it after she logs in again).
  if (res.status === 401 && path !== '/api/login') session.getState().markExpired();
  return res;
}
