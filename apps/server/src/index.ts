import { mailerFromEnv } from './mail.js';
import { remoteFromEnv } from './remote.js';
import { buildApp } from './app.js';
import { DATA_DIR, PORT } from './config.js';
import { MigrationError, nightlySnapshot, openDatabase, scheduleNightly } from './db/open.js';
import { DbStore } from './db/store.js';
import { resetAdminPassword } from './db/accounts.js';
import { purgeBinnedDiaries } from './db/diaries.js';
import { purgeBinnedImages } from './db/images.js';
import { backfillImages } from './images/backfill.js';

const VERSION = process.env.APP_VERSION ?? 'dev';
const password = process.env.APP_PASSWORD;
const secret = process.env.SESSION_SECRET;
if (!password || !secret) {
  console.error(
    'Photo Diary needs APP_PASSWORD and SESSION_SECRET to be set (see the stack settings). It has not started.',
  );
  process.exit(1);
}

let store: DbStore;
try {
  store = new DbStore(() => openDatabase({ dataDir: DATA_DIR, appVersion: VERSION }));
} catch (e) {
  if (e instanceof MigrationError) {
    console.error(`\n${e.message}\n`);
    process.exit(1);
  }
  throw e;
}

const resetTo = process.env.RESET_ADMIN_PASSWORD;
if (resetTo) {
  const r = await resetAdminPassword(store.db, resetTo);
  console.log(
    r.ok
      ? `The password for "${r.name}" was reset from RESET_ADMIN_PASSWORD. Sign in with it, choose a new one, then remove the variable.`
      : `RESET_ADMIN_PASSWORD was not used: ${r.reason}.`,
  );
}

let remote: ReturnType<typeof remoteFromEnv>;
try {
  remote = remoteFromEnv();
} catch (e) {
  // The tunnel settings are about who may reach the app: a mistake stops it with a plain message, not a stack trace,
  // rather than carrying on with the tunnel treated like the home network.
  console.error(`\n${(e as Error).message}\n`);
  process.exit(1);
}
let mailer: ReturnType<typeof mailerFromEnv>;
try {
  mailer = mailerFromEnv();
} catch (e) {
  // Email is optional: a half-set mail account switches it off and says why, instead of taking the diary down.
  console.error(`\nEmail is off: ${(e as Error).message}\n`);
}
if (mailer)
  console.log('Email is on: codes and notices are sent through the mail account in SMTP_HOST.');
if (remote.trustFrom.length)
  console.log(
    `The tunnel is on: requests from ${remote.trustFrom.join(', ')} are treated as coming through Cloudflare${remote.access ? ' and must carry its Access token' : ''}.${remote.remoteAdmin ? ' The admin, backup and restore are open over the tunnel.' : ' The admin, backup and restore are for the home network only.'}`,
  );
const app = await buildApp({
  store,
  password,
  secret,
  dataDir: DATA_DIR,
  appVersion: VERSION,
  remote,
  mailer,
});
scheduleNightly(() => {
  try {
    nightlySnapshot(store.db, DATA_DIR);
    purgeBinnedDiaries(store.db);
    purgeBinnedImages(store.db, DATA_DIR);
  } catch (e) {
    app.log.error(e, 'nightly job failed');
  }
});
await app.listen({ port: PORT, host: '0.0.0.0' });
// Photos from before the gallery get their date taken and size in the background.
backfillImages(store.db, DATA_DIR)
  .then((n) => n && app.log.info(`Worked out the date taken and size of ${n} older photos.`))
  .catch((e) => app.log.error(e, 'photo backfill failed'));
