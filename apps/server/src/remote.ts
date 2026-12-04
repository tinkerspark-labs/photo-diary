import crypto from 'node:crypto';
import net from 'node:net';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { logSignin } from './db/accounts.js';
import { candidatePaths } from './paths.js';
import type { DbStore } from './db/store.js';

/**
 * Reaching the app through a Cloudflare tunnel (R1). Nothing here changes
 * anything until `TRUST_PROXY_FROM` is set, so the app on the home network behaves exactly as before.
 *
 * `cloudflared` is a container on the same Docker network as the app, so a request that came through the tunnel is
 * recognised by the *connection* it arrived on (the socket's address is in `TRUST_PROXY_FROM`), never by a header a
 * visitor could write. Only on such connections are the proxy's headers believed (the real visitor's address, and
 * whether it was HTTPS), and only such requests are made to prove they came through Cloudflare Access.
 */
export interface RemoteConfig {
  /** Addresses or CIDR ranges of the tunnel connector. Empty means there is no tunnel. */
  trustFrom: string[];
  /** Cloudflare Access: the team name and the application's audience tag. Both set means the token is checked. */
  access?: { team: string; aud: string };
  /** The admin's screens, backup and restore over the tunnel. Off unless asked for. */
  remoteAdmin: boolean;
}

export const NO_REMOTE: RemoteConfig = { trustFrom: [], remoteAdmin: false };

export function remoteFromEnv(env: Record<string, string | undefined> = process.env): RemoteConfig {
  const trustFrom = (env.TRUST_PROXY_FROM ?? '')
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const t of trustFrom)
    if (!parseRange(t))
      throw new Error(
        `TRUST_PROXY_FROM has "${t}", which is not an address or a range such as 172.18.0.0/16.`,
      );
  const team = (env.CF_ACCESS_TEAM ?? '').trim();
  const aud = (env.CF_ACCESS_AUD ?? '').trim();
  if (Boolean(team) !== Boolean(aud))
    throw new Error('Set both CF_ACCESS_TEAM and CF_ACCESS_AUD, or neither.');
  if (team && trustFrom.length === 0)
    throw new Error(
      'CF_ACCESS_TEAM needs TRUST_PROXY_FROM too, so the app knows which requests came through the tunnel.',
    );
  return {
    trustFrom,
    access: team ? { team, aud } : undefined,
    remoteAdmin: env.REMOTE_ADMIN === '1',
  };
}

// ---- addresses

type Range = { family: 4 | 6; bytes: Buffer; bits: number };

const parsed = new Map<string, Range | undefined>();
/** Each range is read once, then remembered: this runs on every request. */
function parseRange(text: string): Range | undefined {
  if (parsed.has(text)) return parsed.get(text);
  const r = readRange(text);
  parsed.set(text, r);
  return r;
}

function readRange(text: string): Range | undefined {
  const [addr, len] = text.split('/');
  const family = net.isIP(addr ?? '');
  if (!family) return undefined;
  const bytes = toBytes(addr!, family as 4 | 6);
  const max = family === 4 ? 32 : 128;
  const bits = len === undefined ? max : Number(len);
  if (
    !bytes ||
    !Number.isInteger(bits) ||
    bits < 0 ||
    bits > max ||
    (len !== undefined && !/^\d+$/.test(len))
  )
    return undefined;
  return { family: family as 4 | 6, bytes, bits };
}

function toBytes(addr: string, family: 4 | 6): Buffer | undefined {
  if (family === 4) return Buffer.from(addr.split('.').map(Number));
  // IPv6: expand "::" and read the groups.
  const [head = '', tail = ''] = addr.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = addr.includes('::')
    ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t]
    : h;
  if (groups.length !== 8) return undefined;
  const out = Buffer.alloc(16);
  groups.forEach((g, i) => out.writeUInt16BE(parseInt(g || '0', 16), i * 2));
  return out;
}

/** An address as the socket reports it. IPv4 can arrive wrapped as "::ffff:172.18.0.2". */
function normalise(addr: string): { family: 4 | 6; bytes: Buffer } | undefined {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(addr);
  const a = mapped ? mapped[1]! : addr.replace(/%.*$/, '');
  const family = net.isIP(a);
  if (!family) return undefined;
  const bytes = toBytes(a, family as 4 | 6);
  return bytes ? { family: family as 4 | 6, bytes } : undefined;
}

export function inRanges(addr: string | undefined, ranges: string[]): boolean {
  if (!addr || ranges.length === 0) return false;
  const a = normalise(addr);
  if (!a) return false;
  return ranges.some((r) => {
    const range = parseRange(r);
    if (!range || range.family !== a.family) return false;
    const whole = Math.floor(range.bits / 8);
    for (let i = 0; i < whole; i++) if (a.bytes[i] !== range.bytes[i]) return false;
    const rest = range.bits % 8;
    if (rest === 0) return true;
    const mask = 0xff << (8 - rest);
    return (a.bytes[whole]! & mask) === (range.bytes[whole]! & mask);
  });
}

// ---- Cloudflare Access

const b64 = (s: string) => Buffer.from(s, 'base64url');

type Jwk = crypto.JsonWebKey & { kid?: string };
interface Certs {
  at: number;
  keys: Jwk[];
}
const certsCache = new Map<string, Certs>();
const inFlight = new Map<string, Promise<Certs>>();
const CERTS_MS = 60 * 60 * 1000;
/** A token naming a key we don't know may trigger a fresh look at most this often, so strangers can't make us fetch on every request. */
const KID_MISS_RETRY_MS = 60 * 1000;
const CERTS_TIMEOUT_MS = 5000;

/**
 * Cloudflare's signing keys, kept for an hour. One fetch at a time however many requests wait; a stalled fetch gives
 * up after a few seconds; and if a refresh fails the last good keys are still used, so a Cloudflare hiccup doesn't lock
 * the family out.
 */
async function accessKeys(
  team: string,
  fetchFn: typeof fetch,
  now: number,
  force = false,
): Promise<Certs> {
  const cached = certsCache.get(team);
  if (cached && !force && now - cached.at < CERTS_MS) return cached;
  let pending = inFlight.get(team);
  if (!pending) {
    pending = (async () => {
      try {
        const res = await fetchFn(`https://${teamHost(team)}/cdn-cgi/access/certs`, {
          signal: AbortSignal.timeout(CERTS_TIMEOUT_MS),
        });
        if (!res.ok) throw new Error(`Cloudflare's keys couldn't be read (${res.status}).`);
        const fresh = { at: now, keys: ((await res.json()) as { keys?: Jwk[] }).keys ?? [] };
        certsCache.set(team, fresh);
        return fresh;
      } catch (e) {
        if (cached) return cached; // the last good keys are better than none
        throw e;
      } finally {
        inFlight.delete(team);
      }
    })();
    inFlight.set(team, pending);
  }
  return pending;
}

/** `myteam` or `myteam.cloudflareaccess.com`, either way. */
const teamHost = (team: string) => (team.includes('.') ? team : `${team}.cloudflareaccess.com`);

/**
 * Checks the token Cloudflare Access puts on every request it lets through: Cloudflare's signature, the application's
 * audience, the issuer and the expiry. Says why it refused, so the first trial of the tunnel can be diagnosed.
 */
export async function checkAccessToken(
  token: string | undefined,
  access: { team: string; aud: string },
  fetchFn: typeof fetch,
  now: number,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const no = (reason: string) => ({ ok: false as const, reason });
  try {
    if (!token)
      return no(
        'there was no Cf-Access-Jwt-Assertion header (is the hostname covered by an Access application?)',
      );
    const [h, p, s] = token.split('.');
    if (!h || !p || !s) return no('the token is not in the right form');
    const header = JSON.parse(b64(h).toString()) as { alg?: string; kid?: string };
    if (header.alg !== 'RS256' || !header.kid) return no('the token is not signed with RS256');
    const payload = JSON.parse(b64(p).toString()) as {
      aud?: string | string[];
      iss?: string;
      exp?: number;
      nbf?: number;
    };
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.includes(access.aud))
      return no('the token is for a different application (CF_ACCESS_AUD does not match)');
    if (payload.iss !== `https://${teamHost(access.team)}`)
      return no(
        `the token was issued by ${String(payload.iss)}, not ${teamHost(access.team)} (CF_ACCESS_TEAM)`,
      );
    if (typeof payload.exp !== 'number' || payload.exp * 1000 <= now)
      return no('the token has expired');
    if (typeof payload.nbf === 'number' && payload.nbf * 1000 > now + 60_000)
      return no('the token is not valid yet');
    let certs = await accessKeys(access.team, fetchFn, now);
    let jwk = certs.keys.find((k) => k.kid === header.kid);
    if (!jwk && now - certs.at >= KID_MISS_RETRY_MS) {
      // Cloudflare rotates its keys: look again, but not on every request a stranger sends.
      certs = await accessKeys(access.team, fetchFn, now, true);
      jwk = certs.keys.find((k) => k.kid === header.kid);
    }
    if (!jwk) return no('the token is signed with a key Cloudflare does not list');
    const good = crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${h}.${p}`),
      crypto.createPublicKey({ key: jwk, format: 'jwk' }),
      b64(s),
    );
    return good ? { ok: true } : no('the token’s signature is wrong');
  } catch (e) {
    return no(`Cloudflare’s keys could not be read (${(e as Error).message})`);
  }
}

// ---- the hooks

declare module 'fastify' {
  interface FastifyRequest {
    /** True when this request came in on the tunnel connector's connection (never decided by a header). */
    viaTunnel?: boolean;
  }
}

/** What a request through the tunnel may not reach unless `REMOTE_ADMIN=1`: the admin's screens, backup and restore. */
const ADMIN_ONLY = ['/api/admin', '/api/backup', '/api/restore'];
/** Making the first admin is done at home, never through the tunnel, whatever `REMOTE_ADMIN` says. */
const HOME_ONLY = ['/api/setup'];

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

export const SECURITY_HEADERS = {
  // The app loads nothing from anywhere else (G-15). Styles are inline in the page's own markup (React style
  // attributes), so inline styles are allowed; scripts are only ever the page's own files.
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
    "font-src 'self' data: blob:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; " +
    "base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'same-origin',
} as const;

/** The trusted-proxy test Fastify uses to believe `X-Forwarded-For` and `X-Forwarded-Proto` (only on the tunnel's connection). */
export const trustProxyFor = (config: RemoteConfig) =>
  config.trustFrom.length === 0 ? false : (addr: string) => inRanges(addr, config.trustFrom);

export function registerRemote(
  app: FastifyInstance,
  o: { config: RemoteConfig; store: DbStore; fetchFn?: typeof fetch; now?: () => number },
) {
  const { config, store } = o;
  const fetchFn = o.fetchFn ?? fetch;
  const now = o.now ?? Date.now;

  app.decorateRequest('viaTunnel', undefined);
  /** One note a minute for the same refusal, so a loop of requests can't fill the log. */
  const noted = new Map<string, number>();
  const note = (key: string, fn: () => void) => {
    const t = now();
    if ((noted.get(key) ?? 0) > t - 60_000) return;
    if (noted.size > 500) noted.clear();
    noted.set(key, t);
    fn();
  };
  app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
    req.viaTunnel = inRanges(req.socket.remoteAddress, config.trustFrom);
    if (!req.viaTunnel) return;
    const paths = candidatePaths(req);
    if (!paths) return reply.code(400).send({ error: 'That address is not valid.' });
    if (config.access) {
      const token = req.headers['cf-access-jwt-assertion'];
      const verdict = await checkAccessToken(
        typeof token === 'string' ? token : undefined,
        config.access,
        fetchFn,
        now(),
      );
      if (!verdict.ok) {
        note(`access|${verdict.reason}`, () =>
          req.log.warn(`Cloudflare Access refused a request to ${paths[1]}: ${verdict.reason}.`),
        );
        return reply.code(403).send({
          error: 'This address is only for the family. Sign in through Cloudflare first.',
        });
      }
    }
    const homeOnly = paths.some((p) => HOME_ONLY.some((h) => under(p, h)));
    const adminOnly = paths.some((p) => ADMIN_ONLY.some((a) => under(p, a)));
    if (homeOnly || (adminOnly && !config.remoteAdmin)) {
      note(`blocked|${req.ip}|${paths[1]}`, () => {
        try {
          logSignin(store.db, {
            nameTried: `blocked: ${paths[1]!.slice(0, 60)}`,
            result: 'blocked-remote',
            ip: req.ip,
          });
        } catch {
          // The refusal matters more than the note about it.
        }
      });
      return reply.code(403).send({
        error: 'This can only be done on the home Wi-Fi, not through the internet address.',
      });
    }
  });

  app.addHook('onSend', async (req, reply, payload) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) reply.header(k, v);
    // Only over HTTPS (the home address is plain HTTP, DD-02), and only on the tunnel's word.
    if (req.protocol === 'https')
      reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
    return payload;
  });
}
