import {
  buildPages,
  buildProofPages,
  diaryFileLabel,
  type DiaryDoc,
  type PageRef,
  type PrintProfile,
  MissingFontError,
} from '@photo-diary/renderer';
import {
  ExportError,
  MB,
  sizeNotes,
  tooBigError,
  writeAtomically,
  type ExportJobResult,
} from './common.js';
import { planCalendarExport, runCalendarExport } from './calendarJob.js';
import type { ServerAssets } from './pdf.js';
import { exportPdf, type ImageBytes } from './pipeline.js';

export { ExportError, sizeNotes, type ExportJobResult } from './common.js';

/** `sheets` is a wall calendar's print file: the pages placed on the folded sheets in stapled-booklet order (DD-33). */
export type ExportKind = 'proof' | 'full' | 'cover' | 'sheets';

export interface ExportRequest {
  kind: ExportKind;
  /** Proof only: 4, 6 or 8 pages (DD-17). */
  proofPages?: 4 | 6 | 8;
  /** Proof only: the week spreads, in order. */
  proofWeeks?: number[];
  /** Proof of a wall calendar only: the month spreads, in order (1 to 12). */
  proofMonths?: number[];
  /** Proof only: put the print-check spread in place of a week spread. */
  includePrintCheck?: boolean;
}

/** True for errors whose message is already plain words for her (a bad request, a missing font), so it can be shown as it is. */
export const isPlain = (e: unknown): boolean =>
  e instanceof ExportError || e instanceof MissingFontError;

export interface ExportPlan {
  refs: PageRef[];
  /** How many pages the job draws (the progress total). A wall calendar's `refs` is empty. */
  total: number;
  /** The name the file is downloaded as. */
  fileName: string;
}

/**
 * Works out which pages an export makes and what the file is called (DD-17):
 *  - proof: `Photo-Diary-<label>-Proof.pdf`;
 *  - full: `Photo-Diary-<label>.pdf`, or `...-Inside.pdf` when the cover is printed separately;
 *  - cover: `Photo-Diary-<label>-Cover.pdf`, the 2-page cover file (separate mode only).
 * `<label>` is the year, or `Jul 2027-Jun 2028` for a diary that doesn't start in January.
 */
export function planExport(doc: DiaryDoc, req: ExportRequest): ExportPlan {
  if (doc.calendar) {
    const c = planCalendarExport(doc, req);
    return { refs: [], total: c.units.length, fileName: c.fileName };
  }
  const p = planDiaryExport(doc, req);
  return { ...p, total: p.refs.length };
}

function planDiaryExport(doc: DiaryDoc, req: ExportRequest): Omit<ExportPlan, 'total'> {
  const input = {
    year: doc.year,
    startMonth: doc.startMonth,
    coverMode: doc.coverMode,
    notesPages: doc.notesPages,
  };
  const label = diaryFileLabel(doc.year, doc.startMonth);
  const book = buildPages(input);
  switch (req.kind) {
    case 'full':
      return {
        refs: book.inside,
        fileName: `Photo-Diary-${label}${doc.coverMode === 'separate' ? '-Inside' : ''}.pdf`,
      };
    case 'cover':
      if (doc.coverMode !== 'separate')
        throw new ExportError(
          'This diary’s cover is part of the main file. To make a separate cover file, choose “Cover printed on its own” in the diary settings.',
        );
      return { refs: book.cover, fileName: `Photo-Diary-${label}-Cover.pdf` };
    case 'proof': {
      const pages = req.proofPages;
      if (pages !== 4 && pages !== 6 && pages !== 8)
        throw new ExportError('A proof has 4, 6 or 8 pages.');
      try {
        const refs = buildProofPages({
          ...input,
          pages,
          weeks: req.proofWeeks ?? [],
          printCheck: !!req.includePrintCheck,
        });
        return { refs, fileName: `Photo-Diary-${label}-Proof.pdf` };
      } catch (e) {
        throw new ExportError((e as Error).message);
      }
    }
    default:
      throw new ExportError('That kind of export isn’t one the diary makes.');
  }
}

/**
 * Makes one export file. Pure of HTTP and of the database: the caller supplies the diary, the fonts and the
 * photo bytes. The PDF is written to `<outFile>.part` and renamed when it is complete, so a half-written file
 * is never offered; a file over the profile's limit is refused and nothing is left behind.
 */
export async function runExportJob(args: {
  doc: DiaryDoc;
  request: ExportRequest;
  profile: PrintProfile;
  assets: ServerAssets;
  loadBytes: ImageBytes;
  outFile: string;
  onProgress?: (done: number, total: number) => void;
}): Promise<ExportJobResult> {
  const { doc, request, profile, assets, loadBytes, outFile, onProgress } = args;
  if (doc.calendar)
    return runCalendarExport({ ...args, doc, calendarPlan: planCalendarExport(doc, request) });
  const plan = planExport(doc, request);
  const title = `Photo Diary ${diaryFileLabel(doc.year, doc.startMonth)}`;
  const tooBig = (mb: number) => tooBigError(mb, profile);
  const out = await exportPdf(
    doc,
    plan.refs,
    profile,
    assets,
    loadBytes,
    title,
    (done, total, bytes) => {
      // The pages are the file, so stop as soon as they are over the limit instead of building a file that
      // will be thrown away.
      if (bytes > profile.maxFileMb * MB) throw tooBig(bytes / MB);
      onProgress?.(done, total);
    },
  );
  if (out.pdf.byteLength > profile.maxFileMb * MB) throw tooBig(out.pdf.byteLength / MB);
  await writeAtomically(outFile, out.pdf);
  return {
    pages: out.pages,
    bytes: out.pdf.byteLength,
    warnings: out.warnings,
    notes: sizeNotes(out.pdf.byteLength, profile),
    fileName: plan.fileName,
  };
}
