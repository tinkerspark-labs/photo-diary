import { weekMonthLabel, weekRangeLabel, type Week } from '../calendar.js';
import { birthdayPhotosOn, dayItems, dayShading, eventLine } from '../dates/events.js';
import { dayName, formatShort, parseDate } from '../dates/local.js';
import { inkExtent, measure, truncateToWidth, wrapText } from '../fonts/engine.js';
import type { PageContext } from '../context.js';
import type { DayContent, DayImage, DayMark, PlannerLayout } from '../model.js';
import { getSticker } from '../stickers/catalogue.js';
import { drawStickerShapes, tintColour } from '../stickers/draw.js';
import { drawOrnament } from '../ornaments.js';
import { pageBoxes, type Box, type Orientation } from '../print/geometry.js';
import type { PrintProfile } from '../print/profiles.js';
import { mix } from '../theme/color.js';
import type { DayLabelStyle, ThemeStyle } from '../theme/types.js';
import {
  dotRow,
  fillBox,
  lineWidthMm,
  roundedRectPath,
  strokeBox,
  strokeRule,
} from './primitives.js';
import { fillCrop } from './photo.js';

/** The header is at most 14 mm . */
export const HEADER_MM = 14;
/** G-04: at least 3 free writing lines per day (not counting the label line), 6 mm apart. */
export const MIN_FREE_LINES = 3;
export const MIN_SPACING_MM = 6;
const BOX_GAP_MM = 0.8;
const TWO_COLUMN_GAP_MM = 8;
/** Space between Saturday and Sunday when they share a row (portrait, `weekendTogether`). */
const WEEKEND_GAP_MM = 6;
const SEVEN_COLUMN_GAP_MM = 2.5;
const STICKER_MAX_MM = 14;
/** The strip a left-column or stacked day label takes at the left of the block. */
const LEFT_COLUMN_MM = 13;
const STACKED_MM = 10.5;
const BASELINE_LIFT_MM = 1.0;
/** Clear space between the last line of typed text (descenders included) and the day divider. */
const DIVIDER_CLEAR_MM = 1.0;

export type PlannerShape = 'portrait' | 'portrait-weekend' | 'two-column' | 'seven-column';

/**
 * `weekendTogether` (portrait only) puts Saturday and Sunday side by side in the last row, so the five weekdays
 * and that row are six equal rows instead of seven. Landscape ignores it: its own two-column layout already
 * groups the days.
 */
export const plannerShape = (
  orientation: Orientation,
  layout: PlannerLayout,
  weekendTogether = false,
): PlannerShape =>
  orientation === 'portrait' ? (weekendTogether ? 'portrait-weekend' : 'portrait') : layout;

export interface DayBlockSpec {
  /** 0 = Monday … 6 = Sunday, or null for the "Notes / This week" block in two-column. */
  day: number | null;
  box: Box;
}

/** 7 equal day blocks under the header (DD-12), plus an equal Notes block in two-column. */
export function plannerBlocks(
  safe: Box,
  shape: PlannerShape,
): { header: Box; blocks: DayBlockSpec[] } {
  const header: Box = { x: safe.x, y: safe.y, w: safe.w, h: HEADER_MM };
  const body: Box = { x: safe.x, y: safe.y + HEADER_MM, w: safe.w, h: safe.h - HEADER_MM };
  const blocks: DayBlockSpec[] = [];
  if (shape === 'portrait') {
    const h = body.h / 7;
    for (let i = 0; i < 7; i++)
      blocks.push({ day: i, box: { x: body.x, y: body.y + i * h, w: body.w, h } });
  } else if (shape === 'portrait-weekend') {
    // Six equal rows: Monday to Friday full width, then Saturday and Sunday sharing the last row.
    const h = body.h / 6;
    for (let i = 0; i < 5; i++)
      blocks.push({ day: i, box: { x: body.x, y: body.y + i * h, w: body.w, h } });
    const w = (body.w - WEEKEND_GAP_MM) / 2;
    for (let i = 5; i < 7; i++)
      blocks.push({
        day: i,
        box: { x: body.x + (i - 5) * (w + WEEKEND_GAP_MM), y: body.y + 5 * h, w, h },
      });
  } else if (shape === 'two-column') {
    const w = (body.w - TWO_COLUMN_GAP_MM) / 2;
    const h = body.h / 4;
    for (let i = 0; i < 8; i++) {
      const col = i < 4 ? 0 : 1;
      blocks.push({
        day: i < 7 ? i : null,
        box: { x: body.x + col * (w + TWO_COLUMN_GAP_MM), y: body.y + (i % 4) * h, w, h },
      });
    }
  } else {
    const w = (body.w - 6 * SEVEN_COLUMN_GAP_MM) / 7;
    for (let i = 0; i < 7; i++) {
      blocks.push({
        day: i,
        box: { x: body.x + i * (w + SEVEN_COLUMN_GAP_MM), y: body.y, w, h: body.h },
      });
    }
  }
  return { header, blocks };
}

export interface RowMetrics {
  /** Writing rows in a block, the label row included. */
  rows: number;
  /** Actual spacing in mm: the minimum, stretched so the rows fill the block exactly. */
  spacing: number;
  /** Free writing lines: the rows after the label row. */
  freeLines: number;
}

/** rows = floor(height / minimum spacing), then the spacing stretches to fill the block. */
export function rowMetrics(blockH: number, minSpacing: number, boxed: boolean): RowMetrics {
  const innerH = blockH - (boxed ? BOX_GAP_MM : 0);
  const rows = Math.max(1, Math.floor(innerH / minSpacing + 1e-9));
  return { rows, spacing: innerH / rows, freeLines: rows - 1 };
}

const isBoxed = (s: ThemeStyle) => s.dayDividers === 'boxed' || s.dayDividers === 'rounded';

export interface PlannerMetrics extends RowMetrics {
  shape: PlannerShape;
  blockW: number;
  blockH: number;
  blocksPerPage: number;
}

/** Lines per day for a theme in an orientation and layout. validate.ts and the planner share this. */
export function plannerMetrics(
  profile: PrintProfile,
  orientation: Orientation,
  layout: PlannerLayout,
  style: ThemeStyle,
  weekendTogether = false,
): PlannerMetrics {
  const shape = plannerShape(orientation, layout, weekendTogether);
  const safe = pageBoxes(profile, orientation, 'recto').safe;
  const { blocks } = plannerBlocks(safe, shape);
  const b = blocks[0]!.box;
  return {
    shape,
    blockW: b.w,
    blockH: b.h,
    blocksPerPage: blocks.length,
    ...rowMetrics(b.h, style.lineSpacingMm, isBoxed(style)),
  };
}

export function drawPlanner(pc: PageContext, weekNumber: number): void {
  const week = pc.weeks[weekNumber - 1];
  if (!week) throw new Error(`Week ${weekNumber} doesn't exist in this diary.`);
  const shape = plannerShape(
    pc.doc.orientation,
    pc.doc.settings.plannerLayout,
    pc.doc.settings.weekendTogether,
  );
  const { header, blocks } = plannerBlocks(pc.safe, shape);
  drawHeader(pc, header, week);
  for (const spec of blocks) drawDayBlock(pc, spec, shape, week);
}

// ---------------------------------------------------------------- header

function drawHeader(pc: PageContext, h: Box, week: Week): void {
  const { theme } = pc;
  const { ink, muted, accent } = theme.colours;
  const f = theme.fonts;
  const weekText = `Week ${week.n}`;
  const month = weekMonthLabel(week);
  const range = weekRangeLabel(week);
  const ctx = pc.ctx;
  const right = h.x + h.w;
  const rule = (y: number, colour = ink, w = 0.3, gap?: { cx: number; half: number }) => {
    ctx.save();
    ctx.strokeStyle = colour;
    ctx.lineWidth = w;
    ctx.beginPath();
    if (gap) {
      ctx.moveTo(h.x, y);
      ctx.lineTo(gap.cx - gap.half, y);
      ctx.moveTo(gap.cx + gap.half, y);
      ctx.lineTo(right, y);
    } else {
      ctx.moveTo(h.x, y);
      ctx.lineTo(right, y);
    }
    ctx.stroke();
    ctx.restore();
  };

  switch (theme.style.headerStyle) {
    case 'centred': {
      const cx = h.x + h.w / 2;
      pc.text(f.heading, month, cx, h.y + 5.4, 5.4, ink, { align: 'center' });
      pc.text(f.label, `${weekText}  ·  ${range}`, cx, h.y + 9.2, 3.2, muted, {
        align: 'center',
        tracking: 0.25,
      });
      const hasOrn = theme.style.ornament !== 'none';
      rule(h.y + 12.4, theme.colours.line, 0.25, hasOrn ? { cx, half: 13 } : undefined);
      if (hasOrn)
        drawOrnament(ctx, theme.style.ornament, { x: cx - 12, y: h.y + 10.9, w: 24, h: 3 }, accent);
      break;
    }
    case 'minimal': {
      const num = String(week.n);
      const w = pc.text(f.heading, num, h.x, h.y + 10.4, 10.5, accent);
      const x = h.x + w + 4;
      pc.text(f.label, month, x, h.y + 5.6, 4.2, ink);
      pc.text(f.body, `Week ${week.n}  ·  ${range}`, x, h.y + 10.2, 3.4, muted);
      rule(h.y + 12.4, ink, 0.2);
      break;
    }
    case 'banner': {
      fillBox(ctx, { x: h.x, y: h.y, w: h.w, h: 11 }, accent);
      pc.text(f.heading, weekText, h.x + 3, h.y + 7.6, 6, '#ffffff');
      pc.text(f.label, month, right - 3, h.y + 4.9, 3.8, '#ffffff', { align: 'right' });
      pc.text(f.body, range, right - 3, h.y + 9.1, 3.4, '#ffffff', { align: 'right' });
      break;
    }
    case 'big-month': {
      pc.text(f.heading, month, h.x, h.y + 8.6, 8.6, ink);
      pc.text(f.label, weekText, right, h.y + 5.0, 4.2, accent, { align: 'right' });
      pc.text(f.body, range, right, h.y + 9.4, 3.4, muted, { align: 'right' });
      rule(h.y + 12.4, ink, 0.3);
      break;
    }
    case 'classic':
    default: {
      pc.text(f.heading, weekText, h.x, h.y + 8.2, 7.2, ink);
      pc.text(f.label, month, right, h.y + 5.0, 3.9, ink, { align: 'right' });
      pc.text(f.body, range, right, h.y + 9.4, 3.4, muted, { align: 'right' });
      rule(h.y + 12.2, ink, 0.3);
      if (theme.style.ornament !== 'none') {
        drawOrnament(
          ctx,
          theme.style.ornament,
          { x: h.x + h.w / 2 - 12, y: h.y + 3, w: 24, h: 4 },
          accent,
        );
      }
    }
  }
}

// ---------------------------------------------------------------- day blocks

/** What a day can hold at the bottom right: one of her pictures, or a built-in sticker. */
export type DayThing = { kind: 'image'; image: DayImage } | { kind: 'sticker'; mark: DayMark };
export interface DaySlot {
  thing: DayThing;
  box: Box;
}

function drawDayBlock(pc: PageContext, spec: DayBlockSpec, shape: PlannerShape, week: Week): void {
  const { theme, ctx } = pc;
  const style = theme.style;
  const { ink, muted, accent, line, panel } = theme.colours;
  const boxed = isBoxed(style);
  const rounded = style.dayDividers === 'rounded';
  const inner: Box = boxed
    ? { x: spec.box.x, y: spec.box.y + BOX_GAP_MM / 2, w: spec.box.w, h: spec.box.h - BOX_GAP_MM }
    : spec.box;
  const { rows, spacing } = rowMetrics(spec.box.h, style.lineSpacingMm, boxed);
  const ruleY = (k: number) => inner.y + (k + 1) * spacing;
  const right = inner.x + inner.w;
  const padX = rounded ? 3.6 : boxed ? 2.4 : 0;
  const seven = shape === 'seven-column';

  const date = spec.day === null ? null : week.days[spec.day]!;
  // The narrow seven-column days and the Notes block always use the plain label; the others follow the theme.
  const labelStyle: DayLabelStyle = date === null || seven ? 'inline' : style.dayLabel;
  // Left-column and stacked labels take a strip at the left, so the writing on those rows starts after it.
  const indentMm =
    labelStyle === 'left-column' ? LEFT_COLUMN_MM : labelStyle === 'stacked' ? STACKED_MM : 0;
  const indentRows =
    labelStyle === 'left-column' ? rows : labelStyle === 'stacked' ? Math.min(2, rows) : 0;
  const indent = (k: number) => (k < indentRows ? indentMm : 0);
  // One colour for the day's number or tab: the accent, or that weekday's own colour (per-day themes).
  const dayColour =
    style.dayColours === 'per-day' && spec.day !== null
      ? (theme.colours.days?.[spec.day] ?? accent)
      : accent;
  const content: DayContent | undefined =
    spec.day === null ? undefined : pc.doc.weeks[week.n]?.days?.[spec.day];

  // Tints go under everything: weekend blocks, and the label row of holidays. Every public holiday
  // and school holiday is shaded the same way; public holidays also get an accent-coloured label.
  const weekend = spec.day !== null && spec.day >= 5;
  const shading = date ? dayShading(date, pc.events) : undefined;
  const publicHoliday = shading?.publicHoliday ?? false;
  const holiday = publicHoliday || (shading?.schoolHoliday ?? false);
  if ((weekend && style.weekendTint === 'very-light') || holiday) {
    ctx.save();
    roundedRectPath(ctx, inner, rounded ? 2.5 : 0);
    ctx.clip();
    if (weekend && style.weekendTint === 'very-light')
      fillBox(ctx, inner, mix('#ffffff', panel, 0.6));
    if (holiday) fillBox(ctx, { x: inner.x, y: inner.y, w: inner.w, h: spacing }, panel);
    ctx.restore();
  }

  // Small pictures sit at the bottom right of the block and the lines shorten around them: photos
  // attached to a birthday on this date first, then any she added by hand.
  const wanted: DayThing[] = [];
  const seen = new Set<string>();
  for (const p of date ? birthdayPhotosOn(date, pc.events) : []) {
    if (!seen.has(p.imageId)) {
      wanted.push({ kind: 'image', image: p });
      seen.add(p.imageId);
    }
  }
  for (const s of content?.stickers ?? []) {
    if (!seen.has(s.imageId)) {
      wanted.push({ kind: 'image', image: s });
      seen.add(s.imageId);
    }
  }
  for (const m of content?.marks ?? []) {
    // A sticker that is no longer in the set takes no room; it is reported on its own.
    if (getSticker(m.sticker)) wanted.push({ kind: 'sticker', mark: m });
    else
      pc.warn(
        'sticker-unknown',
        `${date ? formatShort(date) : 'A day'}: a sticker is no longer in the set, so it is left out`,
      );
  }
  const stickers = layoutDayImages(pc, wanted, inner, rows, spacing);
  const stickerLeft = stickers.length ? Math.min(...stickers.map((s) => s.box.x)) - 2 : right;
  const limitFor = (k: number): number => {
    if (k < 1 || stickers.length === 0) return right - padX;
    const band = { top: ruleY(k) - spacing, bottom: ruleY(k) };
    const hit = stickers.some((s) => s.box.y < band.bottom && s.box.y + s.box.h > band.top);
    return hit ? stickerLeft : right - padX;
  };

  // Writing rules. The last rule is the day divider.
  const lineW = lineWidthMm(style.lineWeight);
  const dividerColour = mix(line, ink, 0.35);
  for (let k = 0; k < rows; k++) {
    const last = k === rows - 1;
    if (last && style.dayDividers === 'rule') continue; // drawn below, heavier
    if (last && boxed) continue; // the box's bottom edge is the line
    if (style.writingArea === 'dot-grid') {
      dotRow(ctx, inner.x + padX + indent(k), limitFor(k), ruleY(k) - 0.2, spacing, line);
    } else {
      strokeRule(
        ctx,
        style.writingArea,
        inner.x + padX + indent(k),
        limitFor(k),
        ruleY(k),
        line,
        lineW,
      );
    }
  }
  if (style.dayDividers === 'rule') {
    // Inset by half the stroke so the divider never spills outside the block (G-01).
    const w = 0.28;
    ctx.save();
    ctx.strokeStyle = dividerColour;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(inner.x, inner.y + inner.h - w / 2);
    ctx.lineTo(right, inner.y + inner.h - w / 2);
    ctx.stroke();
    ctx.restore();
  }
  if (boxed) strokeBox(ctx, inner, dividerColour, 0.25, rounded ? 2.5 : 0);

  // Label on the first writing line.
  const x0 = inner.x + padX;
  const firstBase = ruleY(0) - BASELINE_LIFT_MM;
  let labelEnd = x0;
  if (date === null) {
    labelEnd = x0 + pc.text(theme.fonts.label, 'Notes / This week', x0, firstBase, 4.0, ink);
  } else {
    const { d } = parseDate(date);
    const labelFace = pc.face(theme.fonts.label);
    const room = inner.w - 2 * padX - 1;
    // "Monday" if she chose full names and it fits this day; otherwise "Mon". A name is never cut off.
    const wantFull = pc.doc.settings.dayNames === 'full';
    if (labelStyle === 'left-column' || labelStyle === 'stacked') {
      const column = labelStyle === 'left-column';
      const numSize = column
        ? Math.min(9.5, (rows - 1) * spacing * 0.5)
        : Math.min(6.4, spacing * 1.05);
      const numBase = column ? inner.y + 1.2 + numSize * 0.78 : ruleY(0) - 0.2;
      pc.text(
        theme.fonts.heading,
        String(d),
        x0,
        numBase,
        numSize,
        publicHoliday ? accent : dayColour,
      );
      pc.text(
        theme.fonts.label,
        dayName(spec.day!, 'short').toUpperCase(),
        x0,
        column ? numBase + 4.2 : ruleY(1) - BASELINE_LIFT_MM,
        2.5,
        publicHoliday ? accent : muted,
        { tracking: 0.3 },
      );
      if (column) {
        ctx.save();
        ctx.strokeStyle = line;
        ctx.lineWidth = 0.2;
        ctx.beginPath();
        ctx.moveTo(x0 + indentMm - 1.6, inner.y + 1.2);
        ctx.lineTo(x0 + indentMm - 1.6, inner.y + inner.h - 1.2);
        ctx.stroke();
        ctx.restore();
      }
      labelEnd = x0 + indentMm - 4;
    } else if (labelStyle === 'tab') {
      const tabFace = pc.face(theme.fonts.label);
      const tabText = (name: string) => `${name} ${d}`.toUpperCase();
      const tabWidth = (t: string) => (tabFace ? measure(tabFace, t, 2.9, 0.3) : 12) + 3.6;
      const fullText = tabText(dayName(spec.day!, 'full'));
      // "Monday" if she chose full names and the tab fits in the day; otherwise "Mon".
      const text =
        pc.doc.settings.dayNames === 'full' && tabWidth(fullText) <= inner.w * 0.45
          ? fullText
          : tabText(dayName(spec.day!, 'short'));
      const w = tabWidth(text);
      const h = Math.min(spacing - 1.6, 4.6);
      const tab: Box = { x: x0, y: ruleY(0) - spacing / 2 - h / 2 - 0.4, w, h };
      ctx.save();
      roundedRectPath(ctx, tab, 1.2);
      ctx.fillStyle = publicHoliday ? accent : dayColour;
      ctx.fill();
      ctx.restore();
      pc.text(theme.fonts.label, text, x0 + 1.8, tab.y + h / 2 + 1.0, 2.9, '#ffffff', {
        tracking: 0.3,
      });
      labelEnd = x0 + w;
    } else if (labelStyle === 'split') {
      const numSize = Math.min(6.2, spacing * 0.95);
      const numFace = pc.face(theme.fonts.heading);
      const numW = numFace ? measure(numFace, String(d), numSize) : 0;
      const fits = (name: string) =>
        !labelFace || numW + 1.8 + measure(labelFace, name.toUpperCase(), 2.8, 0.35) <= room;
      const full = dayName(spec.day!, 'full');
      const wd = wantFull && fits(full) ? full : dayName(spec.day!, 'short');
      const nw = pc.text(theme.fonts.heading, String(d), x0, firstBase, numSize, dayColour);
      const ww = pc.text(
        theme.fonts.label,
        wd.toUpperCase(),
        x0 + nw + 1.8,
        firstBase,
        2.8,
        publicHoliday ? accent : muted,
        { tracking: 0.35 },
      );
      labelEnd = x0 + nw + 1.8 + ww;
    } else {
      const fits = (name: string) => !labelFace || measure(labelFace, `${name} ${d}`, 4.2) <= room;
      const full = dayName(spec.day!, 'full');
      const wd = wantFull && fits(full) ? full : dayName(spec.day!, 'short');
      labelEnd =
        x0 +
        pc.text(theme.fonts.label, `${wd} ${d}`, x0, firstBase, 4.2, publicHoliday ? accent : ink);
    }
  }

  // Event line, in the accent colour, cut off with "…" (G-05).
  let eventRows = 0;
  if (date) {
    const text = eventLine(dayItems(date, pc.events));
    if (text) {
      const face = pc.face(theme.fonts.body);
      if (face && !seven) {
        const x = labelEnd + 4;
        const room = right - padX - x;
        const cut = truncateToWidth(face, text, 3.4, room);
        if (cut.truncated)
          pc.warn(
            'event-truncated',
            `${formatShort(date)}: the events don't all fit, so the end is cut off`,
          );
        pc.text(theme.fonts.body, cut.text, x, firstBase, 3.4, accent);
      } else if (face && seven) {
        const lines = wrapText(face, text, 3.1, (i) => limitFor(1 + i) - x0, {
          maxLines: Math.max(1, Math.min(3, rows - 3)),
        });
        if (lines.truncated)
          pc.warn(
            'event-truncated',
            `${formatShort(date)}: the events don't all fit, so the end is cut off`,
          );
        lines.lines.forEach((l, i) =>
          pc.text(theme.fonts.body, l, x0, ruleY(1 + i) - BASELINE_LIFT_MM, 3.1, accent),
        );
        eventRows = lines.lines.length;
      }
    }
  }

  // Typed text, in the entry font, on the lines; never shrunk (G-05).
  const typed = content?.text?.trim();
  if (date && typed) {
    const first = 1 + eventRows;
    const capacity = rows - first;
    const face = pc.face(theme.fonts.entry);
    if (face && capacity > 0) {
      const size = style.entrySizeMm * (seven ? 0.85 : 1);
      const wrapped = wrapText(
        face,
        typed,
        size,
        (i) => limitFor(first + i) - x0 - indent(first + i) - 0.4,
        {
          maxLines: capacity,
        },
      );
      if (wrapped.truncated) {
        pc.warn(
          'text-truncated',
          `${formatShort(date)}: the writing is too long for the space, so the end is cut off`,
        );
      }
      // Keep the last row's ink (descenders too) about 1 mm clear above the divider, so typed text
      // never touches it. Other rows sit on their writing lines as usual.
      const dividerTop =
        style.dayDividers === 'gap' ? Infinity : inner.y + inner.h - (boxed ? 0.25 : 0.28);
      const descender = inkExtent(face, 'gjpqy,;Q', size)?.bottom ?? 0;
      const lastRowBase = dividerTop - DIVIDER_CLEAR_MM - descender;
      wrapped.lines.forEach((l, i) => {
        const row = first + i;
        const base = ruleY(row) - BASELINE_LIFT_MM;
        pc.text(
          theme.fonts.entry,
          l,
          x0 + indent(row),
          row === rows - 1 ? Math.min(base, lastRowBase) : base,
          size,
          theme.colours.entry,
        );
      });
    }
  }

  for (const s of stickers) drawDayImage(pc, s, date ? formatShort(date) : 'This day');
}

function layoutDayImages(
  pc: PageContext,
  list: DayThing[],
  inner: Box,
  rows: number,
  spacing: number,
): DaySlot[] {
  if (list.length === 0) return [];
  const size = Math.min(STICKER_MAX_MM, (rows - 1) * spacing - 2.5, inner.w / 4);
  if (size < 6) {
    pc.warn('sticker-too-small', 'A day is too small to fit a picture, so the picture is left out');
    return [];
  }
  const fit = Math.max(1, Math.floor((inner.w * 0.5) / (size + 1.5)));
  if (list.length > fit)
    pc.warn(
      'sticker-too-small',
      fit === 1
        ? 'Only one picture fits in this day, so the others are left out'
        : `Only ${fit} pictures fit in this day, so the others are left out`,
    );
  return list.slice(0, fit).map((thing, i) => ({
    thing,
    box: {
      x: inner.x + inner.w - 1.2 - (i + 1) * size - i * 1.5,
      y: inner.y + inner.h - size - 1.6,
      w: size,
      h: size,
    },
  }));
}

/**
 * Draws a small picture in a day. `round` and `square` crop a photo to fill the shape around its
 * focus point (right for a face), with a thin ring so it stands apart from the lines; with no shape
 * the picture is shown whole and fitted (right for a transparent sticker).
 */
export function drawDayImage(pc: PageContext, slot: DaySlot, what: string): void {
  const { ctx, theme } = pc;
  if (slot.thing.kind === 'sticker') {
    const mark = slot.thing.mark;
    const sticker = getSticker(mark.sticker);
    if (!sticker) return; // filtered out before the layout, with its own warning
    drawStickerShapes(
      { ctx, createPath: (svg) => pc.assets.createPath(svg) },
      sticker,
      slot.box,
      tintColour(mark.tint, theme.colours),
    );
    return;
  }
  const s = { ...slot.thing.image, box: slot.box };
  const img = pc.assets.getImage(s.imageId, pc.imageSize);
  const cx = s.box.x + s.box.w / 2;
  const cy = s.box.y + s.box.h / 2;
  const ring = mix(theme.colours.line, theme.colours.ink, 0.35);
  const shapePath = () => {
    if (s.shape === 'round') {
      ctx.beginPath();
      ctx.arc(cx, cy, s.box.w / 2, 0, Math.PI * 2);
    } else {
      roundedRectPath(ctx, s.box, 1.6);
    }
  };
  if (!img) {
    pc.warn('missing-image', `${what}: a picture could not be found`);
    if (pc.preview) {
      ctx.save();
      shapePath();
      ctx.strokeStyle = theme.colours.muted;
      ctx.lineWidth = 0.2;
      ctx.stroke();
      ctx.restore();
    }
    return;
  }
  if (!s.shape) {
    const k = Math.min(s.box.w / img.width, s.box.h / img.height);
    const w = img.width * k;
    const h = img.height * k;
    ctx.drawImage(img.source, s.box.x + (s.box.w - w) / 2, s.box.y + (s.box.h - h) / 2, w, h);
    return;
  }
  const c = fillCrop(img, s.box, s.focus ?? { x: 50, y: 50 });
  ctx.save();
  shapePath();
  ctx.clip();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img.source, c.sx, c.sy, c.sw, c.sh, s.box.x, s.box.y, s.box.w, s.box.h);
  ctx.restore();
  ctx.save();
  shapePath();
  ctx.strokeStyle = ring;
  ctx.lineWidth = 0.3;
  ctx.stroke();
  ctx.restore();
}
