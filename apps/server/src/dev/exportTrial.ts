import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { loadDiaryDoc } from '../db/loadDoc.js';
import { openDatabase } from '../db/open.js';
import { DbStore } from '../db/store.js';
import type { ExportRequest } from '../export/job.js';
import { ExportJobs } from '../export/jobs.js';
import { workerRunner } from '../export/runners.js';
import { seedDemo } from './seedDb.js';

/**
 * The Phase 4 trial for the NAS (G-28): the app's own export path, as the server runs it, in one go. It seeds the
 * demo diary into its own folder under DATA_DIR (never real data), then makes an 8-page proof and the full diary
 * through the job manager and the worker thread, and prints seconds, pages and sizes.
 *   docker run --rm -v <trial folder>:/data ghcr.io/tinkerspark-labs/photo-diary:<version> node apps/server/dist/dev/exportTrial.js
 */
const root = path.resolve(process.env.DATA_DIR ?? '/data', 'phase4-trial');
await fs.rm(root, { recursive: true, force: true });
const mb = (n: number) => +(n / 1024 / 1024).toFixed(1);
const out: Record<string, unknown> = { node: process.version, kernel: os.release() };

const store = new DbStore(() => openDatabase({ dataDir: root, appVersion: 'export-trial' }));
const { diaryIds } = await seedDemo(store.db, root, ['portrait']);
const doc = loadDiaryDoc(store.db, diaryIds[0]!)!;
const jobs = new ExportJobs(root, workerRunner(root));
const profile = (await import('@photo-diary/renderer')).OFFICEWORKS_BOUND;

const steps: [string, ExportRequest][] = [
  ['proof8', { kind: 'proof', proofPages: 8, proofWeeks: [1, 7, 20] }],
  ['full', { kind: 'full' }],
];
for (const [name, request] of steps) {
  const t = performance.now();
  const job = jobs.start(diaryIds[0]!, doc, request, profile);
  await jobs.whenIdle();
  out[name] = {
    status: job.status,
    pages: job.total,
    seconds: +((performance.now() - t) / 1000).toFixed(1),
    pdfMB: mb(job.bytes),
    error: job.error,
  };
}
out.peakRssMB = mb(process.resourceUsage().maxRSS * 1024);
console.log(JSON.stringify(out, null, 2));
store.close();
await fs.rm(root, { recursive: true, force: true });
