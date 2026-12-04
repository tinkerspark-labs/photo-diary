import path from 'node:path';

/** All state lives under one data folder so Hyper Backup can copy it (DD-03). */
export const DATA_DIR = path.resolve(process.env.DATA_DIR ?? '/data');
export const PORT = Number(process.env.PORT ?? 3000);
export const WEB_DIST = process.env.WEB_DIST ?? path.resolve(process.cwd(), 'apps/web/dist');

/** Dev scripts keep their output in <repo>/.devdata (git-ignored), wherever npm runs them from. */
export const DEV_DATA_DIR = path.resolve(
  process.env.DATA_DIR ?? path.join(process.env.INIT_CWD ?? process.cwd(), '.devdata'),
);
