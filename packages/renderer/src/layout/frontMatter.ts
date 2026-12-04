import { diarySpan } from '../calendar.js';
import type { PageContext } from '../context.js';
import { birthdayDate, birthdayText, isTintedSchoolHoliday } from '../dates/events.js';
import { holidaysOn } from '../dates/holidays.js';
import { MONTHS, daysInMonth, formatDate, parseDate, weekdayIndex } from '../dates/local.js';
import { truncateToWidth } from '../fonts/engine.js';
import { drawOrnament } from '../ornaments.js';
import type { Box } from '../print/geometry.js';
import { drawWritingArea } from './notes.js';
import { fillBox, lineWidthMm, strokeRule } from './primitives.js';

const FIELD_SPACING_MM = 10;

/** A centred heading over `area` (the whole safe box unless a narrower area is given). */
function pageTitle(
  pc: PageContext,
  text: string,
  y: number,
  size = 7.2,
  area: Box = pc.safe,
): number {
  pc.text(
    pc.theme.fonts.heading,
    text,
    area.x + area.w / 2,
    y + size * 0.85,
    size,
    pc.theme.colours.ink,
    {
      align: 'center',
      clamp: { minX: area.x, maxX: area.x + area.w },
    },
  );
  return y + size * 1.3;
}

/** A labelled writing line, with any known value written on it in the entry font. */
function field(
  pc: PageContext,
  area: Box,
  y: number,
  label: string,
  value: string,
  spacing: number,
): void {
  const { muted, ink, line } = pc.theme.colours;
  pc.text(
    { ...pc.theme.fonts.label, weight: 600 },
    label.toUpperCase(),
    area.x,
    y + 3,
    2.7,
    muted,
    { tracking: 0.35 },
  );
  strokeRule(
    pc.ctx,
    'solid',
    area.x,
    area.x + area.w,
    y + spacing,
    line,
    lineWidthMm(pc.theme.style.lineWeight),
  );
  if (value) {
    const face = pc.face(pc.theme.fonts.entry);
    const cut = face
      ? truncateToWidth(face, value, pc.theme.style.entrySizeMm, area.w)
      : { text: value, truncated: false };
    if (cut.truncated)
      pc.warn(
        'text-truncated',
        `"${label}" on the "belongs to" page is too long, so the end is cut off`,
      );
    pc.text(
      pc.theme.fonts.entry,
      cut.text,
      area.x,
      y + spacing - 1.2,
      pc.theme.style.entrySizeMm,
      ink,
    );
  }
}

/** "This diary belongs to" with name, phone, address and a key-contacts list. Returns the bottom y used. */
function drawBelongsBlock(
  pc: PageContext,
  area: Box,
  compact: boolean,
  limitFraction?: number,
): number {
  const { frontMatter } = pc.doc.settings;
  const spacing = compact ? 8.6 : FIELD_SPACING_MM;
  let y = area.y;
  y = pageTitle(pc, 'This diary belongs to', y, compact ? 6 : 7.4, area);
  y += compact ? 1 : 2;
  field(pc, area, y, 'Name', frontMatter.owner, spacing);
  y += spacing + (compact ? 2 : 3);
  field(pc, area, y, 'Phone', frontMatter.phone, spacing);
  y += spacing + (compact ? 2 : 3);
  const gap = compact ? 1 : 2;
  const wanted = Math.max(compact ? 2 : 3, frontMatter.address.length);
  // Leave room for what comes next (key contacts, or the birthdays), however long the address is.
  const limit = area.y + area.h * (limitFraction ?? (compact ? 0.55 : 0.5));
  const fit = Math.max(1, Math.floor((limit - y) / (spacing + gap)));
  if (wanted > fit && frontMatter.address.length > fit) {
    pc.warn(
      'text-truncated',
      `The address has room for ${fit} lines, not ${frontMatter.address.length}, so the end is left off`,
    );
  }
  for (let i = 0; i < Math.min(wanted, fit); i++) {
    field(pc, area, y, i === 0 ? 'Address' : '', frontMatter.address[i] ?? '', spacing);
    y += spacing + gap;
  }
  return y;
}

/** The room the notes area needs under the key contacts: its heading and at least four lines. */
const NOTES_MIN_MM = 9 + 4 * 6;

/**
 * "Key contacts" lines, then a Notes area that takes whatever room is left, down to the bottom of
 * the area. The contacts never squeeze the notes below four lines.
 */
function drawContactsAndNotes(pc: PageContext, area: Box): void {
  const { ink, line, muted } = pc.theme.colours;
  const w = lineWidthMm(pc.theme.style.lineWeight);
  pc.text(pc.theme.fonts.heading, 'Key contacts', area.x, area.y + 5, 5.4, ink);
  const rowsTop = area.y + 9;
  const want = pc.doc.settings.frontMatter.contactLines;
  const fit = Math.max(
    0,
    Math.floor((area.y + area.h - rowsTop - 4 - NOTES_MIN_MM) / FIELD_SPACING_MM),
  );
  const rows = Math.min(want, fit);
  if (want > fit)
    pc.warn('text-truncated', `The key contacts list has room for ${fit} lines, not ${want}`);
  const split = area.w * 0.62;
  for (let i = 0; i < rows; i++) {
    const rule = rowsTop + (i + 1) * FIELD_SPACING_MM;
    strokeRule(pc.ctx, 'solid', area.x, area.x + split - 3, rule, line, w);
    strokeRule(pc.ctx, 'solid', area.x + split, area.x + area.w, rule, line, w);
    if (i === 0) {
      pc.text({ ...pc.theme.fonts.label, weight: 600 }, 'WHO', area.x, rowsTop + 3.4, 2.5, muted, {
        tracking: 0.35,
      });
      pc.text(
        { ...pc.theme.fonts.label, weight: 600 },
        'PHONE',
        area.x + split,
        rowsTop + 3.4,
        2.5,
        muted,
        { tracking: 0.35 },
      );
    }
  }
  const notesTop = rowsTop + rows * FIELD_SPACING_MM + 4;
  pc.text(pc.theme.fonts.heading, 'Notes', area.x, notesTop + 5, 5.4, ink);
  drawWritingArea(pc, { x: area.x, y: notesTop + 9, w: area.w, h: area.y + area.h - notesTop - 9 });
}

export function drawBelongs(pc: PageContext): void {
  const S = pc.safe;
  const { accent } = pc.theme.colours;
  if (pc.doc.orientation === 'landscape') {
    // Wide page: "belongs to" on the left, contacts and notes filling the right.
    const gap = 8;
    const left: Box = { x: S.x, y: S.y, w: S.w * 0.46, h: S.h };
    const right: Box = { x: S.x + left.w + gap, y: S.y, w: S.w - left.w - gap, h: S.h };
    drawBelongsBlock(pc, left, false, 0.92);
    drawContactsAndNotes(pc, right);
    return;
  }
  const y = drawBelongsBlock(pc, S, false) + 4;
  drawOrnament(
    pc.ctx,
    pc.theme.style.ornament,
    { x: S.x + S.w / 2 - 14, y: y - 3, w: 28, h: 5 },
    accent,
  );
  const top = y + 8;
  drawContactsAndNotes(pc, { x: S.x, y: top, w: S.w, h: S.y + S.h - top });
}

interface MonthEntry {
  day: number;
  text: string;
}

/** The diary's twelve months in order, each with its own calendar year. */
export function diaryMonths(pc: PageContext): { year: number; month: number }[] {
  const { first } = diarySpan(pc.doc.year, pc.doc.startMonth);
  const start = parseDate(first);
  return Array.from({ length: 12 }, (_, i) => {
    const m0 = start.m - 1 + i;
    return { year: start.y + Math.floor(m0 / 12), month: (m0 % 12) + 1 };
  });
}

function monthEntries(pc: PageContext, year: number, month: number): MonthEntry[] {
  const out: MonthEntry[] = [];
  for (const b of pc.doc.birthdays) {
    const date = birthdayDate(b, year);
    if (date && parseDate(date).m === month)
      out.push({ day: parseDate(date).d, text: birthdayText(b, year) });
  }
  for (const e of pc.doc.events) {
    const d = parseDate(e.date);
    if (d.y === year && d.m === month) out.push({ day: d.d, text: e.text });
  }
  return out.sort((a, b) => a.day - b.day || a.text.localeCompare(b.text));
}

/** Twelve month blocks of birthdays and key dates, generated from the birthday list and events. */
function drawMonthBlocks(
  pc: PageContext,
  area: Box,
  cols: number,
  rows: number,
  size: number,
): void {
  const { ink, muted, accent, line } = pc.theme.colours;
  const gapX = 5;
  const gapY = 3;
  const w = (area.w - (cols - 1) * gapX) / cols;
  const h = (area.h - (rows - 1) * gapY) / rows;
  const lead = size * 1.3;
  diaryMonths(pc).forEach(({ year, month }, i) => {
    const box: Box = {
      x: area.x + (i % cols) * (w + gapX),
      y: area.y + Math.floor(i / cols) * (h + gapY),
      w,
      h,
    };
    pc.text(pc.theme.fonts.heading, MONTHS[month - 1]!, box.x, box.y + 4.4, 4.4, accent);
    strokeRule(pc.ctx, 'solid', box.x, box.x + box.w, box.y + 6.2, line, 0.2);
    const capacity = Math.max(1, Math.floor((box.h - 8) / lead));
    const entries = monthEntries(pc, year, month);
    const shown = entries.length > capacity ? entries.slice(0, capacity - 1) : entries;
    if (entries.length > capacity) {
      pc.warn(
        'text-truncated',
        `${MONTHS[month - 1]}: there are more birthdays and dates than fit, so some are left off`,
      );
    }
    const face = pc.face(pc.theme.fonts.body);
    shown.forEach((e, k) => {
      const y = box.y + 8 + size + k * lead - 0.6;
      pc.text({ ...pc.theme.fonts.label, weight: 600 }, String(e.day), box.x, y, size, ink);
      const room = box.w - size * 2.3;
      const cut = face
        ? truncateToWidth(face, e.text, size, room)
        : { text: e.text, truncated: false };
      if (cut.truncated)
        pc.warn(
          'text-truncated',
          `${MONTHS[month - 1]} ${e.day}: the entry is too long, so the end is cut off`,
        );
      pc.text(pc.theme.fonts.body, cut.text, box.x + size * 2.3, y, size, ink);
    });
    if (entries.length > capacity) {
      pc.text(
        pc.theme.fonts.body,
        `+ ${entries.length - capacity + 1} more…`,
        box.x,
        box.y + 8 + size + (capacity - 1) * lead - 0.6,
        size,
        muted,
      );
    }
  });
}

export function drawBirthdays(pc: PageContext): void {
  const S = pc.safe;
  const top = pageTitle(pc, 'Birthdays and key dates', S.y, 7.2) + 3;
  const landscape = pc.doc.orientation === 'landscape';
  drawMonthBlocks(
    pc,
    { x: S.x, y: top, w: S.w, h: S.y + S.h - top },
    landscape ? 3 : 2,
    landscape ? 4 : 6,
    3.4,
  );
}

/** Separate-cover mode: "belongs to" and the birthdays share the first inside page. */
export function drawBelongsBirthdays(pc: PageContext): void {
  const S = pc.safe;
  const landscape = pc.doc.orientation === 'landscape';
  if (landscape) {
    const left: Box = { x: S.x, y: S.y, w: S.w * 0.36, h: S.h };
    const right: Box = { x: S.x + S.w * 0.36 + 6, y: S.y, w: S.w * 0.64 - 6, h: S.h };
    drawBelongsBlock(pc, left, true);
    drawMonthBlocks(pc, right, 2, 6, 2.9);
    return;
  }
  const bottom = drawBelongsBlock(pc, S, true);
  const top = bottom + 3;
  pc.text(
    pc.theme.fonts.heading,
    'Birthdays and key dates',
    S.x,
    top + 5,
    5.2,
    pc.theme.colours.ink,
  );
  const areaTop = top + 8;
  drawMonthBlocks(pc, { x: S.x, y: areaTop, w: S.w, h: S.y + S.h - areaTop }, 3, 4, 2.9);
}

/** The year at a glance: six mini months per page. Holidays in the accent colour, school holidays shaded. */
export function drawYearGlance(pc: PageContext, half: 0 | 1): void {
  const S = pc.safe;
  const { ink, muted, accent, panel, line } = pc.theme.colours;
  const landscape = pc.doc.orientation === 'landscape';
  const cols = landscape ? 3 : 2;
  const rows = landscape ? 2 : 3;
  const months = diaryMonths(pc).slice(half * 6, half * 6 + 6);

  const first = months[0]!;
  const last = months[5]!;
  const range = first.year === last.year ? String(first.year) : `${first.year} – ${last.year}`;
  pc.text(pc.theme.fonts.heading, 'Year at a glance', S.x, S.y + 6.4, 6.2, ink);
  pc.text({ ...pc.theme.fonts.label, weight: 600 }, range, S.x + S.w, S.y + 6.4, 3.8, muted, {
    align: 'right',
    tracking: 0.4,
  });
  const top = S.y + 11;
  const gapX = 6;
  const gapY = 3;
  const w = (S.w - (cols - 1) * gapX) / cols;
  const h = (S.y + S.h - top - (rows - 1) * gapY) / rows;
  const cw = w / 7;

  months.forEach(({ year, month }, i) => {
    const box: Box = {
      x: S.x + (i % cols) * (w + gapX),
      y: top + Math.floor(i / cols) * (h + gapY),
      w,
      h,
    };
    pc.text(pc.theme.fonts.heading, `${MONTHS[month - 1]}`, box.x, box.y + 4.6, 4.6, accent);
    pc.text(pc.theme.fonts.body, String(year), box.x + box.w, box.y + 4.6, 3, muted, {
      align: 'right',
    });
    const headY = box.y + 9;
    'MTWTFSS'
      .split('')
      .forEach((d, c) =>
        pc.text(
          { ...pc.theme.fonts.label, weight: 600 },
          d,
          box.x + cw * c + cw / 2,
          headY,
          2.6,
          muted,
          { align: 'center' },
        ),
      );
    strokeRule(pc.ctx, 'solid', box.x, box.x + box.w, headY + 1.1, line, 0.15);
    const lead = Math.min((box.h - 12) / 6, 6.8);
    const lead0 = weekdayIndex(formatDate({ y: year, m: month, d: 1 }));
    for (let d = 1; d <= daysInMonth(year, month); d++) {
      const slot = lead0 + d - 1;
      const col = slot % 7;
      const row = Math.floor(slot / 7);
      const date = formatDate({ y: year, m: month, d });
      const cx = box.x + cw * col + cw / 2;
      const cellTop = headY + 2.2 + row * lead;
      if (isTintedSchoolHoliday(date, pc.events))
        fillBox(pc.ctx, { x: box.x + cw * col, y: cellTop, w: cw, h: lead }, panel);
      const holiday =
        pc.doc.settings.showPublicHolidays &&
        holidaysOn(date, pc.doc.settings.hiddenHolidays).length > 0;
      const ref = holiday ? { ...pc.theme.fonts.label, weight: 700 } : pc.theme.fonts.body;
      pc.text(
        ref,
        String(d),
        cx,
        cellTop + lead * 0.72,
        2.9,
        holiday ? accent : col >= 5 ? muted : ink,
        { align: 'center' },
      );
    }
  });
}
