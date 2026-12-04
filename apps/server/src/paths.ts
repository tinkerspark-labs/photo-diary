import type { FastifyRequest } from 'fastify';

/**
 * The paths a request could be judged by: the raw path, the decoded path (the router decodes %-escapes, so "/%61pi/x"
 * reaches the same handler as "/api/x") and the matched route (G-14). Every hook that decides by path uses this one
 * answer, so two hooks can't come to different conclusions about the same request. `undefined` means the path itself
 * is not valid.
 */
export function candidatePaths(req: FastifyRequest): string[] | undefined {
  const raw = req.url.split('?')[0]!;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return undefined;
  }
  return [raw, decoded, req.routeOptions?.url ?? ''];
}
