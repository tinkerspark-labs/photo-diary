import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import { OFFICEWORKS_BOUND, DEMO_PHOTO_IDS, buildPages } from '@photo-diary/renderer';
import { buildDiaryFromFolder } from '../cli/buildDiary.js';
import { restoreBackup } from '../backup/restore.js';
import { createBackupStream } from '../backup/zip.js';
import { loadDiaryDoc } from '../db/loadDoc.js';
import { openDatabase } from '../db/open.js';
import { DbStore } from '../db/store.js';
import { ServerAssets } from '../export/pdf.js';
import { exportPdf } from '../export/pipeline.js';
import { loadPresetFonts } from '../fonts/library.js';
import { demoImageBytes } from './demoImages.js';
import { seedDemo } from './seedDb.js';

/**
 * The Phase 2 trial for the NAS (G-28): everything the server does with the database, in one run, inside the
 * container, using its own folder under DATA_DIR (never real diary data). Prints a block of numbers.
 *   docker run --rm -v <trial folder>:/data ghcr.io/tinkerspark-labs/photo-diary:<version> node apps/server/dist/dev/trial.js
 */
const root = path.resolve(process.env.DATA_DIR ?? '/data', 'phase2-trial');
await fs.rm(root, { recursive: true, force: true });
const main = path.join(root, 'main');
const mb = (n: number) => +(n / 1024 / 1024).toFixed(1);
const secs = (t0: number) => +((performance.now() - t0) / 1000).toFixed(1);
const out: Record<string, unknown> = { node: process.version, kernel: os.release() };

// 1. The database on this volume: WAL mode, and a burst of writes that must all read back.
const store = new DbStore(() => openDatabase({ dataDir: main, appVersion: 'trial' }));
out.journalMode = store.db.pragma('journal_mode', { simple: true });
store.db.exec('CREATE TABLE trial_rows (n INTEGER)');
const ins = store.db.prepare('INSERT INTO trial_rows VALUES (?)');
store.db.transaction(() => {
  for (let i = 0; i < 20000; i++) ins.run(i);
})();
out.writesReadBack = store.db.prepare('SELECT COUNT(*) FROM trial_rows').pluck().get() === 20000;
store.db.exec('DROP TABLE trial_rows');

// 2. Seed the demo diary through the real ingest.
let t = performance.now();
const { diaryIds } = await seedDemo(store.db, main, ['portrait']);
out.seedSeconds = secs(t);

// 3. The 116-page export from the database, at 300 dpi.
const doc = loadDiaryDoc(store.db, diaryIds[0]!)!;
const refs = buildPages({
  year: doc.year,
  startMonth: doc.startMonth,
  coverMode: doc.coverMode,
  notesPages: doc.notesPages,
}).inside;
t = performance.now();
const pdf = await exportPdf(
  doc,
  refs,
  OFFICEWORKS_BOUND,
  new ServerAssets(loadPresetFonts()),
  async (id) => fs.readFile(path.join(main, 'images', id, 'print.jpg')),
  'trial',
);
out.exportFromDatabase = { pages: pdf.pages, seconds: secs(t), pdfMB: mb(pdf.pdf.length) };

// 4. Backup, then restore into a second, empty data folder, and compare.
const zip = path.join(root, 'backup.zip');
t = performance.now();
await pipeline(createBackupStream(store.db, main, 'trial'), createWriteStream(zip));
const backupSeconds = secs(t);
const second = path.join(root, 'second');
const store2 = new DbStore(() => openDatabase({ dataDir: second, appVersion: 'trial' }));
t = performance.now();
const manifest = await restoreBackup({ zipFile: zip, dataDir: second, store: store2 });
const count = (s: DbStore, table: string) =>
  s.db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get();
out.backupRestore = {
  backupMB: mb((await fs.stat(zip)).size),
  backupSeconds,
  restoreSeconds: secs(t),
  identical: ['diaries', 'docs', 'revisions', 'images', 'image_refs'].every(
    (tb) => count(store, tb) === count(store2, tb),
  ),
  counts: manifest.counts,
};
store2.close();
store.close();

// 5. Plan B from a folder of 53 generated photos, at 300 dpi.
const photos = path.join(root, 'photos');
await fs.mkdir(photos, { recursive: true });
for (let w = 1; w <= 53; w++)
  await fs.writeFile(
    path.join(photos, `week-${String(w).padStart(2, '0')}.jpg`),
    await demoImageBytes(DEMO_PHOTO_IDS[w % DEMO_PHOTO_IDS.length]!),
  );
t = performance.now();
const planB = await buildDiaryFromFolder({
  photosDir: photos,
  year: 2027,
  out: path.join(root, 'planb', 'diary.pdf'),
});
out.planB = {
  pages: planB.files[0]!.pages,
  seconds: secs(t),
  pdfMB: mb(planB.files[0]!.bytes),
  weeksWithPhoto: planB.weeksWithPhoto,
};

out.peakRssMB = mb(process.resourceUsage().maxRSS * 1024);
console.log(JSON.stringify(out, null, 2));
await fs.rm(root, { recursive: true, force: true });
