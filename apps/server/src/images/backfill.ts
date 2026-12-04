import fs from 'node:fs';
import path from 'node:path';
import type { Database } from 'better-sqlite3';
import sharp from 'sharp';
import { readTakenAt } from './exif.js';
import { MAX_INPUT_PIXELS } from './ingest.js';

const dirSize = (dir: string): number => {
  try {
    return fs.readdirSync(dir).reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
  } catch {
    return 0;
  }
};

/**
 * Photos from before the gallery have no date taken and no disk size. This fills them in a few at a time, after
 * start-up, so the upgrade itself stays quick (accounts phase 3). A photo is done once `disk_bytes` is set (a photo
 * with no date taken stays without one), so running it again, or after a restart, only finishes what is left.
 * Returns how many photos it did.
 */
export async function backfillImages(
  db: Database,
  dataDir: string,
  opts: { batch?: number } = {},
): Promise<number> {
  const batch = opts.batch ?? 20;
  const pick = db.prepare(
    'SELECT id FROM images WHERE disk_bytes IS NULL ORDER BY created_at LIMIT ?',
  );
  const set = db.prepare(
    'UPDATE images SET taken_at = COALESCE(taken_at, ?), disk_bytes = ? WHERE id = ?',
  );
  let done = 0;
  for (;;) {
    const rows = pick.all(batch) as { id: string }[];
    if (!rows.length) return done;
    for (const { id } of rows) {
      const dir = path.join(dataDir, 'images', id);
      let takenAt: string | null = null;
      try {
        const original = fs.readdirSync(dir).find((f) => f.startsWith('original.'));
        if (original) {
          const meta = await sharp(path.join(dir, original), {
            limitInputPixels: MAX_INPUT_PIXELS,
          }).metadata();
          takenAt = readTakenAt(meta.exif);
        }
      } catch {
        // an unreadable or missing file just has no date taken
      }
      // Never zero: a photo with no files on disk still counts as done, so the job ends.
      set.run(takenAt, Math.max(dirSize(dir), 1), id);
      done++;
    }
    await new Promise((r) => setImmediate(r)); // let the server answer requests between batches
  }
}
