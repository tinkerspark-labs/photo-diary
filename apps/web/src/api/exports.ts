import type { LayoutWarning, Orientation } from '@photo-diary/renderer';
import { api } from './client.js';

/** `sheets` is a wall calendar's print file: the pages placed on the folded sheets in stapled-booklet order (DD-33). */
export type ExportKind = 'proof' | 'full' | 'cover' | 'sheets';

export interface ExportView {
  id: string;
  diaryId: string;
  kind: ExportKind;
  status: 'queued' | 'running' | 'done' | 'failed';
  page: number;
  total: number;
  bytes: number;
  fileName: string;
  warnings: LayoutWarning[];
  notes: string[];
  error?: string;
  createdAt: string;
  finishedAt?: string;
}

export interface ExportChoice {
  kind: ExportKind;
  proofPages?: 4 | 6 | 8;
  proofWeeks?: number[];
  /** A wall calendar's proof: the months to show, 1 to 12. */
  proofMonths?: number[];
  includePrintCheck?: boolean;
  /** The print setting; a wall calendar uses `calendar-stapled`. */
  profileId?: string;
}

/** Starts an export. Returns the job's id, or the plain-English reason it couldn't start. */
export async function startExport(
  diaryId: string,
  choice: ExportChoice,
  fetchFn?: typeof fetch,
): Promise<{ jobId: string } | { error: string }> {
  const res = await api(`/api/diaries/${diaryId}/exports`, {
    method: 'POST',
    body: { profileId: 'officeworks-bound', ...choice },
    fetchFn,
  });
  const body = (await res.json().catch(() => ({}))) as { jobId?: string; error?: string };
  return res.ok && body.jobId
    ? { jobId: body.jobId }
    : { error: body.error ?? 'The export couldn’t be started. Try again.' };
}

export async function getExport(
  id: string,
  fetchFn?: typeof fetch,
): Promise<ExportView | undefined> {
  const res = await api(`/api/exports/${id}`, { fetchFn });
  if (res.status === 404) return undefined; // the server no longer has it
  // Any other trouble (a busy server, a gateway error) is only asked again next time, never taken as "gone".
  if (!res.ok) throw new Error(`The export's progress couldn't be read (${res.status}).`);
  return (await res.json()) as ExportView;
}

export async function listExports(diaryId: string, fetchFn?: typeof fetch): Promise<ExportView[]> {
  const res = await api(`/api/diaries/${diaryId}/exports`, { fetchFn });
  return res.ok ? ((await res.json()) as { exports: ExportView[] }).exports : [];
}

export const fileUrl = (id: string) => `/api/exports/${id}/file`;

/**
 * Watches a job until it is finished: asks every `intervalMs` and reports each answer. A job the server no longer
 * knows about (it was removed, or the server restarted) ends the watch with `undefined`. A failed request is
 * simply asked again next time (the banner already says when the diary can't be reached). Returns a stop function.
 */
export function watchExport(
  id: string,
  onUpdate: (view: ExportView | undefined) => void,
  o: {
    intervalMs?: number;
    fetchFn?: typeof fetch;
    setTimer?: (fn: () => void, ms: number) => unknown;
    clearTimer?: (t: unknown) => void;
  } = {},
): () => void {
  const setT = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearT = o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  let stopped = false;
  let timer: unknown;
  const tick = async () => {
    try {
      const v = await getExport(id, o.fetchFn);
      if (stopped) return;
      onUpdate(v);
      if (!v || v.status === 'done' || v.status === 'failed') return;
    } catch {
      // Try again next time.
    }
    if (!stopped) timer = setT(() => void tick(), o.intervalMs ?? 1500);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer !== undefined) clearT(timer);
  };
}

/** About how big a file of this many pages will be, from the demo diary (about 0.9 MB a page with photos). */
export const MB_PER_PAGE = 0.9;
export const estimateBytes = (pages: number) => Math.round(pages * MB_PER_PAGE * 1024 * 1024);

export function describeSize(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}

/** Officeworks' self-serve machines stop at this size (the owner confirms the figure at the proof). */
export const SELF_SERVE_MB = 50;

/** How to set the printer so each page lands on the right side. */
export function printInstruction(orientation: Orientation): string {
  return orientation === 'portrait'
    ? 'Print double-sided, flipping on the long edge.'
    : 'Print double-sided, flipping on the short edge.';
}

/**
 * How to print and finish a wall calendar file (DD-33). The sheets file has the two pages of each face stacked on a
 * portrait sheet, so it is printed double-sided and flipped on the short edge; then the stack is folded in half
 * across the middle and stapled in the fold.
 */
export function calendarInstruction(kind: ExportKind, sheet: 'A4' | 'A3'): string {
  if (kind === 'sheets')
    return `Print double-sided on ${sheet} paper, flipping on the short edge. Then fold the stack in half across the middle and staple it in the fold.`;
  if (kind === 'proof')
    return 'This is a few pages to look at. To test the folding, make the sheets file instead and print one sheet.';
  return 'These are the pages in order, to look at. To print and fold them, make the sheets file.';
}
