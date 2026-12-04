import type { Assets } from './assets.js';
import { buildWeeks, type Week } from './calendar.js';
import { birthdayDate } from './dates/events.js';
import { PageContext, type RenderOptions, type RenderReport } from './context.js';
import { drawBack } from './layout/back.js';
import { drawCover } from './layout/cover.js';
import {
  drawBelongs,
  drawBelongsBirthdays,
  drawBirthdays,
  drawYearGlance,
} from './layout/frontMatter.js';
import { drawGuides } from './layout/guides.js';
import { drawNotes } from './layout/notes.js';
import { drawPhotoPage } from './layout/photo.js';
import { drawPlanner } from './layout/planner.js';
import { drawPrintCheck } from './layout/printCheck.js';
import { MAX_SCHOOL_CALENDARS, fontOverridesOf, type DiaryDoc } from './model.js';
import type { PageRef } from './pages.js';
import { pageBoxes } from './print/geometry.js';
import { applyFontOverrides } from './theme/types.js';

const weeksCache = new Map<string, Week[]>();
function weeksFor(year: number, startMonth: number): Week[] {
  const key = `${year}/${startMonth}`;
  let w = weeksCache.get(key);
  if (!w) {
    if (weeksCache.size > 50) weeksCache.clear();
    w = buildWeeks(year, startMonth);
    weeksCache.set(key, w);
  }
  return w;
}

/** Images a page needs, so an export can decode only those and release them afterwards. */
export function pageImageIds(page: PageRef, doc: DiaryDoc): string[] {
  const k = page.page;
  const ids: string[] = [];
  if (k.kind === 'week-photo') {
    const p = doc.weeks[k.week]?.photo;
    if (p) ids.push(p.imageId);
  } else if (k.kind === 'week-planner') {
    for (const day of Object.values(doc.weeks[k.week]?.days ?? {})) {
      for (const s of day?.stickers ?? []) ids.push(s.imageId);
    }
    // Photos attached to a birthday that falls in this week.
    if (doc.settings.showBirthdayPhotos !== false) {
      const week = weeksFor(doc.year, doc.startMonth)[k.week - 1];
      for (const date of week?.days ?? []) {
        const year = Number(date.slice(0, 4));
        for (const b of doc.birthdays) {
          if (b.photo && birthdayDate(b, year) === date) ids.push(b.photo.imageId);
        }
      }
    }
  } else if (k.kind === 'cover' && doc.settings.cover.layout !== 'title-only') {
    if (doc.settings.cover.photo) ids.push(doc.settings.cover.photo.imageId);
  } else if (k.kind === 'back' && doc.settings.back.layout === 'photo-text') {
    if (doc.settings.back.photo) ids.push(doc.settings.back.photo.imageId);
  }
  return [...new Set(ids)];
}

/**
 * The single rendering entry point, used by the browser preview and the server export (DD-08).
 * Works in mm: the canvas is scaled once here, and nothing below converts units (conventions).
 * Callers size the canvas to the media box at `opts.pxPerMm`. In export mode a missing font
 * throws a plain-English error; in preview it is reported and the text is left out.
 */
export function renderPage(
  ctx: CanvasRenderingContext2D,
  page: PageRef,
  doc: DiaryDoc,
  assets: Assets,
  opts: RenderOptions,
): RenderReport {
  const boxes = pageBoxes(opts.profile, doc.orientation, opts.side);
  const theme = applyFontOverrides(doc.theme, fontOverridesOf(doc));
  const pc = new PageContext(
    ctx,
    doc,
    theme,
    boxes,
    opts,
    assets,
    {
      birthdays: doc.birthdays,
      events: doc.events,
      settings: doc.settings,
      schoolCalendars: limitCalendars(doc),
    },
    weeksFor(doc.year, doc.startMonth),
  );

  ctx.save();
  // A layout can throw (a missing font in an export). The restore below runs anyway, so a shared canvas
  // never keeps this page's scale or clip for the next page.
  try {
    ctx.scale(opts.pxPerMm, opts.pxPerMm);
    // Pages are white; everything outside the safe box stays white (G-01).
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, boxes.media.w, boxes.media.h);

    const k = page.page;
    switch (k.kind) {
      case 'cover':
        drawCover(pc);
        break;
      case 'back':
        drawBack(pc);
        break;
      case 'belongs':
        drawBelongs(pc);
        break;
      case 'birthdays':
        drawBirthdays(pc);
        break;
      case 'belongs-birthdays':
        drawBelongsBirthdays(pc);
        break;
      case 'year-glance':
        drawYearGlance(pc, k.half);
        break;
      case 'week-photo':
        drawPhotoPage(pc, k.week);
        break;
      case 'week-planner':
        drawPlanner(pc, k.week);
        break;
      case 'notes':
        drawNotes(pc);
        break;
      case 'print-check':
        drawPrintCheck(pc, k.part);
        break;
    }
    // Preview-only overlays are never drawn into an export (G-02): placeholders are drawn inside the
    // layouts only when pc.preview is true, and the print guides only here, only in preview, and only
    // when asked for.
    if (opts.mode === 'preview' && opts.guides) drawGuides(pc);
  } finally {
    ctx.restore();
  }
  return { warnings: pc.warnings, missingFonts: [...assets.fonts.missing] };
}

/** A diary shows at most three distinct school calendars (DD-22). */
export function limitCalendars(doc: DiaryDoc) {
  const names: string[] = [];
  return doc.schoolCalendars.filter((c) => {
    if (!names.includes(c.name)) names.push(c.name);
    return names.indexOf(c.name) < MAX_SCHOOL_CALENDARS;
  });
}
