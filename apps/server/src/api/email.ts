import type { FastifyInstance, FastifyRequest } from 'fastify';
import { RateLimiter } from '../auth.js';
import {
  getAccount,
  getPasswordHash,
  hashPassword,
  logSignin,
  passwordProblem,
  setPassword,
  signOutOtherDevices,
  verifyPassword,
} from '../db/accounts.js';
import {
  CODES_PER_HOUR,
  accountFor,
  checkCode,
  clearEmail,
  codesInLastHour,
  emailProblem,
  emailTakenByAnother,
  getEmail,
  issueCode,
  liveCodeWithin,
  setEmail,
} from '../db/email.js';
import { checkSecondStep, mfaEnabled } from '../db/mfa.js';
import type { DbStore } from '../db/store.js';
import { bad, body, str } from './util.js';
import {
  addressChangeAskedMail,
  addressChangedMail,
  codeMail,
  passwordChangedMail,
  type Mailer,
} from '../mail.js';

/** The same answer for every name and address, so it can't be used to find out who has an account (G-14). */
const SENT =
  'If that matches an account with a confirmed email address, we have sent it a code. It works for 10 minutes.';
const NOT_SET_UP =
  'Emailing isn’t set up for this diary yet, so a code can’t be sent. Ask the admin.';
const BAD_CODE =
  'That code didn’t work. It may have expired or been used: ask for a new one and try again.';

/**
 * Email on accounts and recovering a password by email (remote access R2, G-29). Only a confirmed address is ever used
 * to recover an account. A code is 6 digits, works once, for 10 minutes and five tries. The same answer comes back
 * whoever is asked about, and the email is sent after the answer, so neither the words nor the time give an account away.
 */
export function registerEmailRoutes(
  app: FastifyInstance,
  o: { store: DbStore; mailer?: Mailer; limiter: RateLimiter; now: () => number; secret: string },
) {
  const { store, mailer, now } = o;
  const when = () => new Date(now());
  // Wrong codes, counted per address of the person trying and per whoever they are trying to recover.
  const tryLimiter = new RateLimiter(10, 60_000, now);
  const sendLater = (mail: Parameters<Mailer['send']>[0], req: FastifyRequest) => {
    if (!mailer) return;
    // After the answer has gone, so the time a send takes tells nothing.
    setImmediate(() => {
      mailer
        .send(mail)
        .catch((e: Error) => req.log.warn(`An email couldn't be sent: ${e.message}`));
    });
  };

  // ---- the signed-in person's own address
  app.get('/api/email', async (req) => ({
    enabled: !!mailer,
    ...(getEmail(store.db, req.account!.id) ?? {}),
  }));

  /** Changing or removing an address needs the person's own password, so a borrowed phone can't take over recovery. */
  const passwordIsHers = async (req: FastifyRequest) =>
    verifyPassword(str(body(req).password), getPasswordHash(store.db, req.account!.id)!);
  const WRONG_PASSWORD = 'That isn’t your password. Type the password you log in with.';

  app.put('/api/email', async (req, reply) => {
    if (!mailer) return bad(reply, 503, NOT_SET_UP);
    const id = req.account!.id;
    if (!tryLimiter.allow(`put|${id}`))
      return bad(reply, 429, 'Too many tries. Wait a minute and try again.');
    const problem = emailProblem(body(req).email);
    if (problem) return bad(reply, 400, problem);
    if (!(await passwordIsHers(req))) return bad(reply, 400, WRONG_PASSWORD);
    const email = str(body(req).email).trim();
    const sentTo = `If that address can be used, a code has been sent to ${email}. Type it below.`;
    // The same answer whether or not someone else already has the address, so this can't be used to find out whose it is.
    if (emailTakenByAnother(store.db, id, email)) return { ok: true, message: sentTo };
    if (codesInLastHour(store.db, id, 'verify', when()) >= CODES_PER_HOUR)
      return bad(reply, 429, 'A few codes have been sent already. Wait a while, then try again.');
    const before = getEmail(store.db, id);
    setEmail(store.db, id, email, when());
    const code = issueCode(store.db, { accountId: id, purpose: 'verify', email, now: when() });
    sendLater(codeMail(email, code, 'verify'), req);
    // A confirmed address that is about to be replaced hears about it.
    if (before?.verified && before.email.toLowerCase() !== email.toLowerCase())
      sendLater(addressChangeAskedMail(before.email, req.account!.name, email), req);
    return { ok: true, message: sentTo };
  });

  app.post('/api/email/verify', async (req, reply) => {
    const id = req.account!.id;
    const before = getEmail(store.db, id);
    if (!before) return bad(reply, 400, 'Add an email address first.');
    if (!tryLimiter.allow(`verify|${id}`))
      return bad(reply, 429, 'Too many tries. Wait a minute and try again.');
    const r = checkCode(store.db, {
      accountId: id,
      purpose: 'verify',
      code: str(body(req).code),
      now: when(),
    });
    if (r === 'wrong') return bad(reply, 400, 'That isn’t the code. Check it and try again.');
    if (r === 'taken')
      return bad(
        reply,
        409,
        'Someone else confirmed that address first, so it can’t be used on this account.',
      );
    if (r !== 'ok') return bad(reply, 400, BAD_CODE);
    const after = getEmail(store.db, id)!;
    if (before.verified && before.email.toLowerCase() !== after.email.toLowerCase())
      sendLater(addressChangedMail(before.email, req.account!.name, after.email), req);
    return { ok: true, ...after };
  });

  app.post('/api/email/remove', async (req, reply) => {
    if (!(await passwordIsHers(req))) return bad(reply, 400, WRONG_PASSWORD);
    clearEmail(store.db, req.account!.id);
    return { ok: true };
  });

  // ---- recovering a password by email: open routes, so no session, and nothing here says who exists
  app.post('/api/recover/start', async (req, reply) => {
    if (!mailer) return bad(reply, 503, NOT_SET_UP);
    if (!o.limiter.allow(req.ip))
      return bad(reply, 429, 'Too many tries. Wait a minute and try again.');
    const who = str(body(req).who);
    // Everything that depends on whether the name matches happens after the answer has gone, so the time taken is the same.
    setImmediate(() => {
      try {
        const account = accountFor(store.db, who);
        const e = account && !account.disabledAt ? getEmail(store.db, account.id) : undefined;
        if (!account || !e?.verified) return;
        if (codesInLastHour(store.db, account.id, 'recover', when()) >= CODES_PER_HOUR) return;
        // A code sent a moment ago is still good: asking again doesn't replace it, so it can't be knocked out from afar.
        if (liveCodeWithin(store.db, account.id, 'recover', 60, when())) return;
        const code = issueCode(store.db, {
          accountId: account.id,
          purpose: 'recover',
          email: e.email,
          now: when(),
        });
        mailer
          .send(codeMail(e.email, code, 'recover'))
          .catch((err: Error) => req.log.warn(`An email couldn't be sent: ${err.message}`));
      } catch (err) {
        req.log.warn(`A recovery code couldn't be made: ${(err as Error).message}`);
      }
    });
    return { ok: true, message: SENT };
  });

  app.post('/api/recover/finish', async (req, reply) => {
    if (!o.limiter.allow(req.ip))
      return bad(reply, 429, 'Too many tries. Wait a minute and try again.');
    const who = str(body(req).who);
    // The rules for the new password come first and are the same for everyone, so a weak password says nothing about
    // whether the name exists.
    const problem = passwordProblem(body(req).password);
    if (problem) return bad(reply, 400, problem);
    const account = accountFor(store.db, who);
    // Tries are counted against the account when there is one, however its name or address was spelled.
    const key = account
      ? `finish|${account.id}`
      : `finish|${who.trim().toLowerCase().slice(0, 80)}`;
    if (!tryLimiter.allow(`finish|${req.ip}`) || !tryLimiter.allow(key))
      return bad(reply, 429, 'Too many tries. Wait a minute and try again.');
    const e = account && !account.disabledAt ? getEmail(store.db, account.id) : undefined;
    // The same refusal whether the account, the address or the code is the problem.
    if (!account || !e?.verified) return bad(reply, 400, BAD_CODE);
    // The emailed code is looked at first without using it up, so a wrong one can't burn the person's authenticator code or
    // recovery code; then (G-29) an account with an authenticator needs its code as well, refused with the same words;
    // and only then is the emailed code used.
    const peek = checkCode(store.db, {
      accountId: account.id,
      purpose: 'recover',
      code: str(body(req).code),
      now: when(),
      consume: false,
    });
    if (peek !== 'ok') return bad(reply, 400, BAD_CODE);
    if (
      mfaEnabled(store.db, account.id) &&
      !checkSecondStep(store.db, o.secret, account.id, str(body(req).second), when())
    )
      return bad(reply, 400, BAD_CODE);
    const r = checkCode(store.db, {
      accountId: account.id,
      purpose: 'recover',
      code: str(body(req).code),
      now: when(),
    });
    if (r !== 'ok') return bad(reply, 400, BAD_CODE);
    setPassword(store.db, account.id, await hashPassword(str(body(req).password)), false);
    // Every device signs in again with the new password.
    signOutOtherDevices(store.db, account.id, '', when());
    logSignin(store.db, { nameTried: account.name, result: 'recovered', ip: req.ip, now: when() });
    sendLater(passwordChangedMail(e.email, getAccount(store.db, account.id)!.name), req);
    return { ok: true, message: 'Your password has been changed. Log in with it.' };
  });
}
