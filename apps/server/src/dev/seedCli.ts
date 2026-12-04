import { DATA_DIR } from '../config.js';
import { openDatabase } from '../db/open.js';
import { seedDemoIfEmpty } from './seedDb.js';

/**
 * Puts the demo diaries (fake family, generated pictures) into the data folder, once, and leaves a folder that
 * already has diaries alone. Used by the NAS preview stack, which has its own folder and no real data.
 * Run inside the image: node apps/server/dist/dev/seedCli.js
 */
const db = openDatabase({ dataDir: DATA_DIR, appVersion: process.env.APP_VERSION ?? 'seed' });
const seeded = await seedDemoIfEmpty(db, DATA_DIR);
console.log(
  seeded
    ? `Demo diaries added (${seeded.diaryIds.length} diaries) in ${DATA_DIR}.`
    : `${DATA_DIR} already has diaries, so it was left alone.`,
);
db.close();
