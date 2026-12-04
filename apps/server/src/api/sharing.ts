import type { FastifyInstance } from 'fastify';
import { handOver, listShares, removeShare, setShare, unclaimed } from '../db/access.js';
import { getAccount, listAccounts } from '../db/accounts.js';
import type { DbStore } from '../db/store.js';
import { requireAdmin } from './accounts.js';
import { guardDiary } from './guard.js';

export function registerSharingRoutes(app: FastifyInstance, store: DbStore) {
  /** Who a diary can be shared with: everyone who can sign in, by name only. */
  app.get('/api/people', async (req) => ({
    people: listAccounts(store.db)
      .filter((a) => !a.disabledAt && !a.isAdmin && a.id !== req.account!.id)
      .map((a) => ({ id: a.id, name: a.name })),
  }));

  // The people a diary is shared with. Seeing the list and changing it is the owner's.
  app.get<{ Params: { id: string } }>('/api/diaries/:id/shares', async (req, reply) => {
    if (!guardDiary(store, req, reply, req.params.id, 'owner')) return;
    return { shares: listShares(store.db, req.params.id) };
  });

  app.put<{ Params: { id: string; accountId: string } }>(
    '/api/diaries/:id/shares/:accountId',
    async (req, reply) => {
      const diary = guardDiary(store, req, reply, req.params.id, 'owner');
      if (!diary) return;
      const role = (req.body as { role?: unknown } | undefined)?.role;
      if (role !== 'view' && role !== 'edit')
        return reply.code(400).send({ error: 'Choose “Can look” or “Can edit”.' });
      const who = getAccount(store.db, req.params.accountId);
      if (!who || who.disabledAt || who.isAdmin)
        return reply.code(404).send({ error: "That person isn't there." });
      if (who.id === req.account!.id)
        return reply.code(400).send({ error: 'This diary is already yours.' });
      setShare(store.db, diary.id, who.id, role);
      return { shares: listShares(store.db, diary.id) };
    },
  );

  app.delete<{ Params: { id: string; accountId: string } }>(
    '/api/diaries/:id/shares/:accountId',
    async (req, reply) => {
      // The owner can stop sharing with anyone; people can also stop a diary being shared with themselves.
      const own = req.params.accountId === req.account!.id;
      const diary = guardDiary(store, req, reply, req.params.id, own ? 'view' : 'owner');
      if (!diary) return;
      removeShare(store.db, diary.id, req.params.accountId);
      return { shares: own ? [] : listShares(store.db, diary.id) };
    },
  );

  // ---- the admin's Unclaimed screen: what was there before accounts, until it is handed over
  const admin = { preHandler: requireAdmin };
  app.get('/api/admin/unclaimed', admin, async () => unclaimed(store.db));
  app.post('/api/admin/unclaimed/hand-over', admin, async (req, reply) => {
    const b = (req.body ?? {}) as { accountId?: unknown; diaryIds?: unknown };
    const to = typeof b.accountId === 'string' ? getAccount(store.db, b.accountId) : undefined;
    if (!to || to.disabledAt) return reply.code(404).send({ error: "That person isn't there." });
    const ids =
      Array.isArray(b.diaryIds) && b.diaryIds.every((i) => typeof i === 'string')
        ? (b.diaryIds as string[])
        : undefined;
    return handOver(store.db, to.id, ids);
  });
}
