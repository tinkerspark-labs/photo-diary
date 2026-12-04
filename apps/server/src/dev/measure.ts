import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import sharp from 'sharp';
import { OFFICEWORKS_BOUND, buildDemoDoc, buildPages } from '@photo-diary/renderer';
import { ServerAssets } from '../export/pdf.js';
import { exportPdf } from '../export/pipeline.js';
import { loadPresetFonts } from '../fonts/library.js';
import { ingestImage } from '../images/ingest.js';

/**
 * Export time and memory for the full 2027 diary at 300 dpi, through the one-page-at-a-time
 * pipeline. Run inside the dev container so the 3 GB / 2 CPU limits apply:
 *   docker exec photo-diary-dev node apps/server/dist/dev/measure.js
 * Every photo page uses a noisy 12 MP Display P3 photo after ingest, a worst case for decode time
 * and file size (real photos compress better).
 */
const mb = (n: number) => +(n / 1024 / 1024).toFixed(1);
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

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pd-measure-'));
const raw = randomBytes(1024 * 768 * 3);
const small = await sharp(raw, { raw: { width: 1024, height: 768, channels: 3 } })
  .raw()
  .toBuffer();
const noise = await sharp(small, { raw: { width: 1024, height: 768, channels: 3 } })
  .resize(4032, 3024, { kernel: 'lanczos3' })
  .withIccProfile('p3')
  .jpeg({ quality: 92 })
  .toBuffer();
const t0 = performance.now();
await ingestImage(noise, path.join(tmp, 'photo'), 'jpg');
const ingestMs = performance.now() - t0;
const printJpg = await fs.readFile(path.join(tmp, 'photo', 'print.jpg'));

const doc = buildDemoDoc();
const refs = buildPages(doc).inside;
const photoPages = refs.filter((r) => r.page.kind === 'week-photo').length;
const assets = new ServerAssets(loadPresetFonts());
const start = performance.now();
const out = await exportPdf(doc, refs, OFFICEWORKS_BOUND, assets, async () => printJpg, 'measure');
const seconds = (performance.now() - start) / 1000;

const peak = await cgroupPeak();
console.log(
  JSON.stringify(
    {
      cpusShownByNode: os.cpus().length,
      note: 'the container is limited by compose (the laptop dev stack: 2 CPUs and 3 GB; the NAS: 3 GB, no CPU limit)',
      ingest12MP_ms: Math.round(ingestMs),
      pages: out.pages,
      photoPages,
      totalSeconds: +seconds.toFixed(1),
      secondsPerPage: +(seconds / out.pages).toFixed(2),
      pdfMB: mb(out.pdf.length),
      warnings: out.warnings.length,
      peakRssMB: mb(process.resourceUsage().maxRSS * 1024),
      cgroupPeakMB: peak === undefined ? 'n/a' : mb(peak),
    },
    null,
    2,
  ),
);
await fs.rm(tmp, { recursive: true, force: true });
