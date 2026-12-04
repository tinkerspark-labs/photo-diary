import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { getAccount } from '../db/accounts.js';
import {
  createList,
  deleteList,
  getList,
  listRole,
  listShares,
  listsFor,
  removeListShare,
  renameList,
  setListShare,
  usedByOthers,
  type ListKind,
} from '../db/lists.js';
import type { DbStore } from '../db/store.js';

const NO_LIST = { error: "That list isn't there." };
const name = (v: unknown): string | undefined => {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  return s && s.length <= 60 ? s : undefined;
};

/** My lists (accounts phase 4): named birthday lists and school-calendar lists, owned and shareable. */
export function registerListRoutes(app: FastifyInstance, store: DbStore) {
  const db = store.db;
  const me = (req: FastifyRequest) => req.account!.id;

  app.get('/api/lists', async (req) => ({ lists: listsFor(db, me(req)) }));

  app.post<{ Body: { kind?: unknown; name?: unknown } }>('/api/lists', async (req, reply) => {
    const kind = req.body?.kind;
    const n = name(req.body?.name);
    if (kind !== 'birthdays' && kind !== 'schools')
      return reply.code(400).send({ error: 'Choose birthdays or school calendars.' });
    if (!n) return reply.code(400).send({ error: 'Give the list a name of up to 60 letters.' });
    const id = createList(db, me(req), kind as ListKind, n);
    return reply.code(201).send({ id, kind, name: n });
  });

  /** Only a list's owner renames, shares or deletes it; anyone else is told it isn't there. */
  const owned = (req: FastifyRequest, reply: FastifyReply, id: string): boolean => {
    if (listRole(db, me(req), id) === 'owner') return true;
    void reply.code(404).send(NO_LIST);
    return false;
  };

  app.patch<{ Params: { id: string }; Body: { name?: unknown } }>(
    '/api/lists/:id',
    async (req, reply) => {
      if (!owned(req, reply, req.params.id)) return;
      const n = name(req.body?.name);
      if (!n) return reply.code(400).send({ error: 'Give the list a name of up to 60 letters.' });
      renameList(db, req.params.id, n);
      return { ok: true };
    },
  );

  app.delete<{ Params: { id: string } }>('/api/lists/:id', async (req, reply) => {
    if (!owned(req, reply, req.params.id)) return;
    // Deleting can't be undone and would empty other people's diaries, so it waits until nobody else uses the list.
    const others = listShares(db, req.params.id).length;
    if (others > 0 || usedByOthers(db, req.params.id, me(req)))
      return reply.code(409).send({
        error:
          'Someone else uses this list. Stop sharing it, and take it off any diary that isn’t yours, before you delete it.',
      });
    deleteList(db, req.params.id);
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>('/api/lists/:id/shares', async (req, reply) =>
    owned(req, reply, req.params.id) ? { shares: listShares(db, req.params.id) } : undefined,
  );

  app.put<{ Params: { id: string; accountId: string }; Body: { role?: unknown } }>(
    '/api/lists/:id/shares/:accountId',
    async (req, reply) => {
      if (!owned(req, reply, req.params.id)) return;
      const role = req.body?.role;
      if (role !== 'view' && role !== 'edit')
        return reply.code(400).send({ error: 'Choose “Can look” or “Can edit”.' });
      const who = getAccount(db, req.params.accountId);
      if (!who || who.disabledAt || who.isAdmin || who.id === me(req))
        return reply.code(400).send({ error: "You can't share with that person." });
      setListShare(db, req.params.id, who.id, role);
      return { shares: listShares(db, req.params.id) };
    },
  );

  app.delete<{ Params: { id: string; accountId: string } }>(
    '/api/lists/:id/shares/:accountId',
    async (req, reply) => {
      // The owner stops sharing with anyone; a person can also stop seeing a list shared with them.
      const own = req.params.accountId === me(req);
      if (own ? !getList(db, req.params.id) : !owned(req, reply, req.params.id))
        return own ? reply.code(404).send(NO_LIST) : undefined;
      removeListShare(db, req.params.id, req.params.accountId);
      return { shares: own ? [] : listShares(db, req.params.id) };
    },
  );
}
