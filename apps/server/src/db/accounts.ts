import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import type { Database } from 'better-sqlite3';

/** Accounts, devices, the sign-in log and password requests (DD-04, plan: Phase 1 of accounts). */

// ---- passwords: salted scrypt from node:crypto, so there is no new dependency (G-19, G-28)
const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 32;

const derive = (password: string, salt: Buffer, n = N): Promise<Buffer> =>
  new Promise((resolve, reject) =>
    scryptCb(password.normalize('NFKC'), salt, KEYLEN, { N: n, r: R, p: P }, (e, k) =>
      e ? reject(e) : resolve(k),
    ),
  );

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return `scrypt$${N}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, n, salt, key] = stored.split('$');
  if (kind !== 'scrypt' || !n || !salt || !key) return false;
  const want = Buffer.from(key, 'base64');
  const got = await derive(password, Buffer.from(salt, 'base64'), Number(n));
  return got.length === want.length && timingSafeEqual(got, want);
}

/** A hash to compare against when the name doesn't exist, so a wrong name and a wrong password take the same time. */
let decoy: Promise<string> | undefined;
export const decoyHash = () => (decoy ??= hashPassword('not-a-real-password'));

export const PASSWORD_MIN = 10;

/** Passwords everyone tries first. A short list is enough: it stops the obvious, and the length rule does the rest. */
const COMMON = new Set(
  [
    'password123',
    'password12345',
    'passw0rd123',
    '1234567890',
    '12345678910',
    '0123456789',
    'qwertyuiop',
    'qwerty12345',
    'qwertyuiop123',
    'letmein1234',
    'welcome1234',
    'welcome12345',
    'iloveyou123',
    'abc1234567',
    'admin12345',
    'administrator',
    'photodiary',
    'photodiary1',
    'photodiary123',
    'changeme123',
    'canberra123',
    'canberra2026',
    'monkey12345',
    'football123',
    'baseball123',
    'dragon12345',
    'sunshine123',
    'princess123',
    'trustno1234',
    'superman123',
  ].map((p) => p.toLowerCase()),
);
export const NAME_MAX = 40;
export const DEVICE_NAME_MAX = 40;

export function passwordProblem(p: unknown): string | undefined {
  if (typeof p !== 'string' || p.length < PASSWORD_MIN)
    return `Use at least ${PASSWORD_MIN} characters for the password.`;
  if (p.length > 200) return 'That password is too long.';
  if (COMMON.has(p.toLowerCase()) || /^(.)\1+$/.test(p))
    return 'That password is one that people try first. Choose something longer that only you would think of.';
  return undefined;
}

export function nameProblem(n: unknown): string | undefined {
  if (typeof n !== 'string' || !n.trim()) return 'Enter a name.';
  if (n.trim().length > NAME_MAX) return `Use ${NAME_MAX} characters or fewer for the name.`;
  return undefined;
}

/** A readable temporary password: 12 characters, no look-alikes. */
export function temporaryPassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = randomBytes(12);
  let out = '';
  for (let i = 0; i < 12; i++) out += letters[bytes[i]! % letters.length];
  return `${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8)}`;
}

// ---- accounts
interface RawAccount {
  id: string;
  name: string;
  password_hash: string;
  is_admin: number;
  must_change_password: number;
  storage_limit_bytes: number | null;
  created_at: string;
  disabled_at: string | null;
}
export interface Account {
  id: string;
  name: string;
  isAdmin: boolean;
  mustChangePassword: boolean;
  storageLimitBytes: number | null;
  createdAt: string;
  disabledAt: string | null;
}
const toAccount = (r: RawAccount): Account => ({
  id: r.id,
  name: r.name,
  isAdmin: !!r.is_admin,
  mustChangePassword: !!r.must_change_password,
  storageLimitBytes: r.storage_limit_bytes,
  createdAt: r.created_at,
  disabledAt: r.disabled_at,
});

const newId = (prefix: string) => `${prefix}_${randomBytes(9).toString('hex')}`;

export const accountCount = (db: Database): number =>
  (db.prepare('SELECT COUNT(*) AS n FROM accounts').get() as { n: number }).n;

export function getAccount(db: Database, id: string): Account | undefined {
  const r = db.prepare('SELECT * FROM accounts WHERE id = ?').get(id) as RawAccount | undefined;
  return r && toAccount(r);
}

export function getAccountByName(
  db: Database,
  name: string,
): (Account & { passwordHash: string }) | undefined {
  const r = db.prepare('SELECT * FROM accounts WHERE name = ?').get(name.trim()) as
    RawAccount | undefined;
  return r && { ...toAccount(r), passwordHash: r.password_hash };
}

export const getPasswordHash = (db: Database, id: string): string | undefined =>
  (
    db.prepare('SELECT password_hash FROM accounts WHERE id = ?').get(id) as
      { password_hash: string } | undefined
  )?.password_hash;

export function listAccounts(db: Database): Account[] {
  return (db.prepare('SELECT * FROM accounts ORDER BY created_at, name').all() as RawAccount[]).map(
    toAccount,
  );
}

export class NameTaken extends Error {
  constructor() {
    super('Someone already has that name.');
  }
}

export function createAccount(
  db: Database,
  a: {
    name: string;
    passwordHash: string;
    isAdmin?: boolean;
    mustChangePassword?: boolean;
    now?: Date;
  },
): Account {
  if (getAccountByName(db, a.name)) throw new NameTaken();
  const id = newId('a');
  db.prepare(
    `INSERT INTO accounts (id, name, password_hash, is_admin, must_change_password, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    a.name.trim(),
    a.passwordHash,
    a.isAdmin ? 1 : 0,
    a.mustChangePassword ? 1 : 0,
    (a.now ?? new Date()).toISOString(),
  );
  return getAccount(db, id)!;
}

export function renameAccount(db: Database, id: string, name: string): void {
  const other = getAccountByName(db, name);
  if (other && other.id !== id) throw new NameTaken();
  db.prepare('UPDATE accounts SET name = ? WHERE id = ?').run(name.trim(), id);
}

export function setPassword(
  db: Database,
  id: string,
  passwordHash: string,
  mustChange: boolean,
): void {
  db.prepare('UPDATE accounts SET password_hash = ?, must_change_password = ? WHERE id = ?').run(
    passwordHash,
    mustChange ? 1 : 0,
    id,
  );
}

/** Another admin has to exist before an admin can be disabled or lose the flag, or nobody could manage accounts. */
export function otherActiveAdmins(db: Database, id: string): number {
  return (
    db
      .prepare(
        'SELECT COUNT(*) AS n FROM accounts WHERE is_admin = 1 AND disabled_at IS NULL AND id != ?',
      )
      .get(id) as { n: number }
  ).n;
}

export function setAdmin(db: Database, id: string, isAdmin: boolean): void {
  db.prepare('UPDATE accounts SET is_admin = ? WHERE id = ?').run(isAdmin ? 1 : 0, id);
}

export function setDisabled(db: Database, id: string, disabled: boolean, now = new Date()): void {
  db.transaction(() => {
    db.prepare('UPDATE accounts SET disabled_at = ? WHERE id = ?').run(
      disabled ? now.toISOString() : null,
      id,
    );
    if (disabled)
      db.prepare(
        'UPDATE devices SET signed_out_at = ? WHERE account_id = ? AND signed_out_at IS NULL',
      ).run(now.toISOString(), id);
  })();
}

/** The first admin by creation date: the one `RESET_ADMIN_PASSWORD` resets. */
export function firstAdmin(db: Database): Account | undefined {
  const r = db
    .prepare(
      'SELECT * FROM accounts WHERE is_admin = 1 AND disabled_at IS NULL ORDER BY created_at LIMIT 1',
    )
    .get() as RawAccount | undefined;
  return r && toAccount(r);
}

// ---- devices
interface RawDevice {
  id: string;
  account_id: string;
  name: string;
  created_at: string;
  last_seen_at: string;
  signed_out_at: string | null;
}
export interface Device {
  id: string;
  accountId: string;
  name: string;
  createdAt: string;
  lastSeenAt: string;
  signedOutAt: string | null;
}
const toDevice = (r: RawDevice): Device => ({
  id: r.id,
  accountId: r.account_id,
  name: r.name,
  createdAt: r.created_at,
  lastSeenAt: r.last_seen_at,
  signedOutAt: r.signed_out_at,
});

export function createDevice(
  db: Database,
  a: { accountId: string; name?: string; now?: Date },
): Device {
  const id = newId('v');
  const at = (a.now ?? new Date()).toISOString();
  db.prepare(
    'INSERT INTO devices (id, account_id, name, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)',
  ).run(id, a.accountId, (a.name ?? '').trim().slice(0, DEVICE_NAME_MAX), at, at);
  return getDevice(db, id)!;
}

export function getDevice(db: Database, id: string): Device | undefined {
  const r = db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as RawDevice | undefined;
  return r && toDevice(r);
}

const sessionStatements = new WeakMap<Database, ReturnType<Database['prepare']>>();
/** The device and its account in one query, for the request hook (the statement is prepared once per database). */
export function sessionLookup(
  db: Database,
  deviceId: string,
): { device: Device; account: Account } | undefined {
  let st = sessionStatements.get(db);
  if (!st) {
    st = db.prepare(
      `SELECT d.id AS d_id, d.account_id AS d_account_id, d.name AS d_name, d.created_at AS d_created_at,
              d.last_seen_at AS d_last_seen_at, d.signed_out_at AS d_signed_out_at,
              a.id AS a_id, a.name AS a_name, a.password_hash AS a_password_hash, a.is_admin AS a_is_admin,
              a.must_change_password AS a_must_change_password, a.storage_limit_bytes AS a_storage_limit_bytes,
              a.created_at AS a_created_at, a.disabled_at AS a_disabled_at
       FROM devices d JOIN accounts a ON a.id = d.account_id WHERE d.id = ?`,
    );
    sessionStatements.set(db, st);
  }
  const r = st.get(deviceId) as Record<string, unknown> | undefined;
  if (!r) return undefined;
  return {
    device: toDevice({
      id: r.d_id,
      account_id: r.d_account_id,
      name: r.d_name,
      created_at: r.d_created_at,
      last_seen_at: r.d_last_seen_at,
      signed_out_at: r.d_signed_out_at,
    } as RawDevice),
    account: toAccount({
      id: r.a_id,
      name: r.a_name,
      password_hash: r.a_password_hash,
      is_admin: r.a_is_admin,
      must_change_password: r.a_must_change_password,
      storage_limit_bytes: r.a_storage_limit_bytes,
      created_at: r.a_created_at,
      disabled_at: r.a_disabled_at,
    } as RawAccount),
  };
}

export function listDevices(db: Database, accountId: string): Device[] {
  return (
    db
      .prepare(
        'SELECT * FROM devices WHERE account_id = ? AND signed_out_at IS NULL ORDER BY last_seen_at DESC',
      )
      .all(accountId) as RawDevice[]
  ).map(toDevice);
}

export function renameDevice(db: Database, id: string, name: string): void {
  db.prepare('UPDATE devices SET name = ? WHERE id = ?').run(
    name.trim().slice(0, DEVICE_NAME_MAX),
    id,
  );
}

export function signOutDevice(db: Database, id: string, now = new Date()): void {
  db.prepare('UPDATE devices SET signed_out_at = ? WHERE id = ? AND signed_out_at IS NULL').run(
    now.toISOString(),
    id,
  );
}

/** A device that was signed out comes back when its owner signs in on it again: same row, same name. */
export function reviveDevice(db: Database, id: string, now = new Date()): void {
  db.prepare('UPDATE devices SET signed_out_at = NULL, last_seen_at = ? WHERE id = ?').run(
    now.toISOString(),
    id,
  );
}

/** Signs out every device of an account except one (after a password change). */
export function signOutOtherDevices(
  db: Database,
  accountId: string,
  keepId: string,
  now = new Date(),
): void {
  db.prepare(
    'UPDATE devices SET signed_out_at = ? WHERE account_id = ? AND id != ? AND signed_out_at IS NULL',
  ).run(now.toISOString(), accountId, keepId);
}

/** Records that a device was used, at most every 5 minutes so reads stay cheap. */
export function touchDevice(db: Database, d: Device, now = new Date()): void {
  if (now.getTime() - Date.parse(d.lastSeenAt) < 5 * 60_000) return;
  db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(now.toISOString(), d.id);
}

/** What History shows beside a change: "Tom · Kitchen tablet", or just the name if the device isn't named yet. */
export const historyLabel = (a: Pick<Account, 'name'>, d: Pick<Device, 'name'>): string =>
  d.name ? `${a.name} · ${d.name}` : a.name;

// ---- the sign-in log (kept 90 days)
export const SIGNIN_LOG_DAYS = 90;

export function logSignin(
  db: Database,
  a: { nameTried: string; deviceId?: string; result: string; ip?: string; now?: Date },
): void {
  db.prepare(
    'INSERT INTO signin_log (at, name_tried, device_id, result, ip) VALUES (?, ?, ?, ?, ?)',
  ).run(
    (a.now ?? new Date()).toISOString(),
    a.nameTried.slice(0, 80),
    a.deviceId ?? null,
    a.result,
    a.ip ?? null,
  );
}

export interface SigninEntry {
  at: string;
  nameTried: string;
  result: string;
  deviceName: string | null;
}
export function recentSignins(db: Database, limit = 100): SigninEntry[] {
  return (
    db
      .prepare(
        `SELECT l.at, l.name_tried, l.result, d.name AS device_name FROM signin_log l
         LEFT JOIN devices d ON d.id = l.device_id ORDER BY l.id DESC LIMIT ?`,
      )
      .all(limit) as {
      at: string;
      name_tried: string;
      result: string;
      device_name: string | null;
    }[]
  ).map((r) => ({
    at: r.at,
    nameTried: r.name_tried,
    result: r.result,
    deviceName: r.device_name,
  }));
}

export function pruneSigninLog(db: Database, now = new Date()): void {
  db.prepare('DELETE FROM signin_log WHERE at < ?').run(
    new Date(now.getTime() - SIGNIN_LOG_DAYS * 86400_000).toISOString(),
  );
}

// ---- forgot-password requests
export function requestPasswordReset(db: Database, accountId: string, now = new Date()): void {
  const open = db
    .prepare('SELECT 1 FROM password_requests WHERE account_id = ? AND handled_at IS NULL')
    .get(accountId);
  if (open) return;
  db.prepare('INSERT INTO password_requests (account_id, requested_at) VALUES (?, ?)').run(
    accountId,
    now.toISOString(),
  );
}

export interface PasswordRequest {
  id: number;
  accountId: string;
  accountName: string;
  requestedAt: string;
}
export function openPasswordRequests(db: Database): PasswordRequest[] {
  return (
    db
      .prepare(
        `SELECT r.id, r.account_id, a.name, r.requested_at FROM password_requests r
         JOIN accounts a ON a.id = r.account_id
         WHERE r.handled_at IS NULL AND a.disabled_at IS NULL ORDER BY r.id`,
      )
      .all() as { id: number; account_id: string; name: string; requested_at: string }[]
  ).map((r) => ({
    id: r.id,
    accountId: r.account_id,
    accountName: r.name,
    requestedAt: r.requested_at,
  }));
}

export function getPasswordRequest(db: Database, id: number): PasswordRequest | undefined {
  return openPasswordRequests(db).find((r) => r.id === id);
}

export function handlePasswordRequest(db: Database, id: number, now = new Date()): void {
  db.prepare('UPDATE password_requests SET handled_at = ? WHERE id = ?').run(now.toISOString(), id);
}

/**
 * The lost-password escape: `RESET_ADMIN_PASSWORD` in Portainer. It resets the first admin's password (to be
 * changed at the next sign-in) and signs that admin's devices out. It is one-shot: the value that was applied is
 * remembered as a hash, so leaving the variable in place doesn't reset the password again on every start.
 */
export async function resetAdminPassword(
  db: Database,
  password: string,
  now = new Date(),
): Promise<{ ok: true; name: string } | { ok: false; reason: string }> {
  const admin = firstAdmin(db);
  if (!admin) return { ok: false, reason: 'there is no admin account yet' };
  const problem = passwordProblem(password);
  if (problem) return { ok: false, reason: problem };
  const mark = createHash('sha256').update(password).digest('hex');
  const applied = db.prepare("SELECT value FROM meta WHERE key = 'admin_reset_applied'").get() as
    { value: string } | undefined;
  if (applied?.value === mark)
    return { ok: false, reason: 'it was already used on an earlier start, so remove it' };
  const hash = await hashPassword(password);
  db.transaction(() => {
    setPassword(db, admin.id, hash, true);
    // A lost phone is the other way of being locked out: the reset clears the admin's authenticator too, to be set up again.
    db.prepare('DELETE FROM mfa_recovery_codes WHERE account_id = ?').run(admin.id);
    db.prepare('DELETE FROM account_mfa WHERE account_id = ?').run(admin.id);
    db.prepare(
      'UPDATE devices SET signed_out_at = ? WHERE account_id = ? AND signed_out_at IS NULL',
    ).run(now.toISOString(), admin.id);
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('admin_reset_applied', ?)").run(
      mark,
    );
  })();
  return { ok: true, name: admin.name };
}

// ---- a restore replaces the database, but must never reopen the first-run setup or sign the admin out
type Row = Record<string, unknown>;
export interface AccessSnapshot {
  accounts: Row[];
  devices: Row[];
  /** Second steps and confirmed addresses, which a restore must never weaken or drop for the accounts it keeps. */
  mfa: Row[];
  mfaCodes: Row[];
  emails: Row[];
  requester: { accountId: string; deviceId: string };
}

export function captureAccess(
  db: Database,
  requester: { accountId: string; deviceId: string },
): AccessSnapshot {
  return {
    accounts: db.prepare('SELECT * FROM accounts').all() as Row[],
    devices: db.prepare('SELECT * FROM devices WHERE signed_out_at IS NULL').all() as Row[],
    mfa: db.prepare('SELECT * FROM account_mfa').all() as Row[],
    mfaCodes: db.prepare('SELECT * FROM mfa_recovery_codes').all() as Row[],
    emails: db.prepare('SELECT * FROM account_emails').all() as Row[],
    requester,
  };
}

function insertRow(db: Database, table: string, row: Row): void {
  const cols = Object.keys(row);
  db.prepare(
    `INSERT OR IGNORE INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => '@' + c).join(', ')})`,
  ).run(row);
}

/**
 * After a restore: a backup with no accounts (an older one) gets the running accounts and devices back, so setup
 * can't reopen; a backup with accounts keeps its own, and the person who restored stays signed in when their
 * account is in it, or their name is free to put back.
 */
export function reapplyAccess(db: Database, snap: AccessSnapshot): void {
  db.transaction(() => {
    orphansBecomeUnclaimed(db);
    if (accountCount(db) === 0) {
      for (const a of snap.accounts) insertRow(db, 'accounts', a);
      for (const d of snap.devices) insertRow(db, 'devices', d);
      carrySecondSteps(db, snap);
      orphansBecomeUnclaimed(db);
      return;
    }
    const { accountId, deviceId } = snap.requester;
    if (!getAccount(db, accountId)) {
      const mine = snap.accounts.find((a) => a.id === accountId);
      if (mine && !getAccountByName(db, String(mine.name))) insertRow(db, 'accounts', mine);
    }
    if (getAccount(db, accountId) && !getDevice(db, deviceId)) {
      const dev = snap.devices.find((d) => d.id === deviceId);
      if (dev) insertRow(db, 'devices', dev);
    }
    carrySecondSteps(db, snap);
    orphansBecomeUnclaimed(db);
  })();
}

/**
 * A restore never weakens a person's sign-in: the authenticator (and its recovery codes) and the confirmed address they had
 * when it began are put back for every account that is still there, over whatever the backup held.
 */
function carrySecondSteps(db: Database, snap: AccessSnapshot): void {
  const here = (r: Row) => !!db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(r.account_id);
  const put = (table: string, row: Row) => {
    const cols = Object.keys(row);
    db.prepare(
      `INSERT OR REPLACE INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => '@' + c).join(', ')})`,
    ).run(row);
  };
  for (const r of snap.mfa.filter(here)) {
    db.prepare('DELETE FROM mfa_recovery_codes WHERE account_id = ?').run(r.account_id);
    put('account_mfa', r);
  }
  for (const r of snap.mfaCodes.filter(here)) put('mfa_recovery_codes', r);
  for (const r of snap.emails.filter(here)) put('account_emails', r);
}

/**
 * A restored diary or photo whose owner isn't among the accounts any more (an older backup, or one from before
 * someone was added) is left unclaimed, for the admin to hand over. Nothing is lost, and nobody sees it meanwhile.
 */
function orphansBecomeUnclaimed(db: Database): void {
  const gone = 'owner_id IS NOT NULL AND owner_id NOT IN (SELECT id FROM accounts)';
  db.prepare(`UPDATE diaries SET owner_id = NULL WHERE ${gone}`).run();
  db.prepare(`UPDATE images SET owner_id = NULL WHERE ${gone}`).run();
  db.prepare(`UPDATE lists SET owner_id = NULL WHERE ${gone}`).run();
  const noAccount = 'account_id NOT IN (SELECT id FROM accounts)';
  for (const t of ['diary_shares', 'list_shares', 'image_shares', 'album_shares'])
    db.prepare(`DELETE FROM ${t} WHERE ${noAccount}`).run();
  // An album can't be unclaimed (only a person's gallery holds albums), so one whose owner is gone is dropped; its photos stay.
  db.prepare('DELETE FROM albums WHERE owner_id NOT IN (SELECT id FROM accounts)').run();
}
