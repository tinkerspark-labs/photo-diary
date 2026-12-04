import path from 'node:path';
import fs from 'node:fs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  addToAlbum,
  binMany,
  canSeeAlbum,
  createAlbum,
  deleteAlbum,
  listAlbums,
  listGallery,
  listPhotoShares,
  ownedForDownload,
  ownsAlbum,
  removeFromAlbum,
  removePhotoShare,
  renameAlbum,
  setPhotoShare,
  storageUsed,
  whereUsed,
} from '../db/gallery.js';
import { canReadImage } from '../db/access.js';
import { getAccount } from '../db/accounts.js';
import { createFilesZip, MAX_DOWNLOAD_BYTES } from '../backup/zip.js';
import type { DbStore } from '../db/store.js';

const NO_PHOTO = { error: "That photo isn't there." };
const NO_ALBUM = { error: "That album isn't there." };
const MAX_IDS = 150;
const idList = (v: unknown): string[] =>
  Array.isArray(v)
    ? [
        ...new Set(
          v.filter((x): x is string => typeof x === 'string' && /^i_[a-f0-9]{20}$/.test(x)),
        ),
      ].slice(0, MAX_IDS)
    : [];

/** My gallery (accounts phase 3): the person's own photos, albums, sharing, and what they use. */
export function registerGalleryRoutes(app: FastifyInstance, store: DbStore, dataDir: string) {
  const db = store.db;
  const me = (req: FastifyRequest) => req.account!.id;

  app.get<{
    Querystring: {
      scope?: string;
      q?: string;
      sort?: string;
      unused?: string;
      album?: string;
      bin?: string;
      offset?: string;
      limit?: string;
    };
  }>('/api/gallery', async (req, reply) => {
    const qs = req.query;
    if (qs.album && !canSeeAlbum(db, me(req), qs.album)) return reply.code(404).send(NO_ALBUM);
    const own = qs.album ? ownsAlbum(db, me(req), qs.album) : true;
    // An album shared with me lists its photos, which are readable to me through the share.
    if (qs.album && !own) {
      const rows = listGallery(db, {
        accountId: me(req),
        scope: 'shared',
        albumId: qs.album,
        q: qs.q,
        sort: qs.sort === 'taken' ? 'taken' : 'uploaded',
        offset: Number(qs.offset) || 0,
        limit: Number(qs.limit) || undefined,
      });
      return rows;
    }
    return listGallery(db, {
      accountId: me(req),
      scope: qs.scope === 'shared' ? 'shared' : 'mine',
      q: qs.q,
      sort: qs.sort === 'taken' ? 'taken' : 'uploaded',
      unused: !!qs.unused,
      albumId: qs.album,
      binned: !!qs.bin,
      offset: Number(qs.offset) || 0,
      limit: Number(qs.limit) || undefined,
    });
  });

  /** What the person has used, and what they may use. */
  app.get('/api/gallery/storage', async (req) => ({
    usedBytes: storageUsed(db, me(req)),
    limitBytes: getAccount(db, me(req))?.storageLimitBytes ?? null,
  }));

  app.get<{ Params: { id: string } }>('/api/images/:id/where', async (req, reply) => {
    if (!canReadImage(db, me(req), req.params.id)) return reply.code(404).send(NO_PHOTO);
    return whereUsed(db, me(req), req.params.id);
  });

  app.post<{ Body: { ids?: unknown } }>('/api/gallery/bin', async (req, reply) => {
    const ids = idList(req.body?.ids);
    if (!ids.length) return reply.code(400).send({ error: 'Choose some photos first.' });
    return { results: binMany(db, me(req), ids) };
  });

  /** The original files, one zip. A photo that isn't the person's own is left out. */
  app.get<{ Querystring: { ids?: string } }>('/api/gallery/download', async (req, reply) => {
    const ids = idList((req.query.ids ?? '').split(','));
    const mine = ownedForDownload(db, me(req), ids);
    if (!mine.length) return reply.code(400).send({ error: 'Choose some photos first.' });
    if (mine.reduce((n, p) => n + p.bytes, 0) > MAX_DOWNLOAD_BYTES)
      return reply.code(507).send({
        error:
          'Those photos are too big for one download. Choose fewer and download them in two or more goes.',
      });
    const used = new Set<string>();
    const files: { name: string; file: string }[] = [];
    for (const p of mine) {
      const dir = path.join(dataDir, 'images', p.id);
      const original = fs.existsSync(dir)
        ? fs.readdirSync(dir).find((f) => f.startsWith('original.'))
        : undefined;
      if (!original) continue;
      // Same name twice (two IMG_0001.jpg) gets a number, so nothing overwrites anything.
      const base =
        [...p.originalName]
          .map((c) => (c.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(c) ? '_' : c))
          .join('') || 'photo';
      let name = base;
      for (let n = 2; used.has(name.toLowerCase()); n++) {
        const dot = base.lastIndexOf('.');
        name = dot > 0 ? `${base.slice(0, dot)} (${n})${base.slice(dot)}` : `${base} (${n})`;
      }
      used.add(name.toLowerCase());
      files.push({ name, file: path.join(dir, original) });
    }
    if (!files.length) return reply.code(404).send(NO_PHOTO);
    const day = new Date().toISOString().slice(0, 10);
    return reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', `attachment; filename="Photos-${day}.zip"`)
      .send(createFilesZip(files));
  });

  // ---- Albums ---------------------------------------------------------------------------------------------
  const albumName = (v: unknown): string | undefined => {
    const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
    return s && s.length <= 60 ? s : undefined;
  };
  const NAME_MSG = 'Give the album a name of up to 60 letters.';
  /** Only an album's owner changes it; anyone else is told it isn't there. */
  const ownerOfAlbum = (req: FastifyRequest, reply: FastifyReply, id: string): boolean => {
    if (ownsAlbum(db, me(req), id)) return true;
    void reply.code(404).send(NO_ALBUM);
    return false;
  };

  app.get('/api/albums', async (req) => ({ albums: listAlbums(db, me(req)) }));

  app.post<{ Body: { name?: unknown; ids?: unknown } }>('/api/albums', async (req, reply) => {
    const name = albumName(req.body?.name);
    if (!name) return reply.code(400).send({ error: NAME_MSG });
    const id = createAlbum(db, me(req), name);
    const added = addToAlbum(db, id, me(req), idList(req.body?.ids));
    return reply.code(201).send({ id, name, added });
  });

  app.patch<{ Params: { id: string }; Body: { name?: unknown } }>(
    '/api/albums/:id',
    async (req, reply) => {
      if (!ownerOfAlbum(req, reply, req.params.id)) return;
      const name = albumName(req.body?.name);
      if (!name) return reply.code(400).send({ error: NAME_MSG });
      renameAlbum(db, req.params.id, name);
      return { ok: true };
    },
  );

  app.delete<{ Params: { id: string } }>('/api/albums/:id', async (req, reply) => {
    if (!ownerOfAlbum(req, reply, req.params.id)) return;
    deleteAlbum(db, req.params.id);
    return { ok: true };
  });

  app.put<{ Params: { id: string }; Body: { ids?: unknown } }>(
    '/api/albums/:id/images',
    async (req, reply) => {
      if (!ownerOfAlbum(req, reply, req.params.id)) return;
      return { added: addToAlbum(db, req.params.id, me(req), idList(req.body?.ids)) };
    },
  );

  app.delete<{ Params: { id: string }; Body: { ids?: unknown } }>(
    '/api/albums/:id/images',
    async (req, reply) => {
      if (!ownerOfAlbum(req, reply, req.params.id)) return;
      return { removed: removeFromAlbum(db, req.params.id, idList(req.body?.ids)) };
    },
  );

  // ---- Sharing a photo or an album --------------------------------------------------------------------------
  const target = (
    req: FastifyRequest,
    reply: FastifyReply,
    kind: 'image' | 'album',
    id: string,
  ): boolean => {
    const yours =
      kind === 'album'
        ? ownsAlbum(db, me(req), id)
        : db.prepare('SELECT owner_id FROM images WHERE id = ?').pluck().get(id) === me(req);
    if (!yours) void reply.code(404).send(kind === 'album' ? NO_ALBUM : NO_PHOTO);
    return yours;
  };
  const person = (id: string) => {
    const a = getAccount(db, id);
    return a && !a.disabledAt && !a.isAdmin ? a : undefined;
  };

  for (const kind of ['image', 'album'] as const) {
    const base = kind === 'image' ? '/api/images/:id/shares' : '/api/albums/:id/shares';
    app.get<{ Params: { id: string } }>(base, async (req, reply) =>
      target(req, reply, kind, req.params.id)
        ? { shares: listPhotoShares(db, kind, req.params.id) }
        : undefined,
    );
    app.put<{ Params: { id: string; accountId: string } }>(
      `${base}/:accountId`,
      async (req, reply) => {
        if (!target(req, reply, kind, req.params.id)) return;
        if (req.params.accountId === me(req) || !person(req.params.accountId))
          return reply.code(400).send({ error: "You can't share with that person." });
        setPhotoShare(db, kind, req.params.id, req.params.accountId);
        return { ok: true };
      },
    );
    app.delete<{ Params: { id: string; accountId: string } }>(
      `${base}/:accountId`,
      async (req, reply) => {
        // The owner stops sharing, or the person it was shared with stops seeing it.
        const yours =
          kind === 'album'
            ? ownsAlbum(db, me(req), req.params.id)
            : db.prepare('SELECT owner_id FROM images WHERE id = ?').pluck().get(req.params.id) ===
              me(req);
        if (!yours && req.params.accountId !== me(req))
          return reply.code(404).send(kind === 'album' ? NO_ALBUM : NO_PHOTO);
        removePhotoShare(db, kind, req.params.id, req.params.accountId);
        return { ok: true };
      },
    );
  }
}
