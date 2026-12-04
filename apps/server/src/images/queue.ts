/**
 * A tiny first-in, first-out limiter. A 50 MP photo needs a lot of memory to decode, so at most
 * `max` photos are processed at once and the rest wait their turn. A failed job frees its slot.
 */
export class Limiter {
  private running = 0;
  private peak = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(readonly max: number) {
    if (!Number.isInteger(max) || max < 1)
      throw new Error('The limit must be a whole number, 1 or more.');
  }

  get inFlight(): number {
    return this.running;
  }

  /** The most jobs that ever ran together, for tests and the memory report. */
  get peakInFlight(): number {
    return this.peak;
  }

  get queued(): number {
    return this.waiting.length;
  }

  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.running < this.max) {
      this.running++;
    } else {
      // The slot is counted as taken by whoever finishes and hands it over (see `finally`), so a
      // new caller can't slip in between a slot being freed and its waiter waking up.
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    this.peak = Math.max(this.peak, this.running);
    try {
      return await job();
    } finally {
      const next = this.waiting.shift();
      if (next)
        next(); // pass the slot on without ever dropping below max
      else this.running--;
    }
  }
}

/** Photo uploads are processed two at a time (Phase 1 plan). */
export const INGEST_CONCURRENCY = 2;
export const ingestLimiter = new Limiter(INGEST_CONCURRENCY);
