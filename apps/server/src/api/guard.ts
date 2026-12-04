import type { FastifyReply, FastifyRequest } from 'fastify';
import { allows, diaryRole, type Need } from '../db/access.js';
import { getDiary, type Diary } from '../db/diaries.js';
import type { DbStore } from '../db/store.js';

const TOO_LITTLE: Record<Exclude<Need, 'view'>, string> = {
  edit: 'This diary is shared with you to look at only, so it can’t be changed.',
  owner: 'Only the person who owns this diary can do that.',
};

/**
 * The one check every diary route makes (G-14). Returns the diary when the signed-in account has at least the
 * role asked for; otherwise it has already sent the answer and returns undefined. A diary the person can't see
 * at all is "not there", so nobody can tell it exists.
 */
export function guardDiary(
  store: DbStore,
  req: FastifyRequest,
  reply: FastifyReply,
  diaryId: string,
  need: Need,
  opts: { allowBinned?: boolean } = {},
): Diary | undefined {
  const diary = getDiary(store.db, diaryId);
  const role = req.account ? diaryRole(store.db, req.account.id, diaryId) : undefined;
  if (!diary || !role || (diary.status === 'deleted' && !opts.allowBinned)) {
    void reply.code(404).send({ error: "That diary isn't there." });
    return undefined;
  }
  if (!allows(role, need)) {
    void reply.code(403).send({ error: TOO_LITTLE[need as Exclude<Need, 'view'>] });
    return undefined;
  }
  return diary;
}
