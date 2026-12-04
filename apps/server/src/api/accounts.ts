import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  COOKIE_NAME,
  passwordMatches,
  RateLimiter,
  SESSION_DAYS,
  SESSION_DAYS_REMOTE,
} from '../auth.js';
import {
  NameTaken,
  accountCount,
  createAccount,
  createDevice,
  decoyHash,
  getAccount,
  getAccountByName,
  getDevice,
  getPasswordHash,
  getPasswordRequest,
  handlePasswordRequest,
  hashPassword,
  historyLabel,
  listAccounts,
  listDevices,
  logSignin,
  nameProblem,
  openPasswordRequests,
  otherActiveAdmins,
  passwordProblem,
  pruneSigninLog,
  recentSignins,
  renameAccount,
  renameDevice,
  reviveDevice,
  requestPasswordReset,
  setAdmin,
  setDisabled,
  setPassword,
  sessionLookup,
  signOutDevice,
  signOutOtherDevices,
  temporaryPassword,
  touchDevice,
  verifyPassword,
  type Account,
  type Device,
} from '../db/accounts.js';
import type { DbStore } from '../db/store.js';
import { candidatePaths } from '../paths.js';
import { bad, body, str } from './util.js';
import { getEmail } from '../db/email.js';
import { checkSecondStep, mfaEnabled } from '../db/mfa.js';
import { newDeviceMail, type Mailer } from '../mail.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in account and device, set by the session hook on every /api request that needs one (G-14). */
    account?: Account;
    device?: Device;
  }
}

/** Routes that work without a session. Everything else under /api needs one (G-14). */
const OPEN_API = new Set([
  '/api/login',
  '/api/setup',
  '/api/setup-state',
  '/api/forgot',
  '/api/recover/start',
  '/api/recover/finish',
]);
/** What a person who must set up their authenticator app first may still do (G-30: nothing else). */
const ALLOWED_WHILE_MFA_SETUP = new Set([
  '/api/session',
  '/api/logout',
  '/api/mfa',
  '/api/mfa/start',
  '/api/mfa/enable',
  '/api/password',
]);
/** What a person who must choose a new password may still do. */
const ALLOWED_WHILE_CHANGING = new Set(['/api/session', '/api/logout', '/api/password']);

export const publicAccount = (a: Account) => ({
  id: a.id,
  name: a.name,
  isAdmin: a.isAdmin,
  mustChangePassword: a.mustChangePassword,
});
/** What the browser needs about the second step: whether it is on, and whether it must be set up before anything else (G-30). */
const mfaFlags = (db: DbStore['db'], a: Account, viaTunnel?: boolean) => {
  const on = mfaEnabled(db, a.id);
  return { mfaEnabled: on, mfaSetupRequired: !!viaTunnel && !on };
};
const publicDevice = (d: Device, currentId?: string) => ({
  id: d.id,
  name: d.name,
  createdAt: d.createdAt,
  lastSeenAt: d.lastSeenAt,
  current: d.id === currentId,
});

/** The name that goes in History beside a change. */
export const labelOf = (req: FastifyRequest): string | undefined =>
  req.account && req.device ? historyLabel(req.account, req.device) : undefined;

/** Use as a route's preHandler: only the admin gets past. */
export async function requireAdmin(req: FastifyRequest, reply: FastifyReply) {
  if (!req.account?.isAdmin) return bad(reply, 403, 'Only the admin can do that.');
}

export function registerAccountRoutes(
  app: FastifyInstance,
  o: {
    store: DbStore;
    bootstrapPassword: string;
    limiter: RateLimiter;
    now: () => number;
    mailer?: Mailer;
    /** SESSION_SECRET: the key the authenticator secrets are kept under. */
    secret: string;
  },
) {
  const { store, now } = o;
  // Failures per name, from any address. It is set above what one address can do (5 a minute), so one person on the
  // Wi-Fi can't lock someone out of their own name; only guessing spread over several addresses reaches it.
  const nameLimiter = new RateLimiter(20, 60_000, now);
  const nameKey = (n: string) => n.toLowerCase().slice(0, 80);
  const when = () => new Date(now());

  // ---- the session cookie names a device: "<deviceId>.<issued ms>", signed
  const sessionOf = (
    cookie: string | undefined,
    viaTunnel = false,
  ): { account: Account; device: Device } | undefined => {
    if (!cookie) return undefined;
    const u = app.unsignCookie(cookie);
    if (!u.valid || !u.value) return undefined;
    const [deviceId, issuedText] = u.value.split('.');
    const issued = Number(issuedText);
    if (
      !deviceId ||
      !Number.isFinite(issued) ||
      // Through the tunnel a sign-in only lasts 30 days, not the 180 of the home network.
      now() - issued >= (viaTunnel ? SESSION_DAYS_REMOTE : SESSION_DAYS) * 86400_000 ||
      issued > now() + 60_000
    )
      return undefined;
    const found = sessionLookup(store.db, deviceId);
    if (!found || found.device.signedOutAt || found.account.disabledAt) return undefined;
    return found;
  };

  const startSession = (req: FastifyRequest, reply: FastifyReply, device: Device) =>
    reply.setCookie(COOKIE_NAME, `${device.id}.${now()}`, {
      signed: true,
      httpOnly: true,
      sameSite: 'lax',
      // Secure over HTTPS (said by the tunnel); the home address is plain HTTP, where a Secure cookie would never be sent (DD-02).
      secure: req.protocol === 'https',
      path: '/',
      maxAge: (req.viaTunnel ? SESSION_DAYS_REMOTE : SESSION_DAYS) * 86400,
    });

  app.addHook('onRequest', async (req, reply) => {
    // Judge the path the router will really use (G-14): the raw path, the decoded path and the matched route.
    const paths = candidatePaths(req);
    if (!paths) return reply.code(400).send({ error: 'That address is not valid.' });
    const [raw, decoded, route] = paths as [string, string, string];
    const isApi = paths.some((p) => p === '/api' || p.startsWith('/api/'));
    if (!isApi || (OPEN_API.has(decoded) && OPEN_API.has(raw))) return;
    const s = sessionOf(req.cookies[COOKIE_NAME], req.viaTunnel);
    if (!s) return reply.code(401).send({ error: 'Please log in.' });
    req.account = s.account;
    req.device = s.device;
    touchDevice(store.db, s.device, when());
    // G-30: through the tunnel, someone with no authenticator app yet can do nothing but set one up (and change a password).
    if (
      req.viaTunnel &&
      !mfaEnabled(store.db, s.account.id) &&
      ![raw, decoded, route].every((p) => ALLOWED_WHILE_MFA_SETUP.has(p))
    )
      return reply.code(403).send({
        error: 'Set up your authenticator app first. It is needed to use the diary away from home.',
        mfaSetupRequired: true,
      });
    if (
      s.account.mustChangePassword &&
      ![raw, decoded, route].every((p) => ALLOWED_WHILE_CHANGING.has(p))
    )
      return reply
        .code(403)
        .send({ error: 'Choose a new password first.', mustChangePassword: true });
  });

  // ---- first start: no accounts yet
  app.get('/api/setup-state', async () => ({
    needsSetup: accountCount(store.db) === 0,
    // Whether the login screen can offer "email me a code".
    emailRecovery: !!o.mailer,
  }));

  app.post('/api/setup', async (req, reply) => {
    if (!o.limiter.allow(req.ip))
      return bad(reply, 429, 'Too many tries. Wait a minute and try again.');
    if (accountCount(store.db) > 0) return bad(reply, 409, 'The diary is already set up.');
    const b = body(req);
    if (!passwordMatches(str(b.bootstrapPassword), o.bootstrapPassword))
      return bad(reply, 401, "That isn't the password the diary has been using.");
    const problem = nameProblem(b.name) ?? passwordProblem(b.password);
    if (problem) return bad(reply, 400, problem);
    const hash = await hashPassword(str(b.password));
    let made: { account: Account; device: Device } | undefined;
    store.db.transaction(() => {
      if (accountCount(store.db) > 0) return;
      const account = createAccount(store.db, {
        name: str(b.name),
        passwordHash: hash,
        isAdmin: true,
        now: when(),
      });
      made = {
        account,
        device: createDevice(store.db, {
          accountId: account.id,
          name: str(b.deviceName),
          now: when(),
        }),
      };
    })();
    if (!made) return bad(reply, 409, 'The diary is already set up.');
    startSession(req, reply, made.device);
    logSignin(store.db, {
      nameTried: made.account.name,
      deviceId: made.device.id,
      result: 'setup',
      ip: req.ip,
      now: when(),
    });
    return reply.code(201).send({
      account: publicAccount(made.account),
      device: publicDevice(made.device, made.device.id),
    });
  });

  // ---- sign in and out
  const WRONG = "That name or password isn't right.";
  app.post('/api/login', async (req, reply) => {
    const b = body(req);
    const name = str(b.name).trim();
    // Per address for every try, and per name for failures only, so a stranger can't lock someone out by trying once.
    if (!o.limiter.allow(req.ip) || nameLimiter.isBlocked(nameKey(name)))
      return bad(reply, 429, 'Too many tries. Wait a minute and try again.');
    const account = name ? getAccountByName(store.db, name) : undefined;
    // A wrong name costs the same time as a wrong password.
    const ok = await verifyPassword(str(b.password), account?.passwordHash ?? (await decoyHash()));
    if (!account || !ok || account.disabledAt) {
      nameLimiter.record(nameKey(name));
      logSignin(store.db, { nameTried: name, result: 'failed', ip: req.ip, now: when() });
      pruneSigninLog(store.db, when());
      return bad(reply, 401, WRONG);
    }
    // The second step, when the account has one: asked for only after the password was right, and a wrong code counts like
    // a wrong password (the same per-name and per-address limits).
    if (mfaEnabled(store.db, account.id)) {
      const typed = str(b.code).trim();
      if (!typed)
        return reply
          .code(401)
          .send({ error: 'Type the code from your authenticator app.', mfaRequired: true });
      if (!checkSecondStep(store.db, o.secret, account.id, typed, when())) {
        nameLimiter.record(nameKey(name));
        logSignin(store.db, { nameTried: name, result: 'failed', ip: req.ip, now: when() });
        return reply.code(401).send({
          error:
            'That code isn’t right, or it was just used. Type the 6 digits the app shows now (wait for the next one if you used it a moment ago), or a recovery code.',
          mfaRequired: true,
        });
      }
    }
    // Signing in again from a browser that already is this account's device keeps that device (and its name).
    // A browser that remembers its device id (and signed out, or lost its cookie) gets the same device back.
    const current = sessionOf(req.cookies[COOKIE_NAME], req.viaTunnel);
    const remembered = str(b.deviceId) ? getDevice(store.db, str(b.deviceId)) : undefined;
    let device: Device;
    // Signing in as someone else on a browser that was still signed in ends that earlier device.
    if (current && current.account.id !== account.id)
      signOutDevice(store.db, current.device.id, when());
    if (current && current.account.id === account.id) device = current.device;
    else if (remembered && remembered.accountId === account.id) {
      reviveDevice(store.db, remembered.id, when());
      device = getDevice(store.db, remembered.id)!;
    } else
      device = createDevice(store.db, {
        accountId: account.id,
        name: str(b.deviceName),
        now: when(),
      });
    // A device this person hasn't used before: noted by email when they have a confirmed address, but only through the tunnel
    // (at home, every new phone would count) and only for a new device, so a phone whose address keeps changing doesn't
    // send a note on every sign-in.
    const newDevice =
      !(current && current.account.id === account.id) &&
      !(remembered && remembered.accountId === account.id);
    startSession(req, reply, device);
    logSignin(store.db, {
      nameTried: account.name,
      deviceId: device.id,
      result: 'ok',
      ip: req.ip,
      now: when(),
    });
    pruneSigninLog(store.db, when());
    const e = req.viaTunnel && o.mailer && newDevice ? getEmail(store.db, account.id) : undefined;
    if (e?.verified) {
      const at = when().toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' });
      setImmediate(() => {
        o.mailer!.send(newDeviceMail(e.email, account.name, req.ip, at)).catch((err: Error) =>
          req.log.warn(`An email couldn't be sent: ${err.message}`),
        );
      });
    }
    return {
      account: { ...publicAccount(account), ...mfaFlags(store.db, account, req.viaTunnel) },
      device: publicDevice(device, device.id),
    };
  });

  app.post('/api/logout', async (req, reply) => {
    if (req.device) signOutDevice(store.db, req.device.id, when());
    reply.clearCookie(COOKIE_NAME, { path: '/' });
    return { ok: true };
  });

  app.get('/api/session', async (req) => ({
    account: { ...publicAccount(req.account!), ...mfaFlags(store.db, req.account!, req.viaTunnel) },
    device: publicDevice(req.device!, req.device!.id),
  }));

  // ---- forgot password: the admin approves; the answer never says whether the name exists
  app.post('/api/forgot', async (req, reply) => {
    if (!o.limiter.allow(req.ip))
      return bad(reply, 429, 'Too many tries. Wait a minute and try again.');
    const name = str(body(req).name).trim();
    const account = name ? getAccountByName(store.db, name) : undefined;
    if (account && !account.disabledAt) requestPasswordReset(store.db, account.id, when());
    return {
      ok: true,
      message: 'If that name has an account, the admin has been asked to give it a new password.',
    };
  });

  app.post('/api/password', async (req, reply) => {
    const b = body(req);
    const hash = getPasswordHash(store.db, req.account!.id)!;
    if (!(await verifyPassword(str(b.current), hash)))
      return bad(reply, 400, "That isn't your current password.");
    const problem = passwordProblem(b.next);
    if (problem) return bad(reply, 400, problem);
    if (b.next === b.current)
      return bad(reply, 400, 'Choose a password you have not used just now.');
    setPassword(store.db, req.account!.id, await hashPassword(str(b.next)), false);
    // Other devices have to sign in again with the new password.
    signOutOtherDevices(store.db, req.account!.id, req.device!.id, when());
    return { ok: true };
  });

  // ---- this account's devices
  app.get('/api/devices', async (req) => ({
    devices: listDevices(store.db, req.account!.id).map((d) => publicDevice(d, req.device!.id)),
  }));
  const ownDevice = (req: FastifyRequest<{ Params: { id: string } }>) => {
    const d = getDevice(store.db, req.params.id);
    return d && d.accountId === req.account!.id && !d.signedOutAt ? d : undefined;
  };
  app.patch<{ Params: { id: string } }>('/api/devices/:id', async (req, reply) => {
    const d = ownDevice(req);
    if (!d) return bad(reply, 404, "That device isn't there.");
    const name = str(body(req).name).trim();
    if (!name || name.length > 40) return bad(reply, 400, 'Use 1 to 40 characters for the name.');
    renameDevice(store.db, d.id, name);
    return { device: publicDevice(getDevice(store.db, d.id)!, req.device!.id) };
  });
  app.delete<{ Params: { id: string } }>('/api/devices/:id', async (req, reply) => {
    const d = ownDevice(req);
    if (!d) return bad(reply, 404, "That device isn't there.");
    signOutDevice(store.db, d.id, when());
    if (d.id === req.device!.id) reply.clearCookie(COOKIE_NAME, { path: '/' });
    return { ok: true };
  });

  // ---- the admin's account management
  const admin = { preHandler: requireAdmin };
  const withLastSeen = () => {
    const last = new Map(
      (
        store.db
          .prepare('SELECT account_id, MAX(last_seen_at) AS t FROM devices GROUP BY account_id')
          .all() as { account_id: string; t: string }[]
      ).map((r) => [r.account_id, r.t]),
    );
    return listAccounts(store.db).map((a) => ({
      ...publicAccount(a),
      createdAt: a.createdAt,
      disabledAt: a.disabledAt,
      lastSeenAt: last.get(a.id) ?? null,
      // Whether they can recover by email (a confirmed address); the address itself is theirs and stays private.
      emailConfirmed: !!getEmail(store.db, a.id)?.verified,
      mfaEnabled: mfaEnabled(store.db, a.id),
    }));
  };
  app.get('/api/admin/accounts', admin, async () => ({ accounts: withLastSeen() }));

  app.post('/api/admin/accounts', admin, async (req, reply) => {
    const b = body(req);
    const problem = nameProblem(b.name);
    if (problem) return bad(reply, 400, problem);
    const temp = temporaryPassword();
    try {
      const account = createAccount(store.db, {
        name: str(b.name),
        passwordHash: await hashPassword(temp),
        isAdmin: b.isAdmin === true,
        mustChangePassword: true,
        now: when(),
      });
      return reply.code(201).send({ account: publicAccount(account), temporaryPassword: temp });
    } catch (e) {
      if (e instanceof NameTaken) return bad(reply, 409, e.message);
      throw e;
    }
  });

  app.patch<{ Params: { id: string } }>('/api/admin/accounts/:id', admin, async (req, reply) => {
    const target = getAccount(store.db, req.params.id);
    if (!target) return bad(reply, 404, "That account isn't there.");
    const b = body(req);
    const losesAdmin =
      target.isAdmin && !target.disabledAt && (b.disabled === true || b.isAdmin === false);
    if (losesAdmin && otherActiveAdmins(store.db, target.id) === 0)
      return bad(reply, 409, 'There must be at least one admin who can sign in.');
    if (b.name !== undefined) {
      const problem = nameProblem(b.name);
      if (problem) return bad(reply, 400, problem);
      try {
        renameAccount(store.db, target.id, str(b.name));
      } catch (e) {
        if (e instanceof NameTaken) return bad(reply, 409, e.message);
        throw e;
      }
    }
    if (typeof b.isAdmin === 'boolean') setAdmin(store.db, target.id, b.isAdmin);
    if (typeof b.disabled === 'boolean') setDisabled(store.db, target.id, b.disabled, when());
    return { account: publicAccount(getAccount(store.db, target.id)!) };
  });

  /** A new temporary password, all or nothing: the password, every device signed out, and the request closed. */
  const giveTemporary = async (accountId: string, closeRequest?: number) => {
    const temp = temporaryPassword();
    const hash = await hashPassword(temp);
    store.db.transaction(() => {
      setPassword(store.db, accountId, hash, true);
      // Every device of that account has to sign in again.
      store.db
        .prepare(
          'UPDATE devices SET signed_out_at = ? WHERE account_id = ? AND signed_out_at IS NULL',
        )
        .run(when().toISOString(), accountId);
      if (closeRequest !== undefined) handlePasswordRequest(store.db, closeRequest, when());
    })();
    return temp;
  };
  app.post<{ Params: { id: string } }>(
    '/api/admin/accounts/:id/password',
    admin,
    async (req, reply) => {
      if (!getAccount(store.db, req.params.id)) return bad(reply, 404, "That account isn't there.");
      return { temporaryPassword: await giveTemporary(req.params.id) };
    },
  );

  app.get<{ Params: { id: string } }>('/api/admin/accounts/:id/devices', admin, async (req) => ({
    devices: listDevices(store.db, req.params.id).map((d) => publicDevice(d)),
  }));
  app.delete<{ Params: { id: string } }>('/api/admin/devices/:id', admin, async (req, reply) => {
    const d = getDevice(store.db, req.params.id);
    if (!d || d.signedOutAt) return bad(reply, 404, "That device isn't there.");
    signOutDevice(store.db, d.id, when());
    return { ok: true };
  });

  app.get('/api/admin/password-requests', admin, async () => ({
    requests: openPasswordRequests(store.db),
  }));
  app.post<{ Params: { id: string } }>(
    '/api/admin/password-requests/:id/approve',
    admin,
    async (req, reply) => {
      const r = getPasswordRequest(store.db, Number(req.params.id));
      if (!r) return bad(reply, 404, "That request isn't there.");
      const temporary = await giveTemporary(r.accountId, r.id);
      return { accountName: r.accountName, temporaryPassword: temporary };
    },
  );
  app.post<{ Params: { id: string } }>(
    '/api/admin/password-requests/:id/dismiss',
    admin,
    async (req, reply) => {
      const r = getPasswordRequest(store.db, Number(req.params.id));
      if (!r) return bad(reply, 404, "That request isn't there.");
      handlePasswordRequest(store.db, r.id, when());
      return { ok: true };
    },
  );
  app.get('/api/admin/signins', admin, async () => ({ signins: recentSignins(store.db) }));
}
