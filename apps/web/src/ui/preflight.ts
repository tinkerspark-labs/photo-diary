import {
  fontOverridesOf,
  CALENDAR_STAPLED,
  OFFICEWORKS_BOUND,
  applyFontOverrides,
  calendarPageBoxes,
  pageBoxes,
  renderCalendarPage,
  renderPage,
  type Assets,
  type CalendarPageRef,
  type DiaryDoc,
  type LayoutWarning,
  type PageRef,
} from '@photo-diary/renderer';
import { ensureFonts, fontLibrary, themeFamilies } from '../api/assets.js';
import { bookOf, calendarBookOf } from '../api/spreads.js';

/**
 * Draws every page small, off screen, and collects what the renderer says is wrong with each. Photos are stood in
 * for by a 1 pixel picture of the photo's true size, so the shape and resolution checks are exact without
 * downloading every photo. Runs a page at a time so the screen stays responsive.
 */
export async function findProblems(
  doc: DiaryDoc,
  sizes: Record<string, { width: number; height: number }>,
  progress: (done: number, total: number) => void,
  cancelled: () => boolean,
): Promise<{ ref: PageRef | CalendarPageRef; warnings: LayoutWarning[] }[]> {
  // A font that can't be had is reported by the pages themselves, so it doesn't stop the check.
  await ensureFonts(themeFamilies(applyFontOverrides(doc.theme, fontOverridesOf(doc)))).catch(
    () => undefined,
  );
  const stand = document.createElement('canvas');
  stand.width = stand.height = 1;
  const assets: Assets = {
    fonts: fontLibrary,
    createPath: (svg) => new Path2D(svg),
    getImage: (id) => {
      const m = sizes[id];
      return m
        ? {
            source: stand,
            width: m.width,
            height: m.height,
            sourceWidth: m.width,
            sourceHeight: m.height,
          }
        : undefined;
    },
  };
  if (doc.calendar) return findCalendarProblems(doc, assets, progress, cancelled);
  const book = bookOf(doc);
  const pages = [...book.cover, ...book.inside].filter(
    (p) => p.page.kind !== 'print-check' && (p.page.kind !== 'notes' || !p.page.padding),
  );
  const canvas = document.createElement('canvas');
  const found: { ref: PageRef; warnings: LayoutWarning[] }[] = [];
  for (let i = 0; i < pages.length; i++) {
    if (cancelled()) return found;
    const ref = pages[i]!;
    const boxes = pageBoxes(OFFICEWORKS_BOUND, doc.orientation, ref.side);
    canvas.width = Math.ceil(boxes.media.w);
    canvas.height = Math.ceil(boxes.media.h);
    const ctx = canvas.getContext('2d')!;
    const r = renderPage(ctx, ref, doc, assets, {
      pxPerMm: 1,
      side: ref.side,
      profile: OFFICEWORKS_BOUND,
      mode: 'preview',
    });
    found.push({ ref, warnings: r.warnings });
    progress(i + 1, pages.length);
    await new Promise((res) => setTimeout(res, 0));
  }
  return found;
}

/** The same check for a wall calendar (DD-33): every page of the booklet, drawn small, collecting what each reports. */
async function findCalendarProblems(
  doc: DiaryDoc,
  assets: Assets,
  progress: (done: number, total: number) => void,
  cancelled: () => boolean,
): Promise<{ ref: CalendarPageRef; warnings: LayoutWarning[] }[]> {
  const pages = calendarBookOf(doc).pages.filter((p) => p.page.kind !== 'notes' || !p.page.padding);
  const canvas = document.createElement('canvas');
  const found: { ref: CalendarPageRef; warnings: LayoutWarning[] }[] = [];
  for (let i = 0; i < pages.length; i++) {
    if (cancelled()) return found;
    const ref = pages[i]!;
    const boxes = calendarPageBoxes(CALENDAR_STAPLED, doc, ref.side);
    canvas.width = Math.ceil(boxes.media.w);
    canvas.height = Math.ceil(boxes.media.h);
    const r = renderCalendarPage(canvas.getContext('2d')!, ref, doc, assets, {
      pxPerMm: 1,
      profile: CALENDAR_STAPLED,
      mode: 'preview',
    });
    found.push({ ref, warnings: r.warnings });
    progress(i + 1, pages.length);
    await new Promise((res) => setTimeout(res, 0));
  }
  return found;
}
