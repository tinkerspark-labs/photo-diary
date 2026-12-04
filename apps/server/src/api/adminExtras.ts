import type { FastifyInstance } from 'fastify';
import { getAccount, listAccounts, otherActiveAdmins } from '../db/accounts.js';
import { storageUsed } from '../db/gallery.js';
import { removeAccount, whatTheyOwn } from '../db/removal.js';
import type { DbStore } from '../db/store.js';
import { requireAdmin } from './accounts.js';

/** The most a storage limit can be: 10 TB, far beyond any disk here; it only stops a typo. */
const MAX_LIMIT = 10 * 1024 ** 4;

/** The admin's extras (accounts phase 5): what each account uses, their storage limit, and removing an account. */
export function registerAdminExtras(app: FastifyInstance, store: DbStore) {
  const db = store.db;
  const admin = { preHandler: requireAdmin };

  /** One row per account: what it owns and uses, and when it was last used. */
  app.get('/api/admin/usage', admin, async () => {
    const count = (sql: string, id: string) => Number(db.prepare(sql).pluck().get(id));
    const last = new Map(
      (
        db
          .prepare('SELECT account_id, MAX(last_seen_at) AS t FROM devices GROUP BY account_id')
          .all() as { account_id: string; t: string }[]
      ).map((r) => [r.account_id, r.t]),
    );
    return {
      accounts: listAccounts(db).map((a) => ({
        id: a.id,
        name: a.name,
        isAdmin: a.isAdmin,
        disabled: !!a.disabledAt,
        diaries: count(
          "SELECT COUNT(*) FROM diaries WHERE owner_id = ? AND status != 'deleted'",
          a.id,
        ),
        photos: count(
          'SELECT COUNT(*) FROM images WHERE owner_id = ? AND deleted_at IS NULL',
          a.id,
        ),
        usedBytes: storageUsed(db, a.id),
        limitBytes: a.storageLimitBytes,
        lastSeenAt: last.get(a.id) ?? null,
      })),
    };
  });

  /** Sets (a number of bytes) or clears (null or 0) an account's photo storage limit. */
  app.put<{ Params: { id: string }; Body: { limitBytes?: unknown } }>(
    '/api/admin/accounts/:id/storage-limit',
    admin,
    async (req, reply) => {
      if (!getAccount(db, req.params.id))
        return reply.code(404).send({ error: "That account isn't there." });
      const v = req.body?.limitBytes;
      if (v !== null && (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > MAX_LIMIT))
        return reply.code(400).send({ error: 'Give the limit as a whole number of gigabytes.' });
      db.prepare('UPDATE accounts SET storage_limit_bytes = ? WHERE id = ?').run(
        v === null || v === 0 ? null : v,
        req.params.id,
      );
      return { ok: true, limitBytes: v === null || v === 0 ? null : v };
    },
  );

  /** What would need a home if this account were removed. */
  app.get<{ Params: { id: string } }>(
    '/api/admin/accounts/:id/removal',
    admin,
    async (req, reply) =>
      getAccount(db, req.params.id)
        ? whatTheyOwn(db, req.params.id)
        : reply.code(404).send({ error: "That account isn't there." }),
  );

  app.post<{
    Params: { id: string };
    Body: { diaries?: Record<string, unknown>; listsTo?: unknown };
  }>('/api/admin/accounts/:id/remove', admin, async (req, reply) => {
    const target = getAccount(db, req.params.id);
    if (!target) return reply.code(404).send({ error: "That account isn't there." });
    if (target.id === req.account!.id)
      return reply
        .code(409)
        .send({ error: "You can't remove the account you are signed in with." });
    if (target.isAdmin && !target.disabledAt && otherActiveAdmins(db, target.id) === 0)
      return reply.code(409).send({ error: 'There must be at least one admin who can sign in.' });
    const diaries: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.body?.diaries ?? {}))
      if (typeof v === 'string') diaries[k] = v;
    const listsTo = typeof req.body?.listsTo === 'string' ? req.body.listsTo : null;
    const r = removeAccount(db, target.id, { diaries, listsTo }, req.account!.id);
    if (!r.ok) return reply.code(400).send({ error: r.message });
    return { ok: true, diaries: r.diaries, binned: r.binned };
  });
}
