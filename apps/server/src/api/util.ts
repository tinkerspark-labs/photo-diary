import type { FastifyReply, FastifyRequest } from 'fastify';

/** Small helpers every route file uses: one plain-words error, the body as an object, and a string or nothing. */
export const bad = (reply: FastifyReply, code: number, message: string) =>
  reply.code(code).send({ error: message });
export const body = (req: FastifyRequest) => (req.body ?? {}) as Record<string, unknown>;
export const str = (v: unknown) => (typeof v === 'string' ? v : '');
