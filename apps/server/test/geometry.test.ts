import { describe, expect, it } from 'vitest';
import {
  OFFICEWORKS_BOUND,
  PRESETS,
  buildDemoDoc,
  buildPages,
  pageBoxes,
  type DiaryDoc,
  type PageRef,
} from '@photo-diary/renderer';
import { renderPageImage } from '../src/export/pdf.js';
import {
  assets,
  find,
  isWhite,
  nonWhiteInBindingMargin,
  nonWhiteOutsideSafe,
  pixelsAt,
  renderOne,
} from './helpers.js';

/**
 * G-01 and DD-31. Text, day blocks, captions and stickers stay inside the safe box. Only photos and
 * cover backgrounds may run to the page edge, and never into the binding margin. So:
 *  - photo and cover pages are white only in the binding margin;
 *  - every other page type is pure white outside the safe box, as before;
 *  - the print-check ruler page deliberately runs to the page edge on all four sides.
 */
const DPI = 150;
const PHOTO_AND_COVER = new Set(['week-photo', 'cover']);

function inBindingMarginOnly(ref: PageRef, doc: DiaryDoc): boolean {
  return (
    PHOTO_AND_COVER.has(ref.page.kind) ||
    (ref.page.kind === 'back' && doc.settings.back.layout === 'photo-text')
  );
}

describe('white outside the safe box, and photo and cover pages white only in the binding margin', () => {
  for (const theme of PRESETS) {
    for (const orientation of ['portrait', 'landscape'] as const) {
      it(`${theme.id} ${orientation}: every page type`, async () => {
        const a = assets();
        const kinds = new Set<string>();
        for (const mode of ['combined', 'separate'] as const) {
          for (const plannerLayout of orientation === 'landscape'
            ? (['two-column', 'seven-column'] as const)
            : (['two-column'] as const)) {
            for (const [coverLayout, backLayout] of [
              ['full-photo', 'photo-text'],
              ['framed', 'text'],
              ['title-only', 'text'],
            ] as const) {
              const doc = buildDemoDoc({
                theme,
                orientation,
                coverMode: mode,
                plannerLayout,
                coverLayout,
                backLayout,
              });
              const book = buildPages(doc);
              const refs: PageRef[] = [
                find(doc, 'year-glance', undefined, 0),
                find(doc, 'year-glance', undefined, 1),
                find(doc, 'week-photo', 1),
                find(doc, 'week-photo', 2),
                find(doc, 'week-planner', 1),
                find(doc, 'week-planner', 2),
                find(doc, 'notes'),
                ...(mode === 'combined'
                  ? [
                      find(doc, 'cover'),
                      find(doc, 'back'),
                      find(doc, 'belongs'),
                      find(doc, 'birthdays'),
                    ]
                  : [find(doc, 'belongs-birthdays'), ...book.cover]),
                { number: 1, side: 'verso', page: { kind: 'print-check', part: 0 } },
              ];
              for (const ref of refs) {
                const png = await renderOne(doc, ref, DPI, a);
                const label = `${mode} ${plannerLayout} ${coverLayout}/${backLayout} ${ref.page.kind} p${ref.number}`;
                if (inBindingMarginOnly(ref, doc)) {
                  expect(await nonWhiteInBindingMargin(png, doc, ref, DPI), label).toBe(0);
                } else {
                  expect(await nonWhiteOutsideSafe(png, doc, ref, DPI), label).toBe(0);
                }
                kinds.add(ref.page.kind);
              }
            }
          }
        }
        expect(kinds).toEqual(
          new Set([
            'year-glance',
            'week-photo',
            'week-planner',
            'notes',
            'cover',
            'back',
            'belongs',
            'birthdays',
            'belongs-birthdays',
            'print-check',
          ]),
        );
      });
    }
  }

  it('also holds with per-diary font overrides', async () => {
    const doc = buildDemoDoc({ theme: PRESETS[0]! });
    doc.fontOverrides = {
      heading: { family: 'Caveat', weight: 700 },
      label: { family: 'Lora', weight: 700 },
      body: { family: 'Nunito', weight: 400 },
      entry: { family: 'Caveat', weight: 700 },
    };
    for (const ref of [
      find(doc, 'week-planner', 1),
      find(doc, 'week-planner', 2),
      find(doc, 'birthdays'),
      find(doc, 'year-glance', undefined, 0),
    ]) {
      expect(
        await nonWhiteOutsideSafe(await renderOne(doc, ref, DPI), doc, ref, DPI),
        ref.page.kind,
      ).toBe(0);
    }
  });

  it('catches a leak: a drawing that reaches the page edge is counted', async () => {
    const { createCanvas } = await import('@napi-rs/canvas');
    const c = createCanvas(Math.round(148 * (DPI / 25.4)), Math.round(210 * (DPI / 25.4)));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 40, 40);
    const doc = buildDemoDoc();
    expect(
      await nonWhiteOutsideSafe(c.toBuffer('image/png'), doc, find(doc, 'notes'), DPI),
    ).toBeGreaterThan(1000);
    // And the binding-margin check sees ink on a recto's left strip.
    const rectoDoc = buildDemoDoc();
    const recto = find(rectoDoc, 'week-planner', 1);
    expect(
      await nonWhiteInBindingMargin(c.toBuffer('image/png'), rectoDoc, recto, DPI),
    ).toBeGreaterThan(100);
  });
});

describe('edge photos run to the three outer edges and stop at the binding margin (DD-31)', () => {
  const doc = buildDemoDoc({ theme: PRESETS[0]!, coverLayout: 'full-photo' });

  it('a verso photo page: photo at the left, top and bottom edges; white across the 15 mm binding margin on the right', async () => {
    const ref = find(doc, 'week-photo', 3); // photo fills, no caption plate at the sampled points
    const png = await renderOne(doc, ref, DPI);
    const [left, top, bottom, justInsideBinding, bindingMargin] = await pixelsAt(png, DPI, [
      [0.3, 100], // left edge: the outer side of a verso
      [70, 0.3],
      [70, 209.7],
      [132.4, 100], // just before the binding margin starts at 133 mm
      [140, 100], // inside the binding margin
    ]);
    for (const p of [left, top, bottom, justInsideBinding]) expect(isWhite(p!)).toBe(false);
    expect(isWhite(bindingMargin!)).toBe(true);
  });

  it('a recto cover: ink at the right, top and bottom edges; white across the left binding margin', async () => {
    const ref = find(doc, 'cover');
    const png = await renderOne(doc, ref, DPI);
    const [right, top, bottom, justInsideBinding, bindingMargin] = await pixelsAt(png, DPI, [
      [147.7, 100],
      [80, 0.3],
      [80, 209.7],
      [15.6, 60], // just after the binding margin ends at 15 mm
      [7, 60],
    ]);
    for (const p of [right, top, bottom, justInsideBinding]) expect(isWhite(p!)).toBe(false);
    expect(isWhite(bindingMargin!)).toBe(true);
  });

  it('cover backgrounds (framed and title only) run to the edge too, not just photos', async () => {
    for (const layout of ['framed', 'title-only'] as const) {
      const d = buildDemoDoc({ theme: PRESETS[0]!, coverLayout: layout }); // Classic: tinted panel
      const png = await renderOne(d, find(d, 'cover'), DPI);
      const [edgeRight, edgeTop, binding] = await pixelsAt(png, DPI, [
        [147.7, 100],
        [80, 0.3],
        [7, 100],
      ]);
      expect(isWhite(edgeRight!), layout).toBe(false);
      expect(isWhite(edgeTop!), layout).toBe(false);
      expect(isWhite(binding!), layout).toBe(true);
    }
  });

  it('the caption plate keeps date and caption inside the safe box, over the photo', async () => {
    const ref = find(doc, 'week-photo', 1); // has a caption
    const png = await renderOne(doc, ref, DPI);
    const { safe } = pageBoxes(OFFICEWORKS_BOUND, 'portrait', ref.side);
    const [plate, belowSafe, abovePlate] = await pixelsAt(png, DPI, [
      [safe.x + 0.8, safe.y + safe.h - 0.8], // inside the white plate, at its corner
      [safe.x + 0.8, safe.y + safe.h + 2.5], // between the safe box and the page edge: photo
      [safe.x + 0.8, safe.y + safe.h - 12], // above the plate: photo
    ]);
    expect(isWhite(plate!)).toBe(true);
    expect(isWhite(belowSafe!)).toBe(false);
    expect(isWhite(abovePlate!)).toBe(false);
  });
});

describe('print-check pages', () => {
  const doc = buildDemoDoc({ theme: PRESETS[0]! });
  const ref = (part: 0 | 1, side: 'verso' | 'recto'): PageRef => ({
    number: 6 + part,
    side,
    page: { kind: 'print-check', part },
  });

  it('the ruler page runs right to the page edge on all four sides (so the blank printer edge can be read off)', async () => {
    const r = ref(1, 'recto');
    const png = await renderOne(doc, r, 300);
    const [top, bottom, left, right] = await pixelsAt(png, 300, [
      [40.2, 0.3],
      [40.2, 209.7],
      [0.3, 100.2],
      [147.7, 100.2],
    ]);
    // Sample a few columns/rows around each edge so a gap between ticks can't hide the ruler.
    const hits = async (pts: [number, number][]) =>
      (await pixelsAt(png, 300, pts)).some((p) => !isWhite(p));
    expect(
      await hits([
        [40, 0.3],
        [41, 0.3],
        [40.5, 0.3],
        [45, 0.3],
        [50, 0.3],
      ]),
    ).toBe(true);
    expect(
      await hits([
        [40, 209.7],
        [41, 209.7],
        [45, 209.7],
        [50, 209.7],
      ]),
    ).toBe(true);
    expect(
      await hits([
        [0.3, 100],
        [0.3, 101],
        [0.3, 105],
        [0.3, 110],
      ]),
    ).toBe(true);
    expect(
      await hits([
        [147.7, 100],
        [147.7, 101],
        [147.7, 105],
        [147.7, 110],
      ]),
    ).toBe(true);
    void top;
    void bottom;
    void left;
    void right;
  });

  it('the actual-size bar is exactly as wide as the safe box (123 mm in portrait)', async () => {
    const r = ref(1, 'recto');
    const png = await renderOne(doc, r, 300);
    const { safe } = pageBoxes(OFFICEWORKS_BOUND, 'portrait', 'recto');
    expect(safe.w).toBe(123);
    // Find the bar: the long dark horizontal run, 0.5 mm thick, within the safe box.
    const sharp = (await import('sharp')).default;
    const { data, info } = await sharp(png)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let best = { y: 0, len: 0, x0: 0 };
    for (
      let y = Math.floor(safe.y * (300 / 25.4)) + 100;
      y < Math.floor((safe.y + 90) * (300 / 25.4));
      y++
    ) {
      let run = 0;
      let start = 0;
      for (let x = 0; x < info.width; x++) {
        const dark = data[(y * info.width + x) * 3]! < 120;
        if (dark) {
          if (run === 0) start = x;
          run++;
          if (run > best.len) best = { y, len: run, x0: start };
        } else run = 0;
      }
    }
    const widthMm = best.len / (300 / 25.4);
    expect(widthMm).toBeGreaterThan(122.5);
    expect(widthMm).toBeLessThan(123.6);
    expect(best.x0 / (300 / 25.4)).toBeCloseTo(safe.x, 0);
  });

  it('draws in both orientations, and names the safe width on the bar', async () => {
    const land = buildDemoDoc({ orientation: 'landscape' });
    for (const part of [0, 1] as const) {
      const out = renderPageImage(
        ref(part, part === 0 ? 'verso' : 'recto'),
        land,
        assets(),
        { ...OFFICEWORKS_BOUND, dpi: 60 },
        'png',
        60,
      );
      expect(out.data.length).toBeGreaterThan(5000);
      expect(out.warnings).toEqual([]);
    }
  });
});

describe('print guides are preview only and never reach an export (G-02, DD-32)', () => {
  it('an export renders identical pixels with or without the guides requested', async () => {
    const { renderPage } = await import('@photo-diary/renderer');
    const { createCanvas } = await import('@napi-rs/canvas');
    const doc = buildDemoDoc();
    const ref = find(doc, 'week-planner', 3);
    const a = assets();
    const draw = (guides: boolean | undefined, mode: 'export' | 'preview') => {
      const c = createCanvas(Math.round(148 * (60 / 25.4)), Math.round(210 * (60 / 25.4)));
      renderPage(c.getContext('2d') as unknown as CanvasRenderingContext2D, ref, doc, a, {
        pxPerMm: 60 / 25.4,
        side: ref.side,
        profile: OFFICEWORKS_BOUND,
        mode,
        guides,
      });
      return c.toBuffer('image/png');
    };
    expect(Buffer.compare(draw(undefined, 'export'), draw(true, 'export'))).toBe(0);
    expect(Buffer.compare(draw(undefined, 'preview'), draw(false, 'preview'))).toBe(0);
    expect(Buffer.compare(draw(true, 'preview'), draw(undefined, 'preview'))).not.toBe(0);
  });

  it('in preview the guides dim the blank edge, shade the binding strip and draw the dashed lines', async () => {
    const { renderPage } = await import('@photo-diary/renderer');
    const { createCanvas } = await import('@napi-rs/canvas');
    const doc = buildDemoDoc();
    const ref = find(doc, 'week-planner', 3); // a recto: binding strip on the left
    const a = assets();
    const ppm = 150 / 25.4;
    const c = createCanvas(Math.round(148 * ppm), Math.round(210 * ppm));
    renderPage(c.getContext('2d') as unknown as CanvasRenderingContext2D, ref, doc, a, {
      pxPerMm: ppm,
      side: ref.side,
      profile: OFFICEWORKS_BOUND,
      mode: 'preview',
      guides: true,
    });
    const png = c.toBuffer('image/png');
    const [edgeStrip, bindingStrip, safeInterior] = await pixelsAt(png, 150, [
      [70, 4],
      [4, 100],
      [70, 95],
    ]);
    expect(isWhite(edgeStrip!)).toBe(false); // dimmed
    expect(isWhite(bindingStrip!)).toBe(false); // shaded
    expect(edgeStrip![0]).toBeLessThan(240);
    // The text area is not shaded, so the page itself is still readable under the guides.
    expect(safeInterior![0]).toBeGreaterThan(200);
  });
});

describe('the weekend side by side layout keeps everything inside the safe box', () => {
  for (const theme of PRESETS) {
    it(`${theme.id} portrait`, async () => {
      const base = buildDemoDoc({ theme, orientation: 'portrait', coverMode: 'combined' });
      const doc: DiaryDoc = { ...base, settings: { ...base.settings, weekendTogether: true } };
      for (const week of [1, 2]) {
        const ref = find(doc, 'week-planner', week);
        const png = await renderOne(doc, ref, DPI, assets());
        expect(await nonWhiteOutsideSafe(png, doc, ref, DPI), `${theme.id} week ${week}`).toBe(0);
      }
    });
  }
});

describe('the day-label styles and weekday colours stay inside the safe box (G-01)', () => {
  const base = PRESETS[0]!;
  const days = ['#9a3412', '#a16207', '#166534', '#0f766e', '#1d4ed8', '#6d28d9', '#be185d'];
  for (const dayLabel of ['left-column', 'stacked', 'tab'] as const) {
    for (const [orientation, weekendTogether] of [
      ['portrait', false],
      ['portrait', true],
      ['landscape', false],
    ] as const) {
      it(`${dayLabel}, ${orientation}${weekendTogether ? ' with the weekend side by side' : ''}`, async () => {
        const theme = {
          ...base,
          style: { ...base.style, dayLabel, dayColours: 'per-day' as const },
          colours: { ...base.colours, days },
        };
        const doc = buildDemoDoc({ theme, orientation, weekendTogether });
        for (const week of [1, 2]) {
          const ref = find(doc, 'week-planner', week);
          const png = await renderOne(doc, ref, DPI, assets());
          expect(await nonWhiteOutsideSafe(png, doc, ref, DPI), `week ${week}`).toBe(0);
        }
      });
    }
  }
});
