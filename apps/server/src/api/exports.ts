import fs from 'node:fs';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { diaryRole } from '../db/access.js';
import { CALENDAR_STAPLED, ENABLED_PROFILES } from '@photo-diary/renderer';
import { guardDiary } from './guard.js';
import { loadDiaryDoc } from '../db/loadDoc.js';
import type { DbStore } from '../db/store.js';
import { ExportError, type ExportKind, type ExportRequest } from '../export/job.js';
import type { ExportJobs, JobInfo } from '../export/jobs.js';

const KINDS: ExportKind[] = ['proof', 'full', 'cover', 'sheets'];
/** A wall calendar has no separate cover file; it has the print file for its folded sheets instead (DD-33). */
const CALENDAR_KINDS: ExportKind[] = ['proof', 'full', 'sheets'];

/** What the screen is told about a job. The file's location on disk stays on the server. */
const view = (j: JobInfo) => ({
  id: j.id,
  diaryId: j.diaryId,
  kind: j.request.kind,
  status: j.status,
  page: j.page,
  total: j.total,
  bytes: j.bytes,
  fileName: j.fileName,
  warnings: j.warnings,
  notes: j.notes,
  error: j.error,
  createdAt: j.createdAt,
  finishedAt: j.finishedAt,
});

export function registerExportRoutes(app: FastifyInstance, store: DbStore, jobs: ExportJobs) {
  app.post<{ Params: { id: string } }>('/api/diaries/:id/exports', async (req, reply) => {
    const diary = guardDiary(store, req, reply, req.params.id, 'view');
    if (!diary) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const calendar = diary.kind === 'calendar';
    const profile = calendar
      ? CALENDAR_STAPLED
      : ENABLED_PROFILES.find((p) => p.id === (b.profileId ?? ENABLED_PROFILES[0]!.id));
    if (!profile || (calendar && b.profileId !== undefined && b.profileId !== CALENDAR_STAPLED.id))
      return reply.code(400).send({ error: 'That print setting isn’t available.' });
    if (
      !(calendar ? CALENDAR_KINDS : KINDS.filter((k) => k !== 'sheets')).includes(
        b.kind as ExportKind,
      )
    )
      return reply.code(400).send({
        error: calendar
          ? 'Choose a proof, the pages in order, or the print file for the folded sheets.'
          : 'Choose a proof, the full diary or the cover file.',
      });
    // Checked here, in plain words, so a strange request is explained and never reaches the job queue.
    const pages = b.proofPages === undefined ? undefined : Number(b.proofPages);
    if (b.kind === 'proof' && pages !== 4 && pages !== 6 && pages !== 8)
      return reply.code(400).send({ error: 'A proof has 4, 6 or 8 pages.' });
    const weeks = b.proofWeeks;
    if (
      weeks !== undefined &&
      (!Array.isArray(weeks) ||
        weeks.length > 3 ||
        !weeks.every((w) => Number.isInteger(w) && (w as number) >= 1 && (w as number) <= 60))
    )
      return reply
        .code(400)
        .send({ error: 'Choose up to three weeks for the proof, by their week numbers.' });
    const months = b.proofMonths;
    if (
      months !== undefined &&
      (!Array.isArray(months) ||
        months.length > 3 ||
        !months.every((m) => Number.isInteger(m) && (m as number) >= 1 && (m as number) <= 12))
    )
      return reply
        .code(400)
        .send({ error: 'Choose up to three months for the proof, as numbers from 1 to 12.' });
    const request: ExportRequest = {
      kind: b.kind as ExportKind,
      proofPages: pages as ExportRequest['proofPages'],
      proofWeeks: weeks as number[] | undefined,
      proofMonths: months as number[] | undefined,
      includePrintCheck: b.includePrintCheck === true,
    };
    const doc = loadDiaryDoc(store.db, diary.id);
    if (!doc) return reply.code(404).send({ error: "That diary isn't there." });
    try {
      const job = jobs.start(diary.id, doc, request, profile);
      return reply.code(202).send({ jobId: job.id });
    } catch (e) {
      if (e instanceof ExportError) return reply.code(400).send({ error: e.message });
      throw e;
    }
  });

  app.get<{ Params: { id: string } }>('/api/diaries/:id/exports', async (req, reply) => {
    if (!guardDiary(store, req, reply, req.params.id, 'view')) return;
    return { exports: jobs.list(req.params.id).map(view) };
  });

  /** An export is looked up by its id, then checked against its diary like any other route. */
  const jobFor = (req: FastifyRequest, id: string) => {
    const j = /^x_[a-f0-9]{12}$/.test(id) ? jobs.get(id) : undefined;
    const role = j && req.account ? diaryRole(store.db, req.account.id, j.diaryId) : undefined;
    return j && role ? j : undefined;
  };

  app.get<{ Params: { id: string } }>('/api/exports/:id', async (req, reply) => {
    const j = jobFor(req, req.params.id);
    return j ? view(j) : reply.code(404).send({ error: "That export isn't there any more." });
  });

  app.get<{ Params: { id: string } }>('/api/exports/:id/file', async (req, reply) => {
    const j = jobFor(req, req.params.id);
    const file = j ? jobs.filePath(j.id) : undefined;
    if (!j || !file)
      return reply.code(404).send({ error: "That export isn't ready, or has been removed." });
    const ascii = j.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
    return reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Length', fs.statSync(file).size)
      .header(
        'Content-Disposition',
        `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(j.fileName)}`,
      )
      .send(fs.createReadStream(file));
  });
}
