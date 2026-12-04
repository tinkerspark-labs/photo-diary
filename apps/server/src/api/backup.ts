import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import { BackupError, createBackupStream } from '../backup/zip.js';
import { hasUndo, restoreBackup, undoRestore } from '../backup/restore.js';
import type { DbStore } from '../db/store.js';
import { captureAccess, reapplyAccess } from '../db/accounts.js';
import { backfillImages } from '../images/backfill.js';
import { requireAdmin } from './accounts.js';

/** Backup and restore cover the whole household, so only the admin can use them (G-11). */
const admin = { preHandler: requireAdmin };

export const CONFIRM_WORD = 'I-understand';

export function registerBackupRoutes(
  app: FastifyInstance,
  store: DbStore,
  dataDir: string,
  appVersion: string,
) {
  app.get('/api/backup', admin, async (_req, reply) => {
    let stream;
    try {
      stream = createBackupStream(store.db, dataDir, appVersion);
    } catch (e) {
      if (e instanceof BackupError) return reply.code(507).send({ error: e.message });
      throw e;
    }
    const day = new Date().toISOString().slice(0, 10);
    return reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', `attachment; filename="Photo-Diary-Backup-${day}.zip"`)
      .send(stream);
  });

  /** Whole replace, never a merge. The file is streamed to disk, so a big backup doesn't sit in memory. */
  app.post('/api/restore', admin, async (req, reply) => {
    if (!req.isMultipart())
      return reply.code(400).send({ error: 'Choose a backup file to restore.' });
    const tmpDir = path.join(dataDir, 'tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    const file = path.join(tmpDir, `upload-${randomBytes(6).toString('hex')}.zip`);
    let confirm = '';
    let got = false;
    try {
      for await (const part of req.parts({ limits: { fileSize: 8 * 1024 ** 3, files: 1 } })) {
        if (part.type === 'field') {
          if (part.fieldname === 'confirm') confirm = String(part.value);
        } else {
          await pipeline(part.file, fs.createWriteStream(file));
          got = true;
        }
      }
      if (confirm !== CONFIRM_WORD)
        return reply
          .code(400)
          .send({ error: 'Please confirm that you want to replace everything with this backup.' });
      if (!got) return reply.code(400).send({ error: 'Choose a backup file to restore.' });
      // The accounts and devices that were running come across, so a restore can't reopen the first-run setup
      // or sign out the admin who did it.
      const access =
        req.account && req.device
          ? captureAccess(store.db, { accountId: req.account.id, deviceId: req.device.id })
          : undefined;
      const manifest = await restoreBackup({ zipFile: file, dataDir, store });
      if (access) reapplyAccess(store.db, access);
      // Photos from an older backup have no date taken or size yet.
      void backfillImages(store.db, dataDir).catch((e) =>
        req.log.error(e, 'photo backfill failed'),
      );
      return { ok: true, backupMadeAt: manifest.createdAt, counts: manifest.counts };
    } catch (e) {
      if (e instanceof BackupError) return reply.code(422).send({ error: e.message });
      throw e;
    } finally {
      fs.rmSync(file, { force: true });
    }
  });

  app.get('/api/restore/undo', admin, async () => ({ available: hasUndo(dataDir) }));
  app.post('/api/restore/undo', admin, async (_req, reply) => {
    try {
      undoRestore({ dataDir, store });
      return { ok: true };
    } catch (e) {
      if (e instanceof BackupError) return reply.code(404).send({ error: e.message });
      throw e;
    }
  });
}
