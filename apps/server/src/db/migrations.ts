import { randomUUID } from 'node:crypto';
import type { Database } from 'better-sqlite3';
import { extractImageIds } from './imageRefs.js';

/**
 * Forward-only database migrations (DD-29). Each runs in its own transaction, in order, and the
 * version is SQLite's `user_version`. Never edit a migration that has been released: add a new one,
 * and add the released database to test/fixtures/releases so the migration test covers it (G-27).
 */
export interface Migration {
  version: number;
  name: string;
  up: (db: Database) => void;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'documents, revisions, diaries and the photo library',
    up: (db) =>
      db.exec(`
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE diaries (
          id TEXT PRIMARY KEY,
          year INTEGER NOT NULL,
          start_month INTEGER NOT NULL DEFAULT 1,
          orientation TEXT NOT NULL CHECK (orientation IN ('portrait', 'landscape')),
          title TEXT NOT NULL,
          theme_id TEXT NOT NULL,
          cover_mode TEXT NOT NULL DEFAULT 'combined' CHECK (cover_mode IN ('combined', 'separate')),
          notes_pages INTEGER NOT NULL DEFAULT 4,
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'deleted')),
          deleted_at TEXT,
          created_at TEXT NOT NULL
        );
        CREATE TABLE docs (
          key TEXT PRIMARY KEY,
          diary_id TEXT REFERENCES diaries(id),
          rev INTEGER NOT NULL,
          data TEXT NOT NULL,
          seq INTEGER NOT NULL UNIQUE,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX docs_diary ON docs (diary_id);
        CREATE TABLE revisions (
          doc_key TEXT NOT NULL,
          rev INTEGER NOT NULL,
          data TEXT NOT NULL,
          saved_at TEXT NOT NULL,
          device_label TEXT,
          PRIMARY KEY (doc_key, rev)
        );
        CREATE TABLE images (
          id TEXT PRIMARY KEY,
          original_name TEXT NOT NULL,
          width INTEGER NOT NULL,
          height INTEGER NOT NULL,
          megapixels REAL NOT NULL,
          bytes INTEGER NOT NULL,
          orientation_tag INTEGER,
          created_at TEXT NOT NULL,
          deleted_at TEXT
        );
      `),
  },
  {
    version: 2,
    name: 'which photos each document uses',
    up: (db) => {
      db.exec(`
        CREATE TABLE image_refs (
          image_id TEXT NOT NULL,
          doc_key TEXT NOT NULL,
          PRIMARY KEY (image_id, doc_key)
        );
        CREATE INDEX image_refs_doc ON image_refs (doc_key);
      `);
      // Databases made at version 1 may already hold documents that use photos.
      const insert = db.prepare(
        'INSERT OR IGNORE INTO image_refs (image_id, doc_key) VALUES (?, ?)',
      );
      for (const row of db.prepare('SELECT key, data FROM docs').all() as {
        key: string;
        data: string;
      }[]) {
        for (const id of extractImageIds(JSON.parse(row.data))) insert.run(id, row.key);
      }
    },
  },
  {
    version: 3,
    name: 'accounts, devices, sign-in log and password requests',
    up: (db) =>
      db.exec(`
        CREATE TABLE accounts (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL COLLATE NOCASE UNIQUE,
          password_hash TEXT NOT NULL,
          is_admin INTEGER NOT NULL DEFAULT 0,
          must_change_password INTEGER NOT NULL DEFAULT 0,
          storage_limit_bytes INTEGER,
          created_at TEXT NOT NULL,
          disabled_at TEXT
        );
        CREATE TABLE devices (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL REFERENCES accounts(id),
          name TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          signed_out_at TEXT
        );
        CREATE INDEX devices_account ON devices (account_id);
        CREATE TABLE signin_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          at TEXT NOT NULL,
          name_tried TEXT NOT NULL,
          device_id TEXT,
          result TEXT NOT NULL,
          ip TEXT
        );
        CREATE INDEX signin_log_at ON signin_log (at);
        CREATE TABLE password_requests (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          account_id TEXT NOT NULL REFERENCES accounts(id),
          requested_at TEXT NOT NULL,
          handled_at TEXT
        );
      `),
  },
  {
    version: 4,
    name: 'who owns each diary and photo, and diary sharing',
    // Everything that exists already is left unowned (owner_id NULL). Only the admin sees it, on the Unclaimed
    // screen, and hands it to someone.
    up: (db) =>
      db.exec(`
        ALTER TABLE diaries ADD COLUMN owner_id TEXT REFERENCES accounts(id);
        CREATE INDEX diaries_owner ON diaries (owner_id);
        ALTER TABLE images ADD COLUMN owner_id TEXT REFERENCES accounts(id);
        CREATE INDEX images_owner ON images (owner_id);
        CREATE TABLE diary_shares (
          diary_id TEXT NOT NULL REFERENCES diaries(id),
          account_id TEXT NOT NULL REFERENCES accounts(id),
          role TEXT NOT NULL CHECK (role IN ('view', 'edit')),
          created_at TEXT NOT NULL,
          PRIMARY KEY (diary_id, account_id)
        );
        CREATE INDEX diary_shares_account ON diary_shares (account_id);
      `),
  },
  {
    version: 5,
    name: 'My gallery: date taken, disk use, albums and photo sharing',
    // taken_at and disk_bytes stay empty for photos that exist already; a background job fills them in after
    // start-up, so the upgrade itself stays quick.
    up: (db) =>
      db.exec(`
        ALTER TABLE images ADD COLUMN taken_at TEXT;
        ALTER TABLE images ADD COLUMN disk_bytes INTEGER;
        CREATE TABLE albums (
          id TEXT PRIMARY KEY,
          owner_id TEXT NOT NULL REFERENCES accounts(id),
          name TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX albums_owner ON albums (owner_id);
        CREATE TABLE album_images (
          album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
          image_id TEXT NOT NULL REFERENCES images(id) ON DELETE CASCADE,
          added_at TEXT NOT NULL,
          PRIMARY KEY (album_id, image_id)
        );
        CREATE INDEX album_images_image ON album_images (image_id);
        CREATE TABLE image_shares (
          image_id TEXT NOT NULL REFERENCES images(id) ON DELETE CASCADE,
          account_id TEXT NOT NULL REFERENCES accounts(id),
          created_at TEXT NOT NULL,
          PRIMARY KEY (image_id, account_id)
        );
        CREATE INDEX image_shares_account ON image_shares (account_id);
        CREATE TABLE album_shares (
          album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
          account_id TEXT NOT NULL REFERENCES accounts(id),
          created_at TEXT NOT NULL,
          PRIMARY KEY (album_id, account_id)
        );
        CREATE INDEX album_shares_account ON album_shares (account_id);
      `),
  },
  {
    version: 6,
    name: 'named birthday and school-calendar lists, owned and shareable',
    // The shared birthdays and the per-year school calendars become one list each (no owner yet: the admin gives
    // them to someone with the diaries). Their documents are renamed, and the history and photo references follow.
    // The per-year school documents are merged into one, so their separate histories end here; the pre-upgrade
    // snapshot (DD-29) still has them.
    up: (db) => {
      db.exec(`
        CREATE TABLE lists (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL CHECK (kind IN ('birthdays', 'schools')),
          name TEXT NOT NULL,
          owner_id TEXT REFERENCES accounts(id),
          created_at TEXT NOT NULL
        );
        CREATE INDEX lists_owner ON lists (owner_id);
        CREATE TABLE list_shares (
          list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
          account_id TEXT NOT NULL REFERENCES accounts(id),
          role TEXT NOT NULL CHECK (role IN ('view', 'edit')),
          created_at TEXT NOT NULL,
          PRIMARY KEY (list_id, account_id)
        );
        CREATE INDEX list_shares_account ON list_shares (account_id);
      `);
      const now = new Date().toISOString();
      const newId = () => `l_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
      // When every diary that has an owner has the same one (a database that was already handed over), the lists
      // go to them, so their diaries keep showing the birthdays and terms; otherwise the admin hands them over.
      const owners = db
        .prepare('SELECT DISTINCT owner_id FROM diaries WHERE owner_id IS NOT NULL')
        .all() as { owner_id: string }[];
      const unowned = db.prepare('SELECT 1 FROM diaries WHERE owner_id IS NULL').get();
      const sole = owners.length === 1 && !unowned ? owners[0]!.owner_id : null;
      const addList = db.prepare(
        'INSERT INTO lists (id, kind, name, owner_id, created_at) VALUES (?, ?, ?, ?, ?)',
      );
      const seq = () => {
        db.prepare(
          "INSERT INTO meta (key, value) VALUES ('seq', '1') ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1",
        ).run();
        return Number(db.prepare("SELECT value FROM meta WHERE key = 'seq'").pluck().get());
      };

      if (db.prepare("SELECT 1 FROM docs WHERE key = 'birthdays'").get()) {
        const id = newId();
        addList.run(id, 'birthdays', 'Birthdays', sole, now);
        const key = `list:${id}`;
        db.prepare('UPDATE docs SET key = ?, seq = ? WHERE key = ?').run(key, seq(), 'birthdays');
        db.prepare('UPDATE revisions SET doc_key = ? WHERE doc_key = ?').run(key, 'birthdays');
        db.prepare('UPDATE image_refs SET doc_key = ? WHERE doc_key = ?').run(key, 'birthdays');
      }

      const years = db
        .prepare("SELECT key, data FROM docs WHERE key LIKE 'schoolCalendars:%' ORDER BY key")
        .all() as { key: string; data: string }[];
      if (years.length) {
        const calendars = years.flatMap(
          (r) => (JSON.parse(r.data) as { calendars?: unknown[] }).calendars ?? [],
        );
        const id = newId();
        addList.run(id, 'schools', 'School calendars', sole, now);
        const key = `list:${id}`;
        const json = JSON.stringify({ calendars });
        db.prepare(
          'INSERT INTO docs (key, diary_id, rev, data, seq, updated_at) VALUES (?, NULL, 1, ?, ?, ?)',
        ).run(key, json, seq(), now);
        db.prepare(
          "INSERT INTO revisions (doc_key, rev, data, saved_at, device_label) VALUES (?, 1, ?, ?, 'Upgrade')",
        ).run(key, json, now);
        for (const r of years) {
          db.prepare('DELETE FROM docs WHERE key = ?').run(r.key);
          db.prepare('DELETE FROM revisions WHERE doc_key = ?').run(r.key);
        }
      }
    },
  },
  {
    version: 7,
    name: 'wall calendars: what a diary is and its page size',
    // Everything from before stays a diary (kind 'diary'), on A5 pages. A wall calendar is a 'calendar' on A5 or A4
    // landscape pages (DD-33). Nothing is rewritten, so the upgrade is instant and the snapshot is the only safety net needed.
    up: (db) =>
      db.exec(`
        ALTER TABLE diaries ADD COLUMN kind TEXT NOT NULL DEFAULT 'diary' CHECK (kind IN ('diary', 'calendar'));
        ALTER TABLE diaries ADD COLUMN paper TEXT NOT NULL DEFAULT 'A5' CHECK (paper IN ('A5', 'A4'));
      `),
  },
  {
    version: 8,
    name: 'email addresses for accounts, and the codes sent to them',
    // Nothing is rewritten: an account has no email until its person adds one and confirms it with a code.
    up: (db) =>
      db.exec(`
        CREATE TABLE account_emails (
          account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
          email TEXT NOT NULL,
          verified_at TEXT,
          -- A new address waiting to be confirmed; the confirmed one stays in use until then.
          pending_email TEXT,
          created_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX account_emails_verified ON account_emails (lower(email)) WHERE verified_at IS NOT NULL;
        CREATE TABLE email_codes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          purpose TEXT NOT NULL CHECK (purpose IN ('verify', 'recover')),
          email TEXT NOT NULL,
          code_hash TEXT NOT NULL,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          tries INTEGER NOT NULL DEFAULT 0,
          used_at TEXT
        );
        CREATE INDEX email_codes_account ON email_codes (account_id, purpose);
      `),
  },
  {
    version: 9,
    name: 'authenticator-app codes (multi-factor) and recovery codes',
    // Nothing is rewritten: an account has no second step until its person sets one up.
    up: (db) =>
      db.exec(`
        CREATE TABLE account_mfa (
          account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
          -- Encrypted with a key made from SESSION_SECRET, so a stolen backup alone holds no usable secret.
          secret_enc TEXT NOT NULL,
          -- Null while the secret is waiting for the first code to prove it works.
          enabled_at TEXT,
          -- The last 30-second step used, so a code can never be used twice.
          last_step INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE TABLE mfa_recovery_codes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          code_hash TEXT NOT NULL,
          used_at TEXT
        );
        CREATE INDEX mfa_recovery_account ON mfa_recovery_codes (account_id);
      `),
  },
];

export const LATEST_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;
