import crypto from 'node:crypto';

/**
 * Authenticator-app codes (TOTP, RFC 6238) with nothing but `node:crypto` (remote access R3). A code is six digits that
 * change every 30 seconds, from any authenticator app. Everything here is pure: the database side is `db/mfa.ts`.
 */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const STEP_MS = 30_000;

export function base32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function fromBase32(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const c of text.replace(/[\s=-]/g, '').toUpperCase()) {
    const i = B32.indexOf(c);
    if (i < 0) throw new Error('That is not a valid key.');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const newSecret = (): Buffer => crypto.randomBytes(20);

/** The 6-digit code for one 30-second step (RFC 4226 on HMAC-SHA1, dynamic truncation). */
export function codeFor(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', secret).update(counter).digest();
  const o = h[h.length - 1]! & 0x0f;
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 1_000_000).padStart(6, '0');
}

export const stepAt = (nowMs: number) => Math.floor(nowMs / STEP_MS);

/**
 * The step a typed code belongs to, or undefined. One step either side is allowed for clocks that differ a little, and
 * a step at or before `lastStep` is refused, so a code works once.
 */
export function matchStep(
  secret: Buffer,
  typed: string,
  nowMs: number,
  lastStep: number,
): number | undefined {
  const code = typed.replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) return undefined;
  const now = stepAt(nowMs);
  for (const step of [now, now - 1, now + 1]) {
    if (step <= lastStep) continue;
    const want = Buffer.from(codeFor(secret, step));
    if (crypto.timingSafeEqual(want, Buffer.from(code))) return step;
  }
  return undefined;
}

export function otpauthUrl(name: string, secret: Buffer): string {
  const issuer = 'Photo Diary';
  return (
    `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(name)}` +
    `?secret=${base32(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`
  );
}

// ---- the secret at rest: AES-256-GCM, with a key made from SESSION_SECRET

const keyFrom = (sessionSecret: string) =>
  crypto.createHash('sha256').update(`photo-diary-mfa-v1:${sessionSecret}`).digest();

export function encryptSecret(sessionSecret: string, secret: Buffer): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keyFrom(sessionSecret), iv);
  const enc = Buffer.concat([c.update(secret), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}

/** The secret, or undefined when it can't be read (the key changed): then only a recovery code works. */
export function decryptSecret(sessionSecret: string, stored: string): Buffer | undefined {
  try {
    const raw = Buffer.from(stored, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', keyFrom(sessionSecret), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]);
  } catch {
    return undefined;
  }
}

// ---- recovery codes: eight one-time codes, kept only as hashes

const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
export const RECOVERY_CODES = 8;

export function newRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODES }, () => {
    const b = crypto.randomBytes(10);
    let s = '';
    for (let i = 0; i < 10; i++) s += LETTERS[b[i]! % LETTERS.length];
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}

export const normaliseRecovery = (code: string) => code.toLowerCase().replace(/[\s-]/g, '');
export const hashRecovery = (code: string) =>
  crypto
    .createHash('sha256')
    .update(`pd-recovery:${normaliseRecovery(code)}`)
    .digest('hex');
