import { PDFDocument } from 'pdf-lib';
import {
  PT_PER_MM,
  buildCalendarPages,
  calendarPageBoxes,
  calendarPageImageIds,
  calendarSheetSize,
  proofMonthsFor,
  saddleStitchSheets,
  type CalendarPageRef,
  type DiaryDoc,
  type LayoutWarning,
  type PrintProfile,
} from '@photo-diary/renderer';
import {
  ExportError,
  MB,
  sizeNotes,
  tooBigError,
  writeAtomically,
  type ExportJobResult,
} from './common.js';
import type { ExportRequest } from './job.js';
import { renderCalendarFaceImage, renderCalendarPageImage, type ServerAssets } from './pdf.js';
import type { ImageBytes } from './pipeline.js';
import { setImmediate as nextTurn } from 'node:timers/promises';

/** One page of the PDF: a single calendar page (reading order), or one face of a printed sheet (two pages stacked). */
export type CalendarUnit =
  | { kind: 'page'; ref: CalendarPageRef }
  | {
      kind: 'face';
      sheet: number;
      side: 'front' | 'back';
      /** The page on the top half of the face (a verso) and on the bottom half (a recto). */
      top: CalendarPageRef;
      bottom: CalendarPageRef;
    };

export interface CalendarPlan {
  units: CalendarUnit[];
  fileName: string;
}

/**
 * Works out what a wall calendar export makes (DD-33, DD-17):
 *  - full: `Wall-Calendar-<year>.pdf`, every page in reading order (the file to look at and to send for a booklet setting);
 *  - sheets: `Wall-Calendar-<year>-Sheets.pdf`, the pages placed on the folded sheets in stapled-booklet order, one PDF page
 *    for each face (front, back, front, back ...): print it double-sided, flip on the short edge, fold the stack in half
 *    across the middle and staple in the fold;
 *  - proof: `Wall-Calendar-<year>-Proof.pdf`, the front cover, one to three month spreads (each its photo page then its grid
 *    page) and the back cover, as 4, 6 or 8 pages.
 */
export function planCalendarExport(doc: DiaryDoc, req: ExportRequest): CalendarPlan {
  if (!doc.calendar) throw new ExportError('That diary isn’t a wall calendar.');
  const book = buildCalendarPages({ notesPages: doc.notesPages });
  const byNumber = new Map(book.pages.map((p) => [p.number, p]));
  const at = (n: number): CalendarPageRef => {
    const p = byNumber.get(n);
    if (!p)
      throw new ExportError(
        'The calendar’s pages don’t add up. Please tell whoever looks after the diary.',
      );
    return p;
  };
  const name = `Wall-Calendar-${doc.year}`;
  switch (req.kind) {
    case 'full':
      return { units: book.pages.map((ref) => ({ kind: 'page', ref })), fileName: `${name}.pdf` };
    case 'sheets': {
      const units: CalendarUnit[] = [];
      for (const s of saddleStitchSheets(book.pages.length)) {
        units.push({
          kind: 'face',
          sheet: s.number,
          side: 'front',
          top: at(s.front.top),
          bottom: at(s.front.bottom),
        });
        units.push({
          kind: 'face',
          sheet: s.number,
          side: 'back',
          top: at(s.back.top),
          bottom: at(s.back.bottom),
        });
      }
      return { units, fileName: `${name}-Sheets.pdf` };
    }
    case 'proof': {
      const pages = req.proofPages;
      if (pages !== 4 && pages !== 6 && pages !== 8)
        throw new ExportError('A proof has 4, 6 or 8 pages.');
      const spreads = (pages - 2) / 2;
      const months = req.proofMonths ?? proofMonthsFor([], spreads);
      if (
        months.length !== spreads ||
        new Set(months).size !== months.length ||
        !months.every((m) => Number.isInteger(m) && m >= 1 && m <= 12)
      )
        throw new ExportError(
          `A ${pages}-page proof shows ${spreads} ${spreads === 1 ? 'month' : 'months'}. Choose ${spreads === 1 ? 'one month' : `${spreads} different months`}.`,
        );
      // The cover, then each chosen month's photo page and grid page in calendar order, then the back cover. The pages
      // are found in the book, not worked out from page numbers, so a change to the booklet can't show the wrong month.
      const ofKind = (kind: CalendarPageRef['page']['kind'], month?: number) => {
        const p = book.pages.find(
          (x) =>
            x.page.kind === kind &&
            (month === undefined || ('month' in x.page && x.page.month === month)),
        );
        if (!p)
          throw new ExportError(
            'The calendar’s pages don’t add up. Please tell whoever looks after the diary.',
          );
        return p;
      };
      const units: CalendarUnit[] = [{ kind: 'page', ref: ofKind('cover') }];
      for (const m of [...months].sort((x, y) => x - y))
        units.push(
          { kind: 'page', ref: ofKind('month-photo', m) },
          { kind: 'page', ref: ofKind('month-grid', m) },
        );
      units.push({ kind: 'page', ref: ofKind('back') });
      return { units, fileName: `${name}-Proof.pdf` };
    }
    default:
      throw new ExportError('That kind of export isn’t one a wall calendar makes.');
  }
}

const unitPages = (u: CalendarUnit): CalendarPageRef[] =>
  u.kind === 'page' ? [u.ref] : [u.top, u.bottom];

/**
 * Makes one wall calendar export file, the same way `runExportJob` makes a diary's: one page at a time, the photos
 * for that page loaded and released around it, written to `<outFile>.part` and renamed when complete.
 */
export async function runCalendarExport(args: {
  doc: DiaryDoc;
  calendarPlan: CalendarPlan;
  profile: PrintProfile;
  assets: ServerAssets;
  loadBytes: ImageBytes;
  outFile: string;
  onProgress?: (done: number, total: number) => void;
}): Promise<ExportJobResult> {
  const { doc, calendarPlan: plan, profile, assets, loadBytes, outFile, onProgress } = args;
  const tooBig = (mb: number) => tooBigError(mb, profile);
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Wall Calendar ${doc.year}`);
  const warnings: LayoutWarning[] = [];
  let bytes = 0;
  let done = 0;
  for (const unit of plan.units) {
    const ids = [...new Set(unitPages(unit).flatMap((r) => calendarPageImageIds(r, doc)))];
    try {
      for (const id of ids)
        if (!assets.hasImage(id)) await assets.addImage(id, await loadBytes(id, 'print'));
      const out =
        unit.kind === 'page'
          ? renderCalendarPageImage(unit.ref, doc, assets, profile, 'jpeg')
          : renderCalendarFaceImage(unit.top, unit.bottom, doc, assets, profile, 'jpeg');
      const media =
        unit.kind === 'page'
          ? calendarPageBoxes(profile, doc, unit.ref.side).media
          : { x: 0, y: 0, ...calendarSheetSize(doc.calendar!.paper) };
      const w = media.w * PT_PER_MM;
      const h = media.h * PT_PER_MM;
      const page = pdf.addPage([w, h]);
      page.drawImage(await pdf.embedJpg(out.data), { x: 0, y: 0, width: w, height: h });
      // No bleed and no trimming (DD-16): the trim box is the whole page or sheet.
      page.setTrimBox(0, 0, w, h);
      page.setBleedBox(0, 0, w, h);
      bytes += out.data.byteLength;
      for (const x of out.warnings)
        if (!warnings.some((y) => y.message === x.message)) warnings.push(x);
      if (bytes > profile.maxFileMb * MB) throw tooBig(bytes / MB);
      onProgress?.(++done, plan.units.length);
    } finally {
      for (const id of ids) assets.removeImage(id);
    }
    await nextTurn();
  }
  const saved = await pdf.save();
  if (saved.byteLength > profile.maxFileMb * MB) throw tooBig(saved.byteLength / MB);
  await writeAtomically(outFile, saved);
  return {
    pages: pdf.getPageCount(),
    bytes: saved.byteLength,
    warnings,
    notes: [
      ...sizeNotes(saved.byteLength, profile),
      // Not checked with Officeworks yet (G-12): say so on every wall calendar file.
      'The print settings for a wall calendar haven’t been checked with Officeworks yet. Print and fold one test month first.',
    ],
    fileName: plan.fileName,
  };
}
