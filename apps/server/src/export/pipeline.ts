import { setImmediate as nextTurn } from 'node:timers/promises';
import {
  pageImageIds,
  type DiaryDoc,
  type PageRef,
  type PrintProfile,
  type RenderReport,
} from '@photo-diary/renderer';
import { PdfBuilder, ServerAssets, renderPageImage } from './pdf.js';

export type ImageBytes = (imageId: string, size: 'print') => Promise<Buffer>;

export interface PageResult extends RenderReport {
  ref: PageRef;
  data: Buffer;
}

/**
 * The one-page-at-a-time export pattern (Phase 0 lesson). For each page it:
 *   1. works out which images that page needs;
 *   2. awaits the decode of only those images;
 *   3. renders on the shared canvas and encodes the page;
 *   4. releases the images;
 *   5. yields to the event loop so native memory is freed before the next page.
 * The caller adds each page to the PDF straight away, so memory stays flat however long the
 * diary is. Phase 4's worker wraps this generator unchanged.
 */
export async function* renderPages(
  doc: DiaryDoc,
  refs: readonly PageRef[],
  profile: PrintProfile,
  assets: ServerAssets,
  loadBytes: ImageBytes,
  format: 'jpeg' | 'png' = 'jpeg',
  dpi = profile.dpi,
): AsyncGenerator<PageResult> {
  for (const ref of refs) {
    const ids = pageImageIds(ref, doc);
    try {
      // Loading is inside the try, so images loaded before a later one fails are still released.
      for (const id of ids) {
        if (!assets.hasImage(id)) await assets.addImage(id, await loadBytes(id, 'print'));
      }
      const out = renderPageImage(ref, doc, assets, profile, format, dpi);
      yield { ref, ...out };
    } finally {
      for (const id of ids) assets.removeImage(id);
    }
    await nextTurn();
  }
}

export interface ExportResult {
  pdf: Uint8Array;
  pages: number;
  warnings: RenderReport['warnings'];
}

/** Renders pages into a PDF, one at a time. `onPage` reports progress (for the job's progress bar). */
export async function exportPdf(
  doc: DiaryDoc,
  refs: readonly PageRef[],
  profile: PrintProfile,
  assets: ServerAssets,
  loadBytes: ImageBytes,
  title: string,
  /** Called after each page with how many pages are done and how many bytes of pictures are in the file so far. */
  onPage?: (done: number, total: number, bytesSoFar: number) => void,
): Promise<ExportResult> {
  const builder = await PdfBuilder.create(doc, profile, title);
  const warnings: RenderReport['warnings'] = [];
  let done = 0;
  let bytes = 0;
  for await (const page of renderPages(doc, refs, profile, assets, loadBytes, 'jpeg')) {
    await builder.addJpegPage(page.data, page.ref.side);
    bytes += page.data.byteLength;
    for (const w of page.warnings)
      if (!warnings.some((x) => x.message === w.message)) warnings.push(w);
    onPage?.(++done, refs.length, bytes);
  }
  return { pdf: await builder.save(), pages: builder.pageCount, warnings };
}
