import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { binImage, getImageRow, insertImage, listImages, restoreImage } from '../db/images.js';
import { canReadImage } from '../db/access.js';
import { getAccount } from '../db/accounts.js';
import { storageUsed } from '../db/gallery.js';
import type { DbStore } from '../db/store.js';
import { HeicNotSupportedError, ingestQueued, UnreadableImageError } from '../images/ingest.js';

/** The print, preview and thumb files that come with an upload (the original is counted exactly). */
const DERIVED_SIZES_ESTIMATE = 3 * 1024 * 1024;
export const MAX_PHOTO_BYTES = 64 * 1024 * 1024;
export const MAX_PHOTOS_PER_REQUEST = 50;
export const TOO_BIG = 'That photo is too big (the limit is 64 MB).';

const SIZES = { thumb: 'thumb.webp', preview: 'preview.webp', print: 'print.jpg' } as const;
const TYPES = { thumb: 'image/webp', preview: 'image/webp', print: 'image/jpeg' } as const;
/** Printed width in mm for the low-resolution warning: the largest a photo is ever printed (A5 portrait edge photo, long side). */
const LOW_RES_LONG_EDGE_PX = 1654; // 210 mm at 200 dpi

export type UploadResult =
  | { name: string; id: string; width: number; height: number; lowRes: boolean }
  | { name: string; error: string };

export function registerImageRoutes(app: FastifyInstance, store: DbStore, dataDir: string) {
  /** Several photos in one request; each gets its own result and one failure never stops the others. */
  app.post('/api/images', async (req, reply) => {
    if (!req.isMultipart())
      return reply.code(400).send({ error: 'Choose one or more photos to add.' });
    const results: UploadResult[] = [];
    const parts = req.files({
      throwFileSizeLimit: false,
      limits: { fileSize: MAX_PHOTO_BYTES, files: MAX_PHOTOS_PER_REQUEST },
    });
    for await (const part of parts) {
      const name = part.filename || 'photo';
      let buf: Buffer;
      try {
        buf = await part.toBuffer(); // throws once it passes the limit
      } catch {
        results.push({ name, error: TOO_BIG });
        continue;
      }
      if (part.file.truncated) {
        results.push({ name, error: TOO_BIG });
        continue;
      }
      const limit = getAccount(store.db, req.account!.id)?.storageLimitBytes;
      if (
        limit != null &&
        storageUsed(store.db, req.account!.id) + buf.length + DERIVED_SIZES_ESTIMATE > limit
      ) {
        results.push({
          name,
          error:
            'Your photo space is full. Photos you delete still count for 30 days. Ask the person who looks after the diary for more space.',
        });
        continue;
      }
      const id = `i_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
      const dir = path.join(dataDir, 'images', id);
      try {
        const ext = path.extname(name).slice(1).toLowerCase();
        const r = await ingestQueued(buf, dir, ext);
        insertImage(store.db, {
          id,
          originalName: name.slice(0, 200),
          width: r.width,
          height: r.height,
          bytes: buf.length,
          orientationTag: r.input.orientation ?? null,
          ownerId: req.account!.id,
          takenAt: r.takenAt,
          diskBytes: r.diskBytes,
        });
        results.push({
          name,
          id,
          width: r.width,
          height: r.height,
          lowRes: Math.max(r.width, r.height) < LOW_RES_LONG_EDGE_PX,
        });
      } catch (e) {
        fs.rmSync(dir, { recursive: true, force: true });
        if (e instanceof UnreadableImageError || e instanceof HeicNotSupportedError)
          results.push({ name, error: e.message });
        else {
          req.log.error(e);
          results.push({ name, error: "The diary couldn't save this photo. Please try again." });
        }
      }
    }
    if (results.length === 0)
      return reply.code(400).send({ error: 'Choose one or more photos to add.' });
    return reply.code(201).send({ results });
  });

  app.get<{ Querystring: { cursor?: string; limit?: string; bin?: string } }>(
    '/api/images',
    async (req) =>
      listImages(store.db, {
        accountId: req.account!.id,
        cursor: req.query.cursor,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
        binned: !!req.query.bin,
      }),
  );

  app.get<{ Params: { id: string; size: string } }>('/api/images/:id/:size', async (req, reply) => {
    const size = req.params.size as keyof typeof SIZES;
    if (!(size in SIZES) || !/^i_[a-f0-9]{20}$/.test(req.params.id))
      return reply.code(404).send({ error: "That photo isn't there." });
    const file = path.join(dataDir, 'images', req.params.id, SIZES[size]);
    if (
      !fs.existsSync(file) ||
      !getImageRow(store.db, req.params.id) ||
      !canReadImage(store.db, req.account!.id, req.params.id)
    )
      return reply.code(404).send({ error: "That photo isn't there." });
    // The files never change once stored, so the browser can keep them.
    return reply
      .header('Cache-Control', 'private, max-age=31536000, immutable')
      .header('ETag', `"${req.params.id}-${size}"`)
      .type(TYPES[size])
      .send(fs.createReadStream(file));
  });

  /** Only the person who owns a photo can bin or bring back it; anyone else is told it isn't there. */
  const mine = (req: FastifyRequest, id: string) =>
    getImageRow(store.db, id)?.ownerId === req.account!.id;

  app.delete<{ Params: { id: string } }>('/api/images/:id', async (req, reply) => {
    if (!mine(req, req.params.id))
      return reply.code(404).send({ error: "That photo isn't there." });
    const r = binImage(store.db, req.params.id);
    if (r.ok) return { ok: true };
    if (r.reason === 'in-use')
      return reply.code(409).send({
        error: r.onlyInBin
          ? 'This photo is only used by a diary in Recently deleted. Bring that diary back and take the photo off it, or it can go once the diary is removed for good.'
          : `This photo is used on ${r.usedBy} ${r.usedBy === 1 ? 'page' : 'pages'}. Take it off first.`,
        usedBy: r.usedBy,
      });
    return reply.code(404).send({ error: "That photo isn't there." });
  });
  app.post<{ Params: { id: string } }>('/api/images/:id/restore', async (req, reply) =>
    mine(req, req.params.id) && restoreImage(store.db, req.params.id)
      ? { ok: true }
      : reply.code(404).send({ error: "That photo isn't in the bin." }),
  );
}
