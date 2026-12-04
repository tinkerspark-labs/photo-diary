import fs from 'node:fs/promises';
import path from 'node:path';
import { DEMO_PHOTO_IDS, DEMO_STICKER_ID } from '@photo-diary/renderer';
import { DEV_DATA_DIR } from '../src/config.js';
import { demoImageBytes } from '../src/dev/demoImages.js';
import { openDatabase } from '../src/db/open.js';
import { seedDemoIfEmpty } from '../src/dev/seedDb.js';
import { makeOrientation6Jpeg, makeP3Jpeg } from '../src/images/fixtures.js';

/**
 * Seed: creates the dev data folder with the generated demo pictures (and the P3 and rotated test
 * photos), then puts the demo 2027 diary into the dev database, once as portrait and once as landscape,
 * with its pictures going through the real ingest. It only ever writes to ./.devdata (G-24) and leaves a
 * database that already has diaries alone.
 */
const out = path.join(DEV_DATA_DIR, 'seed', 'photos');
await fs.mkdir(out, { recursive: true });
for (const id of [...DEMO_PHOTO_IDS, DEMO_STICKER_ID]) {
  await fs.writeFile(
    path.join(out, `${id}.${id === DEMO_STICKER_ID ? 'png' : 'jpg'}`),
    await demoImageBytes(id),
  );
}
await fs.writeFile(path.join(out, 'sample-p3.jpg'), await makeP3Jpeg());
await fs.writeFile(path.join(out, 'sample-rotated.jpg'), await makeOrientation6Jpeg());
console.log(`Seed photos written to ${out}`);

const db = openDatabase({ dataDir: DEV_DATA_DIR, appVersion: 'seed' });
const seeded = await seedDemoIfEmpty(db, DEV_DATA_DIR);
console.log(
  seeded
    ? `Demo diaries added to ${path.join(DEV_DATA_DIR, 'diary.db')} (${seeded.diaryIds.length} diaries).`
    : 'The dev database already has diaries, so it was left alone.',
);
db.close();
