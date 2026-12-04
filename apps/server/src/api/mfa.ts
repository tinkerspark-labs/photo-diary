import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { RateLimiter } from '../auth.js';
import {
  getAccount,
  getPasswordHash,
  signOutOtherDevices,
  verifyPassword,
} from '../db/accounts.js';
import {
  beginMfa,
  checkSecondStep,
  clearMfa,
  enableMfa,
  mfaEnabled,
  newCodes,
  recoveryLeft,
} from '../db/mfa.js';
import type { DbStore } from '../db/store.js';
import { bad, body, str } from './util.js';
import { getEmail } from '../db/email.js';
import { authenticatorOnMail, type Mailer } from '../mail.js';
import { otpauthUrl } from '../mfa.js';
import { requireAdmin } from './accounts.js';

/**
 * Setting up and managing the second step (remote access R3). Turning it off, or asking for new recovery codes, needs
 * the person's password and a code, so a borrowed phone can't weaken the account.
 */
export function registerMfaRoutes(
  app: FastifyInstance,
  o: { store: DbStore; secret: string; now: () => number; mailer?: Mailer },
) {
  const { store, secret } = o;
  const when = () => new Date(o.now());
  const limiter = new RateLimiter(10, 60_000, o.now);
  const tooMany = (reply: FastifyReply) =>
    bad(reply, 429, 'Too many tries. Wait a minute and try again.');

  /** Password and a current code: the proof that it is really her before anything is weakened. */
  const proof = async (req: FastifyRequest): Promise<boolean> => {
    const id = req.account!.id;
    if (!(await verifyPassword(str(body(req).password), getPasswordHash(store.db, id)!)))
      return false;
    return checkSecondStep(store.db, secret, id, str(body(req).code), when());
  };

  app.get('/api/mfa', async (req) => ({
    enabled: mfaEnabled(store.db, req.account!.id),
    recoveryLeft: recoveryLeft(store.db, req.account!.id),
  }));

  app.post('/api/mfa/start', async (req, reply) => {
    const id = req.account!.id;
    if (!limiter.allow(`start|${id}`)) return tooMany(reply);
    const made = beginMfa(store.db, secret, id, when());
    if (!made) return bad(reply, 409, 'Your authenticator app is already set up.');
    return {
      key: made.text,
      // Tapping this on the phone opens the authenticator app with the key already in it.
      otpauth: otpauthUrl(req.account!.name, made.secret),
    };
  });

  app.post('/api/mfa/enable', async (req, reply) => {
    const id = req.account!.id;
    if (!limiter.allow(`enable|${id}`)) return tooMany(reply);
    const codes = enableMfa(store.db, secret, id, str(body(req).code), when());
    if (!codes)
      return bad(
        reply,
        400,
        'That code isn’t right. Type the 6 digits the app shows now (they change every 30 seconds), or start again.',
      );
    // Someone who has just turned it on is told by email, when they have a confirmed address: if it wasn't them, the owner
    // hears about it straight away.
    const e = getEmail(store.db, id);
    if (e?.verified && o.mailer) {
      const mail = authenticatorOnMail(e.email, req.account!.name);
      setImmediate(() => {
        o.mailer!.send(mail).catch((err: Error) =>
          req.log.warn(`An email couldn't be sent: ${err.message}`),
        );
      });
    }
    return { ok: true, recoveryCodes: codes };
  });

  app.post('/api/mfa/disable', async (req, reply) => {
    const id = req.account!.id;
    // G-30: a sign-in through the tunnel always has the second step, so it can't be turned off from there.
    if (req.viaTunnel)
      return bad(reply, 403, 'The authenticator app can only be turned off on the home Wi-Fi.');
    if (!mfaEnabled(store.db, id)) return bad(reply, 400, 'The authenticator app isn’t set up.');
    if (!limiter.allow(`disable|${id}`)) return tooMany(reply);
    if (!(await proof(req))) return bad(reply, 400, 'The password or the code isn’t right.');
    clearMfa(store.db, id);
    // Every other device signs in again, as after a password change.
    signOutOtherDevices(store.db, id, req.device!.id, when());
    return { ok: true };
  });

  app.post('/api/mfa/recovery-codes', async (req, reply) => {
    const id = req.account!.id;
    if (!mfaEnabled(store.db, id)) return bad(reply, 400, 'The authenticator app isn’t set up.');
    if (!limiter.allow(`codes|${id}`)) return tooMany(reply);
    if (!(await proof(req))) return bad(reply, 400, 'The password or the code isn’t right.');
    return { ok: true, recoveryCodes: newCodes(store.db, id) };
  });

  // The admin, at home, clears someone's authenticator (a lost phone). They set it up again at their next log-in.
  app.post<{ Params: { id: string } }>(
    '/api/admin/accounts/:id/mfa/reset',
    { preHandler: requireAdmin },
    async (req, reply) => {
      if (!getAccount(store.db, req.params.id)) return bad(reply, 404, 'That person isn’t there.');
      clearMfa(store.db, req.params.id);
      // A lost or stolen phone's sign-in ends too: they log in again from scratch.
      signOutOtherDevices(store.db, req.params.id, '', when());
      return { ok: true };
    },
  );
}
