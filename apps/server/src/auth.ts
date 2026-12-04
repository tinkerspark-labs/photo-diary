import { createHash, timingSafeEqual } from 'node:crypto';

/** Compares in constant time, by hashing both sides first so the lengths match (DD-04). */
export function passwordMatches(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/** At most `max` tries per `windowMs` for each address. Small and in memory: one server, one household. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private readonly max = 5,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}
  /** True when the key is at its limit right now, without recording anything (so only failures need count). */
  isBlocked(key: string): boolean {
    const t = this.now();
    return (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs).length >= this.max;
  }
  /** Records one hit for the key. */
  record(key: string): void {
    const t = this.now();
    const recent = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs);
    recent.push(t);
    this.hits.set(key, recent);
    if (this.hits.size > 1000)
      for (const [k, v] of this.hits)
        if (v.every((x) => t - x >= this.windowMs)) this.hits.delete(k);
  }
  /** Records a try. Returns false when the address is over its limit. */
  allow(key: string): boolean {
    const t = this.now();
    const recent = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(t);
    this.hits.set(key, recent);
    if (this.hits.size > 1000)
      for (const [k, v] of this.hits)
        if (v.every((x) => t - x >= this.windowMs)) this.hits.delete(k);
    return true;
  }
}

export const SESSION_DAYS = 180;
/** A sign-in made through the Cloudflare tunnel lasts this long (R1), shorter than the home network's. */
export const SESSION_DAYS_REMOTE = 30;
export const COOKIE_NAME = 'pd_session';
