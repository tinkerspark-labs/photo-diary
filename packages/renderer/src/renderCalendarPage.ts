import type { Assets } from './assets.js';
import type { CalendarPageRef } from './calendarPages.js';
import { PageContext, type RenderOptions, type RenderReport } from './context.js';
import { birthdayDate } from './dates/events.js';
import { daysInMonth, formatDate } from './dates/local.js';
import { drawBack } from './layout/back.js';
import { drawCover } from './layout/cover.js';
import { drawGuides } from './layout/guides.js';
import { drawMonthGrid, drawMonthPhoto } from './layout/month.js';
import { drawNotes } from './layout/notes.js';
import { fontOverridesOf, type DiaryDoc } from './model.js';
import { pageBoxes, type PageBoxes, type Side } from './print/geometry.js';
import type { PrintProfile } from './print/profiles.js';
import { limitCalendars } from './renderPage.js';
import { applyFontOverrides } from './theme/types.js';

/** The page boxes of a calendar page: landscape on the calendar's paper, spine across the middle (DD-33). One answer for the canvas size and the drawing. */
export function calendarPageBoxes(
  profile: PrintProfile,
  doc: Pick<DiaryDoc, 'calendar'>,
  side: Side,
): PageBoxes {
  if (!doc.calendar) throw new Error('This diary is not a wall calendar.');
  return pageBoxes(profile, 'landscape', side, { paper: doc.calendar.paper, spine: 'horizontal' });
}

/** Images a calendar page needs, so an export can decode only those and release them afterwards. */
export function calendarPageImageIds(page: CalendarPageRef, doc: DiaryDoc): string[] {
  const k = page.page;
  const ids: string[] = [];
  if (k.kind === 'month-photo') {
    const p = doc.calendar?.months[k.month]?.photo;
    if (p) ids.push(p.imageId);
  } else if (k.kind === 'month-grid') {
    for (const day of Object.values(doc.calendar?.months[k.month]?.days ?? {}))
      for (const s of day?.stickers ?? []) ids.push(s.imageId);
    if (doc.settings.showBirthdayPhotos !== false) {
      const last = daysInMonth(doc.year, k.month);
      for (let d = 1; d <= last; d++) {
        const date = formatDate({ y: doc.year, m: k.month, d });
        for (const b of doc.birthdays)
          if (b.photo && birthdayDate(b, doc.year) === date) ids.push(b.photo.imageId);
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
 * Draws one page of a wall calendar (DD-33), the same way `renderPage` draws a diary page: one renderer in the
 * browser and on the server (DD-08). The page is landscape on the calendar's paper with its spine across the
 * middle of the open spread, so a verso (the top page) is bound along its bottom edge and a recto (the bottom
 * page) along its top edge. `opts.side` is taken from the page.
 */
export function renderCalendarPage(
  ctx: CanvasRenderingContext2D,
  page: CalendarPageRef,
  doc: DiaryDoc,
  assets: Assets,
  opts: Omit<RenderOptions, 'side'>,
  /** Draw the page at this offset (mm) on a bigger canvas, clipped to the page: how two pages share a printed sheet. */
  place?: { x: number; y: number },
): RenderReport {
  if (!doc.calendar) throw new Error('This diary is not a wall calendar.');
  const full: RenderOptions = { ...opts, side: page.side };
  const boxes = calendarPageBoxes(opts.profile, doc, page.side);
  const theme = applyFontOverrides(doc.theme, fontOverridesOf(doc));
  const pc = new PageContext(
    ctx,
    doc,
    theme,
    boxes,
    full,
    assets,
    {
      birthdays: doc.birthdays,
      events: doc.events,
      settings: doc.settings,
      schoolCalendars: limitCalendars(doc),
    },
    [],
  );
  ctx.save();
  try {
    ctx.scale(opts.pxPerMm, opts.pxPerMm);
    if (place) {
      ctx.translate(place.x, place.y);
      ctx.beginPath();
      ctx.rect(0, 0, boxes.media.w, boxes.media.h);
      ctx.clip();
    }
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
      case 'notes':
        drawNotes(pc);
        break;
      case 'month-photo':
        drawMonthPhoto(pc, k.month);
        break;
      case 'month-grid':
        drawMonthGrid(pc, k.month);
        break;
    }
    // Preview-only overlays are never drawn into an export (G-02).
    if (opts.mode === 'preview' && opts.guides) drawGuides(pc);
  } finally {
    ctx.restore();
  }
  return { warnings: pc.warnings, missingFonts: [...assets.fonts.missing] };
}
