import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DiaryDoc, LayoutWarning, PrintProfile } from '@photo-diary/renderer';
import {
  ExportError,
  isPlain,
  planExport,
  type ExportJobResult,
  type ExportRequest,
} from './job.js';

/** Makes one export file. The real one runs in a worker; tests use one that runs in the same process. */
export type ExportRunner = (a: {
  doc: DiaryDoc;
  request: ExportRequest;
  profile: PrintProfile;
  outFile: string;
  onProgress: (done: number, total: number) => void;
  /** Set when the export must stop (the server is closing). */
  signal: AbortSignal;
}) => Promise<ExportJobResult>;

export type JobStatus = 'queued' | 'running' | 'done' | 'failed';

export interface JobInfo {
  id: string;
  diaryId: string;
  request: ExportRequest;
  status: JobStatus;
  page: number;
  total: number;
  warnings: LayoutWarning[];
  notes: string[];
  bytes: number;
  fileName: string;
  error?: string;
  createdAt: string;
  finishedAt?: string;
}

/** How many finished exports are kept in /data/exports. */
export const KEEP_EXPORTS = 5;
/** How long a failed export is remembered, so the screen can still say why it failed. */
export const FAILED_KEPT_MS = 60 * 60 * 1000;
/** How many can wait behind the one that is running. */
export const MAX_WAITING = 3;

interface Waiting {
  info: JobInfo;
  doc: DiaryDoc;
  profile: PrintProfile;
}

/**
 * Export jobs: one runs at a time and a few can wait. A finished export leaves its PDF and a small `.json` beside
 * it in `<data>/exports`, so the last five are still listed after the server restarts. A file that was half
 * written when the server stopped is removed when this starts.
 */
export class ExportJobs {
  private readonly dir: string;
  private readonly jobs = new Map<string, JobInfo>();
  private readonly waiting: Waiting[] = [];
  private running = false;
  private idle: (() => void)[] = [];
  private abort?: AbortController;
  private closed = false;

  constructor(
    dataDir: string,
    private readonly run: ExportRunner,
    private readonly now: () => Date = () => new Date(),
    private readonly keep = KEEP_EXPORTS,
  ) {
    this.dir = path.join(dataDir, 'exports');
    fs.mkdirSync(this.dir, { recursive: true });
    const files = fs.readdirSync(this.dir);
    for (const f of files) {
      if (f.endsWith('.part')) fs.rmSync(path.join(this.dir, f), { force: true });
      else if (f.endsWith('.json')) {
        try {
          const info = JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8')) as JobInfo;
          if (info.status === 'done' && fs.existsSync(this.file(info.id)))
            this.jobs.set(info.id, info);
          else fs.rmSync(path.join(this.dir, f), { force: true });
        } catch {
          fs.rmSync(path.join(this.dir, f), { force: true });
        }
      }
    }
    // A PDF with no record beside it (the server stopped between writing the two) isn't listed and isn't
    // counted, so it would take up space for ever: remove it.
    for (const f of files) {
      if (f.endsWith('.pdf') && !this.jobs.has(f.slice(0, -4)))
        fs.rmSync(path.join(this.dir, f), { force: true });
    }
  }

  private file = (id: string) => path.join(this.dir, `${id}.pdf`);
  private sidecar = (id: string) => path.join(this.dir, `${id}.json`);

  /** Queues an export. Throws an ExportError in plain words when the request can't be made. */
  start(diaryId: string, doc: DiaryDoc, request: ExportRequest, profile: PrintProfile): JobInfo {
    if (this.closed) throw new ExportError('The diary is shutting down. Try again in a moment.');
    const plan = planExport(doc, request); // checks the request before anything is queued
    this.pruneFailed();
    if (this.waiting.length >= MAX_WAITING)
      throw new ExportError(
        'Several exports are already waiting. Wait for one to finish, then try again.',
      );
    const id = `x_${randomBytes(6).toString('hex')}`; // made here, never in the browser (G-16)
    const info: JobInfo = {
      id,
      diaryId,
      request,
      status: 'queued',
      page: 0,
      total: plan.total,
      warnings: [],
      notes: [],
      bytes: 0,
      fileName: plan.fileName,
      createdAt: this.now().toISOString(),
    };
    this.jobs.set(id, info);
    this.waiting.push({ info, doc, profile });
    void this.next();
    return info;
  }

  get(id: string): JobInfo | undefined {
    return this.jobs.get(id);
  }

  /** A diary's exports, newest first (running and waiting ones included). */
  list(diaryId: string): JobInfo[] {
    return [...this.jobs.values()]
      .filter((j) => j.diaryId === diaryId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** Stops what is running and drops what is waiting, so closing the server never leaves a worker going. */
  async close(): Promise<void> {
    this.closed = true;
    for (const w of this.waiting.splice(0)) {
      w.info.status = 'failed';
      w.info.error = 'The diary shut down before this export started. Try again.';
    }
    this.abort?.abort();
    await this.whenIdle();
  }

  /** The PDF's path when the export is finished. */
  filePath(id: string): string | undefined {
    const j = this.jobs.get(id);
    return j?.status === 'done' && fs.existsSync(this.file(id)) ? this.file(id) : undefined;
  }

  /** Resolves when nothing is running or waiting (for tests and shutdown). */
  whenIdle(): Promise<void> {
    return this.running || this.waiting.length
      ? new Promise((r) => this.idle.push(r))
      : Promise.resolve();
  }

  private async next(): Promise<void> {
    if (this.running) return;
    const job = this.waiting.shift();
    if (!job) return;
    this.running = true;
    const { info } = job;
    info.status = 'running';
    this.abort = new AbortController();
    try {
      const r = await this.run({
        signal: this.abort.signal,
        doc: job.doc,
        request: info.request,
        profile: job.profile,
        outFile: this.file(info.id),
        onProgress: (done, total) => {
          info.page = done;
          info.total = total;
        },
      });
      Object.assign(info, {
        status: 'done',
        page: r.pages,
        total: r.pages,
        warnings: r.warnings,
        notes: r.notes,
        bytes: r.bytes,
        fileName: r.fileName,
        finishedAt: this.now().toISOString(),
      });
      fs.writeFileSync(this.sidecar(info.id), JSON.stringify(info));
      this.prune();
    } catch (e) {
      info.status = 'failed';
      info.error = isPlain(e)
        ? (e as Error).message
        : 'The export stopped before it finished. Nothing was changed, so you can try again.';
      info.finishedAt = this.now().toISOString();
      fs.rmSync(`${this.file(info.id)}.part`, { force: true });
      fs.rmSync(this.file(info.id), { force: true });
    } finally {
      this.abort = undefined;
      this.running = false;
      if (this.waiting.length) void this.next();
      else for (const r of this.idle.splice(0)) r();
    }
  }

  /** Keeps the newest few finished exports. */
  private prune(): void {
    const done = [...this.jobs.values()]
      .filter((j) => j.status === 'done')
      .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''));
    for (const old of done.slice(this.keep)) {
      this.jobs.delete(old.id);
      fs.rmSync(this.file(old.id), { force: true });
      fs.rmSync(this.sidecar(old.id), { force: true });
    }
    this.pruneFailed();
  }

  /** A failed export is remembered for an hour (so the screen can show why), and only the newest ten. */
  private pruneFailed(): void {
    const cutoff = this.now().getTime() - FAILED_KEPT_MS;
    const failed = [...this.jobs.values()]
      .filter((j) => j.status === 'failed')
      .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''));
    failed.forEach((j, i) => {
      if (i >= 10 || new Date(j.finishedAt ?? j.createdAt).getTime() < cutoff)
        this.jobs.delete(j.id);
    });
  }
}
