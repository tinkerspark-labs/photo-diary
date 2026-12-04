import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import type { Database } from 'better-sqlite3';
import { getAccountByName, type Account } from './accounts.js';

/**
 * Email on accounts (remote access R2): an address is only used for recovery once its person has typed back a code
 * sent to it, and a code works once, for 10 minutes, with five tries.
 */
export const CODE_MINUTES = 10;
export const CODE_TRIES = 5;
/** At most this many codes of one kind for one account in an hour, so the mailbox can't be flooded. */
export const CODES_PER_HOUR = 5;

export function emailProblem(e: unknown): string | undefined {
  if (typeof e !== 'string') return 'Enter an email address.';
  const t = e.trim();
  if (t.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t))
    return 'That doesn’t look like an email address. It should be like name@example.com.';
  return undefined;
}

export interface EmailState {
  email: string;
  verified: boolean;
  /** A new address waiting for its code. The confirmed one stays in use until it is confirmed. */
  pending?: string;
}

export function getEmail(db: Database, accountId: string): EmailState | undefined {
  const r = db
    .prepare('SELECT email, verified_at, pending_email FROM account_emails WHERE account_id = ?')
    .get(accountId) as
    { email: string; verified_at: string | null; pending_email: string | null } | undefined;
  return r
    ? {
        email: r.email,
        verified: !!r.verified_at,
        ...(r.pending_email ? { pending: r.pending_email } : {}),
      }
    : undefined;
}

/**
 * Sets an account's address. A first address (or one never confirmed) is unconfirmed until its code is typed back. A new
 * address for an account that already has a confirmed one only waits beside it: the confirmed one stays in use until
 * the new one is confirmed, so a change can't switch off recovery.
 */
export function setEmail(db: Database, accountId: string, email: string, now = new Date()): void {
  db.transaction(() => {
    // Earlier codes stop working, but stay on record: the hourly limit counts them.
    db.prepare('UPDATE email_codes SET used_at = ? WHERE account_id = ? AND used_at IS NULL').run(
      now.toISOString(),
      accountId,
    );
    const have = getEmail(db, accountId);
    if (have?.verified && have.email.toLowerCase() !== email.trim().toLowerCase()) {
      db.prepare('UPDATE account_emails SET pending_email = ? WHERE account_id = ?').run(
        email.trim(),
        accountId,
      );
      return;
    }
    db.prepare(
      `INSERT INTO account_emails (account_id, email, verified_at, pending_email, created_at) VALUES (?, ?, NULL, NULL, ?)
       ON CONFLICT(account_id) DO UPDATE SET email = excluded.email, verified_at = NULL, pending_email = NULL, created_at = excluded.created_at`,
    ).run(accountId, email.trim(), now.toISOString());
  })();
}

export function clearEmail(db: Database, accountId: string): void {
  db.transaction(() => {
    db.prepare('DELETE FROM account_emails WHERE account_id = ?').run(accountId);
    db.prepare('UPDATE email_codes SET used_at = ? WHERE account_id = ? AND used_at IS NULL').run(
      new Date().toISOString(),
      accountId,
    );
  })();
}

/** True when a different account has already confirmed this address. */
export function emailTakenByAnother(db: Database, accountId: string, email: string): boolean {
  return !!db
    .prepare(
      'SELECT 1 FROM account_emails WHERE lower(email) = lower(?) AND verified_at IS NOT NULL AND account_id != ?',
    )
    .get(email.trim(), accountId);
}

/** The account a name or a confirmed email address belongs to (a name is not case-sensitive). */
export function accountFor(db: Database, who: string): Account | undefined {
  const t = who.trim();
  if (!t) return undefined;
  const byEmail = t.includes('@')
    ? (db
        .prepare(
          'SELECT account_id FROM account_emails WHERE lower(email) = lower(?) AND verified_at IS NOT NULL',
        )
        .get(t) as { account_id: string } | undefined)
    : undefined;
  if (byEmail) {
    const a = db.prepare('SELECT name FROM accounts WHERE id = ?').get(byEmail.account_id) as
      { name: string } | undefined;
    return a ? getAccountByName(db, a.name) : undefined;
  }
  return getAccountByName(db, t);
}

const hashOf = (id: number | bigint, code: string) =>
  createHash('sha256').update(`${id}:${code}`).digest();

export type CodePurpose = 'verify' | 'recover';

/** True when a code for this account was sent less than `seconds` ago and can still be used. */
export function liveCodeWithin(
  db: Database,
  accountId: string,
  purpose: CodePurpose,
  seconds: number,
  now = new Date(),
): boolean {
  return !!db
    .prepare(
      `SELECT 1 FROM email_codes WHERE account_id = ? AND purpose = ? AND used_at IS NULL AND tries < ?
       AND created_at > ? AND expires_at > ? LIMIT 1`,
    )
    .get(
      accountId,
      purpose,
      CODE_TRIES,
      new Date(now.getTime() - seconds * 1000).toISOString(),
      now.toISOString(),
    );
}

export function codesInLastHour(
  db: Database,
  accountId: string,
  purpose: CodePurpose,
  now = new Date(),
): number {
  return db
    .prepare(
      'SELECT COUNT(*) FROM email_codes WHERE account_id = ? AND purpose = ? AND created_at > ?',
    )
    .pluck()
    .get(accountId, purpose, new Date(now.getTime() - 3600_000).toISOString()) as number;
}

/**
 * Makes a new 6-digit code for an account and address, replacing any earlier unused one (one at a time). Only its
 * hash is kept.
 */
export function issueCode(
  db: Database,
  a: { accountId: string; purpose: CodePurpose; email: string; now?: Date },
): string {
  const now = a.now ?? new Date();
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  db.transaction(() => {
    db.prepare(
      'UPDATE email_codes SET used_at = ? WHERE account_id = ? AND purpose = ? AND used_at IS NULL',
    ).run(now.toISOString(), a.accountId, a.purpose);
    const id = db
      .prepare(
        `INSERT INTO email_codes (account_id, purpose, email, code_hash, created_at, expires_at)
         VALUES (?, ?, ?, '', ?, ?)`,
      )
      .run(
        a.accountId,
        a.purpose,
        a.email.trim(),
        now.toISOString(),
        new Date(now.getTime() + CODE_MINUTES * 60_000).toISOString(),
      ).lastInsertRowid;
    db.prepare('UPDATE email_codes SET code_hash = ? WHERE id = ?').run(
      hashOf(id, code).toString('hex'),
      id,
    );
  })();
  return code;
}

export type CodeResult = 'ok' | 'wrong' | 'expired' | 'locked' | 'none' | 'taken';

/** Checks a typed code against the newest unused one. A right code is used up; a wrong one costs a try. */
export function checkCode(
  db: Database,
  /** `consume: false` only looks (a wrong code still costs a try): used when another check must pass before it is used up. */
  a: { accountId: string; purpose: CodePurpose; code: string; now?: Date; consume?: boolean },
): CodeResult & string {
  const now = a.now ?? new Date();
  const row = db
    .prepare(
      `SELECT id, code_hash, expires_at, tries, email FROM email_codes
       WHERE account_id = ? AND purpose = ? AND used_at IS NULL ORDER BY id DESC LIMIT 1`,
    )
    .get(a.accountId, a.purpose) as
    { id: number; code_hash: string; expires_at: string; tries: number; email: string } | undefined;
  if (!row) return 'none';
  if (row.expires_at <= now.toISOString()) return 'expired';
  if (row.tries >= CODE_TRIES) return 'locked';
  const typed = hashOf(row.id, a.code.trim());
  const stored = Buffer.from(row.code_hash, 'hex');
  if (stored.length !== typed.length || !timingSafeEqual(stored, typed)) {
    db.prepare('UPDATE email_codes SET tries = tries + 1 WHERE id = ?').run(row.id);
    return 'wrong';
  }
  if (a.consume === false) return 'ok';
  try {
    db.transaction(() => {
      db.prepare('UPDATE email_codes SET used_at = ? WHERE id = ?').run(now.toISOString(), row.id);
      if (a.purpose === 'verify')
        db.prepare(
          `UPDATE account_emails SET email = ?, verified_at = ?, pending_email = NULL
           WHERE account_id = ? AND (lower(email) = lower(?) OR lower(pending_email) = lower(?))`,
        ).run(row.email, now.toISOString(), a.accountId, row.email, row.email);
    })();
  } catch (e) {
    // Someone else confirmed this address first (it can belong to one account only): the code is used up.
    if (/UNIQUE/i.test((e as Error).message)) {
      db.prepare('UPDATE email_codes SET used_at = ? WHERE id = ?').run(now.toISOString(), row.id);
      return 'taken';
    }
    throw e;
  }
  return 'ok';
}
