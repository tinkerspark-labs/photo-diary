import fs from 'node:fs';
import path from 'node:path';
import { LATEST_VERSION } from '../src/db/migrations.js';
import { makeDatabaseAtVersion } from '../src/dev/sampleDb.js';

/**
 * Freezes a sample database into test/fixtures/releases/<name>.db for the migration test (G-27).
 *   npm run db:fixture -- 0.2.0            (the current schema; run at release time)
 *   npm run db:fixture -- schema-1 --schema 1
 */
const name = process.argv[2];
if (!name) {
  console.error('Usage: npm run db:fixture -- <name> [--schema <n>]');
  process.exit(1);
}
const schemaIdx = process.argv.indexOf('--schema');
const schema = schemaIdx > 0 ? Number(process.argv[schemaIdx + 1]) : LATEST_VERSION;
const dir = path.resolve(import.meta.dirname, '../test/fixtures/releases');
const file = path.join(dir, `${name}.db`);
if (fs.existsSync(file)) {
  console.error(`${file} already exists. Released fixtures are never overwritten.`);
  process.exit(1);
}
const db = makeDatabaseAtVersion(file, schema);
db.pragma('wal_checkpoint(TRUNCATE)');
db.close();
fs.rmSync(`${file}-wal`, { force: true });
fs.rmSync(`${file}-shm`, { force: true });
console.log(`Wrote ${file} at schema ${schema}`);
