import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import sharp from 'sharp';
import { ingestQueued } from '../images/ingest.js';
import { ingestLimiter } from '../images/queue.js';

/**
 * Peak memory for ten 50 MP uploads arriving at once, through the queue (at most two at a time).
 * Run inside the dev container so the 3 GB / 2 CPU limits apply:
 *   docker exec photo-diary-dev node apps/server/dist/dev/measureIngest.js
 * The photo is a noisy 8192 × 6144 (50.3 MP) Display P3 JPEG tagged "rotate 90°", a heavy case.
 */
const COUNT = 10;
const mb = (n: number) => +(n / 1024 / 1024).toFixed(0);
const cgroupPeak = async (): Promise<number | undefined> => {
  for (const f of [
    '/sys/fs/cgroup/memory.peak',
    '/sys/fs/cgroup/memory/memory.max_usage_in_bytes',
  ]) {
    try {
      return Number((await fs.readFile(f, 'utf8')).trim());
    } catch {
      /* try the next cgroup layout */
    }
  }
};

// Shrink-and-enlarge the noise so it has photo-like detail (a single resize call would keep only the last).
const small = await sharp(randomBytes(2048 * 1536 * 3), {
  raw: { width: 2048, height: 1536, channels: 3 },
})
  .resize(1024, 768)
  .raw()
  .toBuffer();
const source = await sharp(small, { raw: { width: 1024, height: 768, channels: 3 } })
  .resize(8192, 6144, { kernel: 'lanczos3' })
  .withIccProfile('p3')
  .withMetadata({ orientation: 6 })
  .jpeg({ quality: 92 })
  .toBuffer();

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pd-ingest-'));
let peakRss = 0;
const sampler = setInterval(() => (peakRss = Math.max(peakRss, process.memoryUsage().rss)), 25);

const start = performance.now();
const results = await Promise.all(
  Array.from({ length: COUNT }, (_, i) =>
    ingestQueued(source, path.join(tmp, `photo-${i}`), 'jpg'),
  ),
);
const seconds = (performance.now() - start) / 1000;
clearInterval(sampler);

const peak = await cgroupPeak();
console.log(
  JSON.stringify(
    {
      uploads: COUNT,
      megapixelsEach: +((8192 * 6144) / 1e6).toFixed(1),
      sourceJpegMB: +(source.length / 1024 / 1024).toFixed(1),
      queueMax: ingestLimiter.max,
      mostRunningAtOnce: ingestLimiter.peakInFlight,
      outputSize: `${results[0]!.width}x${results[0]!.height}`,
      totalSeconds: +seconds.toFixed(1),
      secondsPerPhoto: +(seconds / COUNT).toFixed(2),
      peakRssMB: mb(Math.max(peakRss, process.resourceUsage().maxRSS * 1024)),
      cgroupPeakMB: peak === undefined ? 'n/a' : mb(peak),
    },
    null,
    2,
  ),
);
await fs.rm(tmp, { recursive: true, force: true });
