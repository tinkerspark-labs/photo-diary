import type { Database } from 'better-sqlite3';
import {
  base32,
  decryptSecret,
  encryptSecret,
  hashRecovery,
  matchStep,
  newRecoveryCodes,
  newSecret,
  normaliseRecovery,
} from '../mfa.js';

/** The second step (remote access R3): an authenticator app's code, with eight one-time recovery codes. */
export function mfaEnabled(db: Database, accountId: string): boolean {
  return !!db
    .prepare('SELECT 1 FROM account_mfa WHERE account_id = ? AND enabled_at IS NOT NULL')
    .get(accountId);
}

export function recoveryLeft(db: Database, accountId: string): number {
  return db
    .prepare('SELECT COUNT(*) FROM mfa_recovery_codes WHERE account_id = ? AND used_at IS NULL')
    .pluck()
    .get(accountId) as number;
}

/** Makes a secret that waits for its first code (replacing an earlier unconfirmed one). Undefined when already on. */
export function beginMfa(
  db: Database,
  key: string,
  accountId: string,
  now = new Date(),
): { secret: Buffer; text: string } | undefined {
  if (mfaEnabled(db, accountId)) return undefined;
  const secret = newSecret();
  db.prepare(
    `INSERT INTO account_mfa (account_id, secret_enc, enabled_at, last_step, created_at) VALUES (?, ?, NULL, 0, ?)
     ON CONFLICT(account_id) DO UPDATE SET secret_enc = excluded.secret_enc, enabled_at = NULL, last_step = 0, created_at = excluded.created_at`,
  ).run(accountId, encryptSecret(key, secret), now.toISOString());
  return { secret, text: base32(secret) };
}

function writeCodes(db: Database, accountId: string): string[] {
  const codes = newRecoveryCodes();
  db.prepare('DELETE FROM mfa_recovery_codes WHERE account_id = ?').run(accountId);
  const add = db.prepare('INSERT INTO mfa_recovery_codes (account_id, code_hash) VALUES (?, ?)');
  for (const c of codes) add.run(accountId, hashRecovery(c));
  return codes;
}

/** Turns it on when the first code from the app is right, and returns the recovery codes (shown once, never again). */
export function enableMfa(
  db: Database,
  key: string,
  accountId: string,
  code: string,
  now = new Date(),
): string[] | undefined {
  const row = db
    .prepare('SELECT secret_enc FROM account_mfa WHERE account_id = ? AND enabled_at IS NULL')
    .get(accountId) as { secret_enc: string } | undefined;
  const secret = row && decryptSecret(key, row.secret_enc);
  if (!secret) return undefined;
  const step = matchStep(secret, code, now.getTime(), 0);
  if (step === undefined) return undefined;
  return db.transaction(() => {
    db.prepare('UPDATE account_mfa SET enabled_at = ?, last_step = ? WHERE account_id = ?').run(
      now.toISOString(),
      step,
      accountId,
    );
    return writeCodes(db, accountId);
  })();
}

/**
 * The second step at log-in: a 6-digit code from the app (each step works once), or one of the recovery codes (each
 * works once). A secret that can't be read (SESSION_SECRET changed) leaves only the recovery codes, never no check.
 */
export function checkSecondStep(
  db: Database,
  key: string,
  accountId: string,
  typed: string,
  now = new Date(),
): boolean {
  const row = db
    .prepare(
      'SELECT secret_enc, last_step FROM account_mfa WHERE account_id = ? AND enabled_at IS NOT NULL',
    )
    .get(accountId) as { secret_enc: string; last_step: number } | undefined;
  if (!row) return false;
  if (/^\s*\d[\d\s]*$/.test(typed)) {
    const secret = decryptSecret(key, row.secret_enc);
    const step = secret ? matchStep(secret, typed, now.getTime(), row.last_step) : undefined;
    if (step === undefined) return false;
    // Only moves forward: two sign-ins at once can't both use the same step.
    return (
      db
        .prepare('UPDATE account_mfa SET last_step = ? WHERE account_id = ? AND last_step < ?')
        .run(step, accountId, step).changes === 1
    );
  }
  if (normaliseRecovery(typed).length < 8) return false;
  return (
    db
      .prepare(
        'UPDATE mfa_recovery_codes SET used_at = ? WHERE account_id = ? AND code_hash = ? AND used_at IS NULL',
      )
      .run(now.toISOString(), accountId, hashRecovery(typed)).changes === 1
  );
}

/** New recovery codes, replacing the old ones (after the person has proved it is them). */
export function newCodes(db: Database, accountId: string): string[] {
  return writeCodes(db, accountId);
}

export function clearMfa(db: Database, accountId: string): void {
  db.transaction(() => {
    db.prepare('DELETE FROM mfa_recovery_codes WHERE account_id = ?').run(accountId);
    db.prepare('DELETE FROM account_mfa WHERE account_id = ?').run(accountId);
  })();
}
