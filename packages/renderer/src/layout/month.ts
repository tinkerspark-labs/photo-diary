import { buildMonthGrid } from '../calendarPages.js';
import type { PageContext } from '../context.js';
import { birthdayPhotosOn, dayItems, dayShading, eventLine } from '../dates/events.js';
import { MONTHS, formatShort, parseDate, type LocalDate } from '../dates/local.js';
import { measure, truncateToWidth, wrapText } from '../fonts/engine.js';
import type { DayContent, MonthContent } from '../model.js';
import type { Box } from '../print/geometry.js';
import { getSticker } from '../stickers/catalogue.js';
import { mix } from '../theme/color.js';
import { captionStyleOf, drawFramedPhoto } from './photo.js';
import { drawDayImage, type DaySlot, type DayThing } from './planner.js';
import { fillBox } from './primitives.js';

/** How many small pictures a day box holds (DD-33). */
export const MAX_MONTH_DAY_PICTURES = 2;
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Sizes in the layouts are for an A5 landscape page; an A4 page scales them by its safe width. */
const scaleOf = (pc: PageContext): number => pc.safe.w / 190;

function monthContent(pc: PageContext, month: number): MonthContent | undefined {
  return pc.doc.calendar?.months[month];
}

/**
 * The top page of a month's spread: the photo runs to the page edge on the three outer sides and stops at the
 * spine strip (DD-31, DD-33). The month name, and a caption if there is one, sit on a white plate inside the safe
 * box at the bottom, clear of the printer's blank edge and the staples.
 */
export function drawMonthPhoto(pc: PageContext, month: number): void {
  const name = MONTHS[month - 1];
  if (!name) throw new Error(`Month ${month} doesn't exist.`);
  const content = monthContent(pc, month);
  const S = pc.safe;
  const k = scaleOf(pc);
  drawFramedPhoto(pc, pc.edgeExtent, content?.photo, 'none', name, pc.printable);

  const { ink, muted } = pc.theme.colours;
  const headingRef = pc.theme.fonts.heading;
  const nameSize = 7 * k;
  const yearSize = 3.4 * k;
  const nameFace = pc.face(headingRef);
  const yearRef = { ...pc.theme.fonts.label, weight: 600 };
  const yearFace = pc.face(yearRef);
  const nameW = nameFace ? measure(nameFace, name, nameSize) : 0;
  const yearText = String(pc.doc.year);
  const yearW = yearFace ? measure(yearFace, yearText, yearSize, 0.3) : 0;

  const padX = 3 * k;
  const gap = 4 * k;
  const plateH = 10.5 * k;
  const cap = captionStyleOf(pc);
  const text = content?.caption?.trim();
  let shown: { text: string; width: number } | undefined;
  if (cap && text) {
    const face = pc.face(cap.ref);
    if (face) {
      const room = S.w * 0.6 - 2 * padX - nameW - yearW - 2 * gap;
      const cut =
        room < 8 * k
          ? { text: '', truncated: true }
          : truncateToWidth(face, cap.upper ? text.toUpperCase() : text, cap.size * k, room, {
              tracking: cap.tracking,
            });
      if (cut.truncated)
        pc.warn('caption-truncated', `${name}: the caption is too long, so the end is cut off`);
      if (cut.text)
        shown = {
          text: cut.text,
          width: measure(face, cut.text, cap.size * k, cap.tracking),
        };
    }
  }
  const plateW = Math.min(S.w, 2 * padX + nameW + gap + yearW + (shown ? gap + shown.width : 0));
  const plate: Box = { x: S.x, y: S.y + S.h - plateH, w: plateW, h: plateH };
  fillBox(pc.ctx, plate, '#ffffff', 1.4 * k);
  const base = plate.y + plateH - 3.2 * k;
  pc.text(headingRef, name, plate.x + padX, base, nameSize, ink);
  pc.text(yearRef, yearText, plate.x + padX + nameW + gap, base, yearSize, muted, {
    tracking: 0.3,
  });
  if (shown && cap)
    pc.text(
      cap.ref,
      shown.text,
      plate.x + padX + nameW + gap + yearW + gap,
      base,
      cap.size * k,
      ink,
      {
        tracking: cap.tracking,
      },
    );
}

/**
 * The bottom page of a month's spread: the month grid. Every day box has its number, then the day's events
 * (public holidays, birthdays, events, school terms) in the accent colour, then typed text in the entry font,
 * and up to two small pictures at the bottom right. Nothing is shrunk to fit: text is cut off with "…" and
 * reported (G-05). Everything stays inside the safe box (G-01).
 */
export function drawMonthGrid(pc: PageContext, month: number): void {
  const name = MONTHS[month - 1];
  if (!name) throw new Error(`Month ${month} doesn't exist.`);
  const calendar = pc.doc.calendar;
  const weekStart = calendar?.weekStart ?? 0;
  const grid = buildMonthGrid(pc.doc.year, month, weekStart);
  const content = monthContent(pc, month);
  const { ctx, theme } = pc;
  const { ink, muted, accent, line, panel } = theme.colours;
  const S = pc.safe;
  const k = scaleOf(pc);

  // Heading: the month and year, then the weekday names.
  const titleSize = 8 * k;
  pc.text(theme.fonts.heading, name, S.x, S.y + titleSize * 0.85, titleSize, ink);
  const titleFace = pc.face(theme.fonts.heading);
  const titleW = titleFace ? measure(titleFace, name, titleSize) : 0;
  pc.text(
    { ...theme.fonts.label, weight: 600 },
    String(pc.doc.year),
    S.x + titleW + 3 * k,
    S.y + titleSize * 0.85,
    3.6 * k,
    muted,
    { tracking: 0.3 },
  );
  const headH = titleSize + 3 * k;
  const dayHeadH = 5 * k;
  const gridTop = S.y + headH + dayHeadH;
  const gridBox: Box = { x: S.x, y: gridTop, w: S.w, h: S.y + S.h - gridTop };
  const rows = grid.rows.length;
  const cellW = gridBox.w / 7;
  const cellH = gridBox.h / rows;

  for (let c = 0; c < 7; c++) {
    const label = WEEKDAY_NAMES[(c + (weekStart === 0 ? 0 : 1)) % 7]!.toUpperCase();
    const face = pc.face(theme.fonts.label);
    const w = face ? measure(face, label, 2.7 * k, 0.4) : 0;
    pc.text(
      theme.fonts.label,
      label,
      gridBox.x + c * cellW + (cellW - w) / 2,
      S.y + headH + dayHeadH - 1.2 * k,
      2.7 * k,
      muted,
      { tracking: 0.4 },
    );
  }

  const weekendTint = theme.style.weekendTint === 'very-light';
  // Days of the neighbouring months: a plain light grey, different from every holiday and weekend tint.
  const outsideTint = mix('#ffffff', '#9aa0a6', 0.14);
  // The strip holds the number and the first line of events, so a holiday's name sits inside its tint.
  const stripH = Math.min(cellH * 0.55, 11.2 * k);
  const bodyFace = pc.face(theme.fonts.body);
  const entryFace = pc.face(theme.fonts.entry);

  grid.rows.forEach((row, r) => {
    row.forEach((date, c) => {
      const cell: Box = { x: gridBox.x + c * cellW, y: gridBox.y + r * cellH, w: cellW, h: cellH };
      // Fill first, then the border.
      if (date === null) {
        fillBox(ctx, cell, outsideTint);
      } else {
        const shading = dayShading(date, pc.events);
        const weekendCol = (c + (weekStart === 0 ? 0 : 1)) % 7;
        const isWeekend = weekendCol === 0 || weekendCol === 6;
        // A weekend tints the whole day box (when the look has one); a holiday marks only the strip with the number,
        // so the writing area stays white or very pale (G-06) and a holiday never looks like a blank neighbouring-month box.
        if (weekendTint && isWeekend) fillBox(ctx, cell, mix('#ffffff', panel, 0.6));
        if (shading.publicHoliday || shading.schoolHoliday)
          fillBox(ctx, { x: cell.x, y: cell.y, w: cell.w, h: Math.min(cell.h, stripH) }, panel);
      }
      ctx.save();
      ctx.strokeStyle = line;
      ctx.lineWidth = 0.2;
      ctx.strokeRect(cell.x, cell.y, cell.w, cell.h);
      ctx.restore();
      if (date !== null)
        drawDay(pc, date, cell, k, content?.days?.[parseDate(date).d], {
          accent,
          ink,
          bodyFace,
          entryFace,
        });
    });
  });
}

function drawDay(
  pc: PageContext,
  date: LocalDate,
  cell: Box,
  k: number,
  content: DayContent | undefined,
  s: {
    accent: string;
    ink: string;
    bodyFace: ReturnType<PageContext['face']>;
    entryFace: ReturnType<PageContext['face']>;
  },
): void {
  const { theme } = pc;
  const { d } = parseDate(date);
  const shading = dayShading(date, pc.events);
  const pad = 1.4 * k;
  const numSize = 4.6 * k;
  pc.text(
    theme.fonts.heading,
    String(d),
    cell.x + pad,
    cell.y + pad + numSize * 0.75,
    numSize,
    shading.publicHoliday ? s.accent : s.ink,
  );

  // Small pictures sit at the bottom right and the text beside them shortens: a birthday's own photo first,
  // then pictures added by hand, then built-in stickers, up to two (DD-33).
  const wanted: DayThing[] = [];
  const seen = new Set<string>();
  for (const p of birthdayPhotosOn(date, pc.events))
    if (!seen.has(p.imageId)) {
      wanted.push({ kind: 'image', image: p });
      seen.add(p.imageId);
    }
  for (const st of content?.stickers ?? [])
    if (!seen.has(st.imageId)) {
      wanted.push({ kind: 'image', image: st });
      seen.add(st.imageId);
    }
  for (const m of content?.marks ?? []) {
    if (getSticker(m.sticker)) wanted.push({ kind: 'sticker', mark: m });
    else
      pc.warn(
        'sticker-unknown',
        `${formatShort(date)}: a sticker is no longer in the set, so it is left out`,
      );
  }
  const size = Math.min(cell.w * 0.4, cell.h * 0.45, 11 * k);
  const slots: DaySlot[] = [];
  if (wanted.length) {
    if (size < 5) {
      pc.warn(
        'sticker-too-small',
        'A day is too small to fit a picture, so the picture is left out',
      );
    } else {
      if (wanted.length > MAX_MONTH_DAY_PICTURES)
        pc.warn(
          'sticker-too-small',
          `${formatShort(date)}: only ${MAX_MONTH_DAY_PICTURES} pictures fit in a day, so the others are left out`,
        );
      wanted.slice(0, MAX_MONTH_DAY_PICTURES).forEach((thing, i) =>
        slots.push({
          thing,
          box: {
            x: cell.x + cell.w - pad - (i + 1) * size - i * 1.2 * k,
            y: cell.y + cell.h - pad - size,
            w: size,
            h: size,
          },
        }),
      );
    }
  }
  const picLeft = slots.length ? Math.min(...slots.map((p) => p.box.x)) - 1.2 * k : Infinity;
  const picTop = slots.length ? Math.min(...slots.map((p) => p.box.y)) : Infinity;
  const textLeft = cell.x + pad;
  const fullW = cell.w - 2 * pad;
  // Beside the pictures the text gets the room to their left. When that is too narrow to read (two pictures in a
  // small box), the text stops above the pictures instead, so words are never drawn over a picture.
  const sideRoom = picLeft - textLeft;
  const narrow = slots.length > 0 && sideRoom < 9 * k;
  const roomAt = (y: number, h: number) => (y + h > picTop && !narrow ? sideRoom : fullW);

  // Events in the accent colour, then typed text in the entry font; both wrap and are cut off, never shrunk.
  const evSize = 2.5 * k;
  const evLine = evSize * 1.25;
  let y = cell.y + pad + numSize * 0.75 + 1.2 * k;
  const bottom = (narrow ? picTop - 0.6 * k : cell.y + cell.h) - (narrow ? 0 : pad);
  const events = eventLine(dayItems(date, pc.events));
  let usedEvent = 0;
  if (events && s.bodyFace) {
    const capacity = Math.floor((bottom - y) / evLine);
    const lines =
      capacity < 1
        ? { lines: [] as string[], truncated: true }
        : wrapText(s.bodyFace, events, evSize, (i) => roomAt(y + i * evLine, evLine), {
            maxLines: Math.min(capacity, 3),
          });
    if (lines.truncated)
      pc.warn(
        'event-truncated',
        `${formatShort(date)}: the events don't all fit, so the end is cut off`,
      );
    lines.lines.forEach((l, i) =>
      pc.text(theme.fonts.body, l, textLeft, y + i * evLine + evSize * 0.85, evSize, s.accent),
    );
    usedEvent = lines.lines.length;
  }
  y += usedEvent * evLine;
  const typed = content?.text?.trim();
  if (typed && s.entryFace) {
    const size2 = Math.max(2.4, theme.style.entrySizeMm * 0.62) * k;
    const lh = size2 * 1.3;
    const capacity = Math.floor((bottom - y) / lh);
    if (capacity > 0) {
      const wrapped = wrapText(s.entryFace, typed, size2, (i) => roomAt(y + i * lh, lh), {
        maxLines: capacity,
      });
      if (wrapped.truncated)
        pc.warn(
          'text-truncated',
          `${formatShort(date)}: the writing is too long for the space, so the end is cut off`,
        );
      wrapped.lines.forEach((l, i) =>
        pc.text(
          theme.fonts.entry,
          l,
          textLeft,
          y + i * lh + size2 * 0.9,
          size2,
          theme.colours.entry,
        ),
      );
    } else {
      pc.warn(
        'text-truncated',
        `${formatShort(date)}: the writing is too long for the space, so it is left out`,
      );
    }
  }
  for (const slot of slots) drawDayImage(pc, slot, formatShort(date));
}
