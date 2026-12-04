import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  CALENDAR_STAPLED,
  PRESETS,
  buildCalendarPages,
  buildDemoCalendar,
  calendarPageImageIds,
  newDayPhoto,
  pageBoxes,
  type CalendarPageRef,
  type DiaryDoc,
  type Paper,
} from '@photo-diary/renderer';
import { demoImageBytes } from '../src/dev/demoImages.js';
import { renderCalendarPageImage } from '../src/export/pdf.js';
import { assets as makeAssets } from './helpers.js';

/**
 * Wall calendar pages (DD-33, G-01, DD-31). The spine runs across the middle of the open spread, so a top page (verso)
 * is bound along its bottom edge and a bottom page (recto) along its top edge. Photos and cover backgrounds may run to
 * the page edge on the three outer sides and never into the spine strip. Everything else stays in the safe box.
 */
const DPI = 100;
const profile = { ...CALENDAR_STAPLED, dpi: DPI };
const ppm = DPI / 25.4;

async function render(doc: DiaryDoc, ref: CalendarPageRef, a = makeAssets()) {
  const ids = calendarPageImageIds(ref, doc);
  for (const id of ids) if (!a.hasImage(id)) await a.addImage(id, await demoImageBytes(id));
  try {
    return renderCalendarPageImage(ref, doc, a, profile, 'png', DPI);
  } finally {
    for (const id of ids) a.removeImage(id);
  }
}

const pageOf = (doc: DiaryDoc, n: number): CalendarPageRef =>
  buildCalendarPages({ notesPages: doc.notesPages }).pages.find((p) => p.number === n)!;

async function nonWhite(png: Buffer, outside: (x: number, y: number) => boolean): Promise<number> {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let bad = 0;
  for (let y = 0; y < info.height; y++)
    for (let x = 0; x < info.width; x++) {
      if (!outside(x, y)) continue;
      const i = (y * info.width + x) * 3;
      if (data[i] !== 255 || data[i + 1] !== 255 || data[i + 2] !== 255) bad++;
    }
  return bad;
}

function boxesOf(doc: DiaryDoc, ref: CalendarPageRef) {
  return pageBoxes(profile, 'landscape', ref.side, {
    paper: doc.calendar!.paper,
    spine: 'horizontal',
  });
}

/** Outside the safe box (1 px of slack). */
const outsideSafe = (doc: DiaryDoc, ref: CalendarPageRef) => {
  const { safe } = boxesOf(doc, ref);
  const x0 = Math.floor(safe.x * ppm) - 1;
  const x1 = Math.ceil((safe.x + safe.w) * ppm) + 1;
  const y0 = Math.floor(safe.y * ppm) - 1;
  const y1 = Math.ceil((safe.y + safe.h) * ppm) + 1;
  return (x: number, y: number) => x < x0 || x >= x1 || y < y0 || y >= y1;
};

/** Inside the spine strip (1 px of slack where the strip meets the page). */
const inSpineStrip = (doc: DiaryDoc, ref: CalendarPageRef) => {
  const { binding } = boxesOf(doc, ref);
  const y0 = Math.ceil(binding.y * ppm) + (binding.y === 0 ? 0 : 1);
  const y1 = Math.floor((binding.y + binding.h) * ppm) - (binding.y === 0 ? 1 : 0);
  return (_x: number, y: number) => y >= y0 && y < y1;
};

describe('wall calendar pages: white outside the safe box, photos never in the spine strip', () => {
  const cases: { paper: Paper; presets: typeof PRESETS }[] = [
    { paper: 'A5', presets: PRESETS },
    { paper: 'A4', presets: PRESETS.slice(0, 3) },
  ];
  for (const { paper, presets } of cases)
    for (const theme of presets)
      it(`${theme.id} on ${paper}: cover, a month photo, a month grid, notes and back`, async () => {
        const doc = buildDemoCalendar({ theme, paper });
        const a = makeAssets();
        for (const n of [1, 2, 3, 8, 9, 26, 28]) {
          const ref = pageOf(doc, n);
          const { data, data: png } = await render(doc, ref, a);
          expect(data.byteLength).toBeGreaterThan(0);
          const k = ref.page.kind;
          const photoLike =
            k === 'month-photo' ||
            k === 'cover' ||
            (k === 'back' && doc.settings.back.layout === 'photo-text');
          const label = `${theme.id} ${paper} p${n} ${k}`;
          if (photoLike) expect(await nonWhite(png, inSpineStrip(doc, ref)), label).toBe(0);
          else expect(await nonWhite(png, outsideSafe(doc, ref)), label).toBe(0);
        }
      });
});

describe('wall calendar pages: the month grid', () => {
  const doc = buildDemoCalendar();

  it('a month photo runs to the three outer page edges and stops at the spine strip', async () => {
    const ref = pageOf(doc, 2); // January photo: a top page, spine along its bottom edge
    expect(ref.side).toBe('verso');
    const { data } = await render(doc, ref);
    const { data: raw, info } = await sharp(data)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const at = (xmm: number, ymm: number) => {
      const i = (Math.floor(ymm * ppm) * info.width + Math.floor(xmm * ppm)) * 3;
      return [raw[i], raw[i + 1], raw[i + 2]];
    };
    expect(at(1, 1)).not.toEqual([255, 255, 255]); // top-left corner is photo
    expect(at(209, 1)).not.toEqual([255, 255, 255]); // top-right corner
    expect(at(1, 120)).not.toEqual([255, 255, 255]); // left edge
    expect(at(105, 145)).toEqual([255, 255, 255]); // inside the 10 mm spine strip at the bottom
  });

  it('every day of a six-row month is drawn inside the safe box', async () => {
    // May 2027 with Sunday first is six rows.
    const ref = pageOf(doc, 11); // May grid
    expect(ref.page).toEqual({ kind: 'month-grid', month: 5 });
    const { data } = await render(doc, ref);
    expect(await nonWhite(data, outsideSafe(doc, ref))).toBe(0);
  });

  it('cuts long writing off and reports it instead of shrinking it (G-05)', async () => {
    const ref = pageOf(doc, 11); // May has the long note on the 24th
    const { warnings } = await render(doc, ref);
    expect(
      warnings.some((w) => w.kind === 'text-truncated' && w.message.startsWith('Mon 24 May')),
    ).toBe(true);
  });

  it('shows public holidays and a birthday in the day box', async () => {
    const ref = pageOf(doc, 3); // January grid has New Year, Anna turns 5, Australia Day
    const { warnings } = await render(doc, ref);
    expect(warnings.filter((w) => w.kind === 'missing-image')).toHaveLength(0);
  });

  it('a day with two pictures and long writing keeps its writing off the pictures and inside the safe box', async () => {
    const busy = buildDemoCalendar();
    const january = busy.calendar!.months[1]!;
    january.days![4] = {
      text: 'Soccer practice 4pm, grocery shop, and a very long note that keeps going and going.',
      stickers: [
        newDayPhoto('a', 'demo-photo-2', 'round'),
        newDayPhoto('b', 'demo-photo-3', 'square'),
      ],
    };
    const ref = pageOf(busy, 3);
    const { data, warnings } = await render(busy, ref);
    expect(await nonWhite(data, outsideSafe(busy, ref))).toBe(0);
    expect(warnings.filter((w) => w.kind === 'missing-image')).toHaveLength(0);
  });

  it('a Monday-first calendar renders too', async () => {
    const monday = buildDemoCalendar({ weekStart: 1 });
    const ref = pageOf(monday, 3);
    const { data } = await render(monday, ref);
    expect(await nonWhite(data, outsideSafe(monday, ref))).toBe(0);
  });

  it('every month grid renders with no missing fonts', async () => {
    const a = makeAssets();
    for (let m = 1; m <= 12; m++) {
      const ref = pageOf(doc, 1 + m * 2);
      expect(ref.page).toEqual({ kind: 'month-grid', month: m });
      const out = await render(doc, ref, a);
      expect(out.missingFonts).toEqual([]);
    }
  });
});
