import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  OFFICEWORKS_BOUND,
  PRESETS,
  buildDemoDoc,
  pageBoxes,
  type DiaryDoc,
} from '@photo-diary/renderer';
import { renderPageImage } from '../src/export/pdf.js';
import { assets, find, isWhite, nonWhiteOutsideSafe, pixelsAt, renderOne } from './helpers.js';

const DPI = 200;
const PPM = DPI / 25.4;
const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

async function raw(png: Buffer) {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return {
    data,
    w: info.width,
    h: info.height,
    px: (x: number, y: number) =>
      [
        data[(y * info.width + x) * 3]!,
        data[(y * info.width + x) * 3 + 1]!,
        data[(y * info.width + x) * 3 + 2]!,
      ] as const,
  };
}

/** Mean "redness minus blueness" of the dark pixels in a box: accent colours are warm, the ink is neutral. */
async function warmth(
  png: Buffer,
  box: { x: number; y: number; w: number; h: number },
): Promise<number> {
  const img = await raw(png);
  let sum = 0;
  let n = 0;
  for (let y = Math.floor(box.y * PPM); y < Math.ceil((box.y + box.h) * PPM); y++) {
    for (let x = Math.floor(box.x * PPM); x < Math.ceil((box.x + box.w) * PPM); x++) {
      const [r, g, b] = img.px(x, y);
      if (lum(r, g, b) < 170) {
        sum += r - b;
        n++;
      }
    }
  }
  expect(n, 'there is label ink to measure').toBeGreaterThan(30);
  return sum / n;
}

describe('holiday labels use the accent colour; ordinary and school-holiday-only days do not', () => {
  it('Classic week 1: Mon 28 Dec and Fri 1 Jan (public holidays) are accent, Tue 29 and Sat 2 are not', async () => {
    const doc = buildDemoDoc(); // Classic: ink #2b2b2b (neutral), accent #8f6a1c (warm)
    const ref = find(doc, 'week-planner', 1);
    const png = await renderOne(doc, ref, DPI);
    const { safe } = pageBoxes(OFFICEWORKS_BOUND, 'portrait', ref.side);
    const blockH = 176 / 7;
    const label = (i: number) => ({
      x: safe.x,
      y: safe.y + 14 + i * blockH + 0.8,
      w: 13,
      h: blockH / 4 - 1.2,
    });
    const monday = await warmth(png, label(0));
    const tuesday = await warmth(png, label(1));
    const friday = await warmth(png, label(4));
    const saturday = await warmth(png, label(5)); // school holiday and a weekend, but not a public holiday
    expect(monday).toBeGreaterThan(70);
    expect(friday).toBeGreaterThan(70);
    expect(Math.abs(monday - friday)).toBeLessThan(15); // both holidays look the same
    expect(tuesday).toBeLessThan(20);
    expect(saturday).toBeLessThan(20);
  });
});

describe('typed text keeps about 1 mm clear of the day divider', () => {
  const heavy = 'gypsy jumping quiz '.repeat(14); // descenders everywhere, long enough to fill every line
  for (const theme of PRESETS) {
    it(`${theme.name}: the last line of typed text never touches the divider`, async () => {
      const doc: DiaryDoc = buildDemoDoc({ theme });
      doc.weeks[12] = {
        ...doc.weeks[12],
        days: { 0: { text: heavy, stickers: [] }, 2: { text: heavy, stickers: [] } },
      };
      const ref = find(doc, 'week-planner', 12);
      const png = await renderOne(doc, ref, DPI);
      const img = await raw(png);
      const { safe } = pageBoxes(OFFICEWORKS_BOUND, 'portrait', ref.side);
      const blockH = 176 / 7;
      const boxed = theme.style.dayDividers === 'boxed' || theme.style.dayDividers === 'rounded';
      for (const day of [0, 2]) {
        const blockBottom = safe.y + 14 + (day + 1) * blockH;
        const dividerTop = boxed ? blockBottom - 0.4 - 0.25 : blockBottom - 0.28;
        let lowest = -Infinity;
        for (
          let y = Math.floor((dividerTop - 6) * PPM);
          y < Math.floor(dividerTop * PPM) - 1;
          y++
        ) {
          for (
            let x = Math.floor((safe.x + 8) * PPM);
            x < Math.floor((safe.x + safe.w - 8) * PPM);
            x++
          ) {
            const [r, g, b] = img.px(x, y);
            if (lum(r, g, b) < 100) lowest = Math.max(lowest, (y + 1) / PPM);
          }
        }
        expect(lowest, `${theme.id} day ${day}: found typed ink`).toBeGreaterThan(0);
        const gap = dividerTop - lowest;
        expect(gap, `${theme.id} day ${day}: gap ${gap.toFixed(2)} mm`).toBeGreaterThanOrEqual(0.8);
      }
    });
  }
});

describe('back cover, text layout: centred vertically with the theme ornament', () => {
  for (const theme of PRESETS) {
    for (const orientation of ['portrait', 'landscape'] as const) {
      it(`${theme.name} ${orientation}`, async () => {
        const doc = buildDemoDoc({ theme, orientation, backLayout: 'text' });
        const ref = find(doc, 'back');
        const { safe } = pageBoxes(OFFICEWORKS_BOUND, orientation, ref.side);
        const bounds = async (d: DiaryDoc) => {
          const img = await raw(await renderOne(d, ref, DPI));
          let top = Infinity;
          let bottom = -Infinity;
          for (let y = 0; y < img.h; y++) {
            for (let x = 0; x < img.w; x++) {
              const [r, g, b] = img.px(x, y);
              if (r < 245 || g < 245 || b < 245) {
                top = Math.min(top, y / PPM);
                bottom = Math.max(bottom, (y + 1) / PPM);
              }
            }
          }
          return { top, bottom };
        };
        const withText = await bounds(doc);
        expect(Math.abs((withText.top + withText.bottom) / 2 - (safe.y + safe.h / 2))).toBeLessThan(
          2,
        );
        // With no message, the ornament alone is centred, so every theme has one (a short rule when it has none).
        const alone = await bounds({
          ...doc,
          settings: { ...doc.settings, back: { ...doc.settings.back, text: '' } },
        });
        expect(alone.bottom).toBeGreaterThan(alone.top);
        expect(Math.abs((alone.top + alone.bottom) / 2 - (safe.y + safe.h / 2))).toBeLessThan(1.5);
        expect(withText.bottom - withText.top).toBeGreaterThan(alone.bottom - alone.top + 4); // ornament and message
      });
    }
  }
});

describe('belongs-to page: the lower half is filled with key contacts and notes lines', () => {
  for (const theme of PRESETS) {
    for (const orientation of ['portrait', 'landscape'] as const) {
      it(`${theme.name} ${orientation}`, async () => {
        const doc = buildDemoDoc({ theme, orientation });
        const ref = find(doc, 'belongs');
        const { safe } = pageBoxes(OFFICEWORKS_BOUND, orientation, ref.side);
        const out = renderPageImage(
          ref,
          doc,
          assets(),
          { ...OFFICEWORKS_BOUND, dpi: DPI },
          'png',
          DPI,
        );
        expect(out.warnings).toEqual([]);
        const img = await raw(out.data);
        // Rows of the lower half (and, on a landscape page, of its right-hand column) that hold a ruled line.
        const x0 = orientation === 'landscape' ? safe.x + safe.w * 0.54 : safe.x;
        const lineShare = theme.style.writingArea === 'dot-grid' ? 0.04 : 0.4;
        let ruled = 0;
        let lowestInk = -Infinity;
        for (
          let y = Math.floor((safe.y + safe.h / 2) * PPM);
          y < Math.ceil((safe.y + safe.h) * PPM);
          y++
        ) {
          let ink = 0;
          for (let x = Math.floor(x0 * PPM); x < Math.floor((safe.x + safe.w) * PPM); x++) {
            const [r, g, b] = img.px(x, y);
            if (r < 235 || g < 235 || b < 235) ink++;
          }
          if (ink > (safe.x + safe.w - x0) * PPM * lineShare) ruled++; // a long line across most of the column (a row of dots covers far less)
          if (ink > 0) lowestInk = y / PPM;
        }
        expect(ruled, 'long writing lines in the lower half').toBeGreaterThanOrEqual(5);
        expect(lowestInk).toBeGreaterThan(safe.y + safe.h - 9); // right down to the bottom: no big empty gap
      });
    }
  }
  it('contacts never squeeze the notes area below four lines, and a long list is warned about', () => {
    const doc = buildDemoDoc();
    doc.settings.frontMatter.contactLines = 40;
    const ref = find(doc, 'belongs');
    const out = renderPageImage(ref, doc, assets(), { ...OFFICEWORKS_BOUND, dpi: 60 }, 'png', 60);
    expect(out.warnings.map((w) => w.message).join(' ')).toMatch(
      /The key contacts list has room for \d+ lines, not 40/,
    );
  });
});

describe('print check, landscape: nothing piles up or falls off the page', () => {
  for (const theme of PRESETS) {
    it(`${theme.name}: the text ladder has its own lines and the white-on-dark band is on the page`, async () => {
      const doc = buildDemoDoc({ theme, orientation: 'landscape' });
      const ref = {
        number: 1,
        side: 'verso' as const,
        page: { kind: 'print-check' as const, part: 0 as const },
      };
      const out = renderPageImage(
        ref,
        doc,
        assets(),
        { ...OFFICEWORKS_BOUND, dpi: DPI },
        'png',
        DPI,
      );
      expect(out.warnings).toEqual([]);
      const img = await raw(out.data);
      const { safe } = pageBoxes(OFFICEWORKS_BOUND, 'landscape', 'verso');
      const x0 = Math.floor((safe.x + safe.w / 2 + 5) * PPM); // the right-hand column
      const x1 = Math.floor((safe.x + safe.w) * PPM);
      let bandRows = 0;
      let groups = 0;
      let inInk = false;
      for (let y = Math.floor(safe.y * PPM); y < Math.ceil((safe.y + safe.h) * PPM); y++) {
        let dark = 0;
        let ink = 0;
        for (let x = x0; x < x1; x++) {
          const [r, g, b] = img.px(x, y);
          if (lum(r, g, b) < 100) dark++;
          if (lum(r, g, b) < 200) ink++;
        }
        if (dark > (x1 - x0) * 0.8) bandRows++; // a solid dark bar across the column
        if (ink > 0 && !inInk) groups++;
        inInk = ink > 0;
      }
      expect(bandRows, 'the white-on-dark band').toBeGreaterThan(Math.floor(6 * PPM)); // at least 6 mm tall
      expect(groups, 'separate rows of text and the band').toBeGreaterThanOrEqual(8); // label, six sizes, band
    });
  }
});

describe("a small photo in a day (Anna's birthday, Mon 4 Jan 2027, week 2)", () => {
  // The day block is 123 mm wide; the picture slot is 14 mm square at the bottom right, 1.2 mm from the edge.
  const slotCorner = [15 + 123 - 1.2 - 14 + 0.9, 24 + 176 / 7 - 14 - 1.6 + 0.9] as [number, number]; // just inside the slot's top-left corner
  const slotCentre = [15 + 123 - 1.2 - 7, 24 + 176 / 7 - 1.6 - 7] as [number, number];

  const photo = async (shape: 'round' | 'square') => {
    const doc = buildDemoDoc();
    doc.birthdays[0]!.photo!.shape = shape;
    doc.weeks[2] = { ...doc.weeks[2], days: {} }; // no sticker, so the photo is the only picture
    const png = await renderOne(doc, find(doc, 'week-planner', 2), 200);
    return pixelsAt(png, 200, [slotCorner, slotCentre]);
  };

  it('round: the corners of its square are left white, the middle is the photo', async () => {
    const [corner, centre] = await photo('round');
    expect(isWhite(corner!)).toBe(true);
    expect(isWhite(centre!)).toBe(false);
  });
  it('square: the whole square is photo, corners included', async () => {
    const [corner, centre] = await photo('square');
    expect(isWhite(corner!)).toBe(false);
    expect(isWhite(centre!)).toBe(false);
  });
  it('the photo stays inside its day block and the safe box', async () => {
    const doc = buildDemoDoc();
    const ref = find(doc, 'week-planner', 2);
    expect(await nonWhiteOutsideSafe(await renderOne(doc, ref, 200), doc, ref, 200)).toBe(0);
  });
});

describe('full day names stay inside the page in every preset and layout', () => {
  for (const theme of PRESETS) {
    for (const [orientation, plannerLayout] of [
      ['portrait', 'two-column'],
      ['landscape', 'two-column'],
      ['landscape', 'seven-column'],
    ] as const) {
      it(`${theme.id} ${orientation} ${plannerLayout}`, async () => {
        const doc = buildDemoDoc({ theme, orientation, plannerLayout, dayNames: 'full' });
        for (const w of [1, 2, 3]) {
          const ref = find(doc, 'week-planner', w);
          expect(
            await nonWhiteOutsideSafe(await renderOne(doc, ref, 150), doc, ref, 150),
            `week ${w}`,
          ).toBe(0);
        }
      });
    }
  }
});
