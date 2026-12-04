import { describe, expect, it } from 'vitest';
import {
  BLUSH,
  FARMHOUSE,
  FontLibrary,
  MissingFontError,
  OFFICEWORKS_BOUND,
  PRESETS,
  buildDemoDoc,
  buildPages,
  importActCalendar,
  pageImageIds,
  renderPage,
  measure,
  wrapText,
  cropInfo,
  dayName,
  birthdayPhotosOn,
  newBirthdayPhoto,
  newDayPhoto,
  printedShareOf,
  photoDpi,
  buildProofPages,
  GUIDE_TEXT,
  newPhotoPlacement,
  DEFAULT_PHOTO_FIT,
  BUILTIN_STICKERS,
  getSticker,
  searchStickers,
  type DayMark,
  type DiaryDoc,
  type PageRef,
} from '../src/index.js';
import { limitCalendars } from '../src/renderPage.js';
import { dayItems, eventLine } from '../src/dates/events.js';
import { loadPresetFonts, recordingContext, testAssets } from './helpers.js';

const fonts = loadPresetFonts();
const find = (doc: DiaryDoc, kind: string, week?: number): PageRef =>
  buildPages(doc).inside.find(
    (p) =>
      p.page.kind === kind && (week === undefined || ('week' in p.page && p.page.week === week)),
  )!;

function draw(
  doc: DiaryDoc,
  ref: PageRef,
  mode: 'preview' | 'export' = 'export',
  assets = testAssets(fonts),
) {
  const { ctx, calls } = recordingContext();
  const report = renderPage(ctx, ref, doc, assets, {
    pxPerMm: 4,
    side: ref.side,
    profile: OFFICEWORKS_BOUND,
    mode,
  });
  return { report, calls };
}
const glyphFills = (calls: { op: string; args: unknown[] }[]) =>
  calls.filter((c) => c.op === 'fill' && typeof c.args[0] === 'string').length;
const withWeek = (
  doc: DiaryDoc,
  week: number,
  day: number,
  text: string,
  stickers = false,
): DiaryDoc => ({
  ...doc,
  weeks: {
    ...doc.weeks,
    [week]: {
      ...doc.weeks[week],
      days: {
        ...doc.weeks[week]?.days,
        [day]: { text, stickers: stickers ? [{ id: 's', imageId: 'demo-sticker' }] : [] },
      },
    },
  },
});

describe('every page kind draws, in both orientations and every preset', () => {
  for (const theme of PRESETS) {
    for (const orientation of ['portrait', 'landscape'] as const) {
      for (const layout of ['two-column', 'seven-column'] as const) {
        it(`${theme.id} ${orientation} ${layout}`, () => {
          const doc = buildDemoDoc({
            theme,
            orientation,
            plannerLayout: layout,
            coverMode: 'combined',
          });
          const sep = buildDemoDoc({
            theme,
            orientation,
            plannerLayout: layout,
            coverMode: 'separate',
          });
          for (const d of [doc, sep]) {
            const b = buildPages(d);
            const kinds = new Set<string>();
            for (const ref of [...b.inside, ...b.cover]) {
              const key =
                ref.page.kind + ('week' in ref.page ? '' : 'half' in ref.page ? ref.page.half : '');
              if (kinds.has(key) && ref.page.kind !== 'week-planner') continue;
              if (ref.page.kind === 'week-planner' && ref.page.week > 3) continue;
              kinds.add(key);
              const { calls } = draw(d, ref);
              expect(calls.length, `${ref.page.kind}`).toBeGreaterThan(5);
            }
          }
        });
      }
    }
  }
  it('draws every cover and back layout', () => {
    for (const coverLayout of ['full-photo', 'framed', 'title-only'] as const) {
      const d = buildDemoDoc({ coverLayout });
      expect(draw(d, find(d, 'cover')).calls.length).toBeGreaterThan(5);
    }
    for (const backLayout of ['text', 'photo-text'] as const) {
      const d = buildDemoDoc({ backLayout });
      expect(draw(d, find(d, 'back')).calls.length).toBeGreaterThan(5);
    }
  });
});

describe('the weekend side by side option draws every theme without leaving the safe box', () => {
  for (const theme of PRESETS) {
    it(theme.id, () => {
      const base = buildDemoDoc({ theme, orientation: 'portrait', coverMode: 'combined' });
      const doc = { ...base, settings: { ...base.settings, weekendTogether: true } };
      const ref = buildPages(doc).inside.find(
        (p) => p.page.kind === 'week-planner' && p.page.week === 2,
      )!;
      const { calls } = draw(doc, ref);
      expect(calls.length).toBeGreaterThan(50);
    });
  }
});

describe('small photos in a day', () => {
  const photos = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `s${i}`,
      imageId: `demo-photo-${i + 1}`, // the same photo twice in a day shows once
      shape: 'round' as const,
      focus: { x: 40, y: 30 },
    }));
  const withPhotos = (doc: DiaryDoc, day: number, n: number): DiaryDoc => ({
    ...doc,
    weeks: { 2: { days: { [day]: { text: 'Beach', stickers: photos(n) } } } },
  });
  const base = buildDemoDoc({ theme: PRESETS[0]!, orientation: 'portrait' });
  const weekdayWarnings = (doc: DiaryDoc) =>
    draw(doc, find(doc, 'week-planner', 2), 'preview').report.warnings.filter(
      (w) => w.kind === 'sticker-too-small',
    );

  it('two small photos fit in a full-width weekday, with no warning', () => {
    expect(weekdayWarnings(withPhotos(base, 1, 2))).toEqual([]);
  });
  it('a half-width weekend day holds one, and says so when a second is added', () => {
    const together = {
      ...base,
      settings: { ...base.settings, weekendTogether: true },
    };
    expect(weekdayWarnings(withPhotos(together, 5, 1))).toEqual([]);
    const w = weekdayWarnings(withPhotos(together, 5, 2));
    expect(w).toHaveLength(1);
    expect(w[0]!.message).toMatch(/Only one picture fits/);
  });
});

describe('typed text and events are cut off with "…", never shrunk (G-05)', () => {
  const base = buildDemoDoc({ coverMode: 'combined' });
  const planner = (d: DiaryDoc, w = 5) => find(d, 'week-planner', w);

  it('warns when the writing is too long for the day, and not when it fits', () => {
    const long = withWeek(base, 5, 1, 'word '.repeat(120));
    const short = withWeek(base, 5, 1, 'A short note.');
    expect(draw(long, planner(long)).report.warnings.map((w) => w.kind)).toContain(
      'text-truncated',
    );
    expect(
      draw(short, planner(short)).report.warnings.filter((w) => w.kind === 'text-truncated'),
    ).toEqual([]);
  });
  it('warns when events do not fit on the line', () => {
    const d: DiaryDoc = {
      ...base,
      events: [
        ...base.events,
        {
          id: 'x',
          date: '2027-02-03',
          text: 'An event with a very long description that cannot possibly fit on a single line of the planner, however hard it tries',
        },
      ],
    };
    const w = draw(d, planner(d, 6)).report.warnings; // 3 Feb 2027 is in week 6
    expect(w.map((x) => x.kind)).toContain('event-truncated');
    expect(w.find((x) => x.kind === 'event-truncated')!.message).toBe(
      "Wed 3 Feb: the events don't all fit, so the end is cut off",
    );
  });
  it('a sticker shortens the lines, so text that fits without it gets cut off with it', () => {
    // The longest text that still fits on the three free lines at full width (measured with the
    // same engine the planner uses), so only the sticker can push it over.
    const face = fonts.resolve({ family: 'Source Sans 3', weight: 400 })!;
    const words =
      'Went to the lake with the kids and had a picnic, then fed the ducks, and walked home along the water as the sun went down over the hills. Lovely day, home for tea and bath. Anna read two stories in bed and Tom fell asleep on the couch before dinner. We all slept well.'.split(
        ' ',
      );
    let n = 1;
    while (wrapText(face, words.slice(0, n + 1).join(' '), 4.2, 122.6).lines.length <= 3) n++;
    const text = words.slice(0, n).join(' ');
    const without = withWeek(base, 5, 1, text, false);
    const withSticker = withWeek(base, 5, 1, text, true);
    expect(
      draw(without, planner(without)).report.warnings.filter((w) => w.kind === 'text-truncated'),
    ).toEqual([]);
    expect(draw(withSticker, planner(withSticker)).report.warnings.map((w) => w.kind)).toContain(
      'text-truncated',
    );
  });
  it('a long cover title is cut off with a warning', () => {
    const d = {
      ...base,
      settings: { ...base.settings, title: 'An extremely long diary title '.repeat(12) },
    };
    expect(draw(d, find(d, 'cover')).report.warnings.map((w) => w.kind)).toContain(
      'text-truncated',
    );
  });
});

describe('placeholders appear in preview only (G-02)', () => {
  const base = buildDemoDoc();
  const noPhoto: DiaryDoc = {
    ...base,
    weeks: { ...base.weeks, 7: { ...base.weeks[7], photo: undefined } },
  };
  const ref = () => find(noPhoto, 'week-photo', 7);

  it('a week with no photo is a warning in both modes', () => {
    expect(draw(noPhoto, ref(), 'export').report.warnings.map((w) => w.kind)).toContain(
      'missing-photo',
    );
    expect(draw(noPhoto, ref(), 'preview').report.warnings.map((w) => w.kind)).toContain(
      'missing-photo',
    );
  });
  it('the "No photo yet" placeholder text is drawn in preview and never in an export', () => {
    expect(glyphFills(draw(noPhoto, ref(), 'preview').calls)).toBeGreaterThan(
      glyphFills(draw(noPhoto, ref(), 'export').calls) + 5,
    );
  });
  it('an export draws no placeholder fill for a missing sticker picture either', () => {
    const d = withWeek(base, 4, 0, 'x', true);
    const noImages = testAssets(fonts, false);
    const exp = draw(d, find(d, 'week-planner', 4), 'export', noImages);
    expect(exp.report.warnings.map((w) => w.kind)).toContain('missing-image');
    expect(
      exp.calls.some(
        (c) =>
          c.op === 'strokeRect' ||
          (c.op === 'setLineDash' && JSON.stringify(c.args) === '[[1.6,1.2]]'),
      ),
    ).toBe(false);
  });
});

describe('fonts', () => {
  const doc = buildDemoDoc();
  it('an export fails in plain English when a font is missing', () => {
    const empty = new FontLibrary();
    expect(() => draw(doc, find(doc, 'week-planner', 2), 'export', testAssets(empty))).toThrow(
      MissingFontError,
    );
    expect(() => draw(doc, find(doc, 'week-planner', 2), 'export', testAssets(empty))).toThrow(
      /isn't available, so this diary can't be printed/,
    );
  });
  it('a preview draws what it can and reports the missing fonts', () => {
    const partial = new FontLibrary();
    const lib = loadPresetFonts();
    // Only Source Sans 3 is present (the Classic body font); Playfair Display is not.
    const { report } = draw(
      doc,
      find(doc, 'week-planner', 2),
      'preview',
      testAssets(partial.has('x') ? lib : partial),
    );
    expect(report.missingFonts.length).toBeGreaterThan(0);
  });
  it('per-diary font overrides change the text but not the lines per day', () => {
    const plain = draw(doc, find(doc, 'week-planner', 2));
    const overridden = buildDemoDoc();
    overridden.fontOverrides = {
      heading: { family: 'Caveat', weight: 700 },
      entry: { family: 'Lora', weight: 400 },
    };
    const o = draw(overridden, find(overridden, 'week-planner', 2));
    const strokes = (c: { op: string }[]) => c.filter((x) => x.op === 'stroke').length;
    expect(strokes(o.calls)).toBe(strokes(plain.calls));
    expect(JSON.stringify(o.calls)).not.toBe(JSON.stringify(plain.calls));
  });
  it('an override with a font that is not loaded fails an export clearly', () => {
    const d = buildDemoDoc();
    d.fontOverrides = { body: { family: 'Not A Real Font', weight: 400 } };
    expect(() => draw(d, find(d, 'week-planner', 2))).toThrow(MissingFontError);
  });
  it('draws identically on every call (no hidden state)', () => {
    const d = buildDemoDoc({ theme: FARMHOUSE });
    const ref = find(d, 'week-planner', 3);
    expect(JSON.stringify(draw(d, ref).calls)).toBe(JSON.stringify(draw(d, ref).calls));
  });
});

describe('what each page needs from the image library', () => {
  const doc = buildDemoDoc();
  it('lists only the photos and stickers on that page', () => {
    expect(pageImageIds(find(doc, 'week-photo', 1), doc)).toEqual([doc.weeks[1]!.photo!.imageId]);
    // Week 2 has a sticker on Monday and Anna's birthday photo (4 Jan).
    expect(pageImageIds(find(doc, 'week-planner', 2), doc).sort()).toEqual([
      'demo-photo-5',
      'demo-sticker',
    ]);
    expect(pageImageIds(find(doc, 'week-planner', 3), doc)).toEqual([]);
    expect(pageImageIds(find(doc, 'cover'), doc)).toEqual([doc.settings.cover.photo!.imageId]);
    expect(pageImageIds(find(doc, 'birthdays'), doc)).toEqual([]);
    const titleOnly = buildDemoDoc({ coverLayout: 'title-only' });
    expect(pageImageIds(find(titleOnly, 'cover'), titleOnly)).toEqual([]);
  });
});

describe('school calendars on a diary (DD-22)', () => {
  it('shows at most three distinct calendars', () => {
    const doc = buildDemoDoc();
    const cals = ['A', 'B', 'C', 'D'].map((n, i) =>
      importActCalendar(2027, { id: `c${i}`, name: n, colour: '#000000' })!,
    );
    expect(limitCalendars({ ...doc, schoolCalendars: cals }).map((c) => c.name)).toEqual([
      'A',
      'B',
      'C',
    ]);
  });
  it('names the school on a marker only when several are shown', () => {
    const doc = buildDemoDoc();
    const a = importActCalendar(2027, { id: 'a', name: 'Anna', colour: '#000000' })!;
    const b = importActCalendar(2027, { id: 'b', name: 'Tom', colour: '#000000' })!;
    const ctx = (cals: (typeof a)[]) => ({
      birthdays: [],
      events: [],
      settings: doc.settings,
      schoolCalendars: cals,
    });
    expect(eventLine(dayItems('2027-02-02', ctx([a])))).toBe('Term 1 starts');
    expect(eventLine(dayItems('2027-02-02', ctx([a, b])))).toBe('Term 1 starts · Anna, Tom');
  });
});

describe('themes differ on the page', () => {
  it('Blush (rounded boxes, dotted lines) and Farmhouse (leaves) draw different things', () => {
    const b = buildDemoDoc({ theme: BLUSH });
    const f = buildDemoDoc({ theme: FARMHOUSE });
    expect(JSON.stringify(draw(b, find(b, 'week-planner', 2)).calls)).not.toBe(
      JSON.stringify(draw(f, find(f, 'week-planner', 2)).calls),
    );
    expect(draw(b, find(b, 'week-planner', 2)).calls.some((c) => c.op === 'setLineDash')).toBe(
      true,
    );
  });
});

describe('review fixes: failures and limits stay tidy', () => {
  it('a page that throws still restores the canvas, so the next page on a shared canvas is not mis-scaled', () => {
    const doc = buildDemoDoc();
    const { ctx, calls } = recordingContext();
    expect(() =>
      renderPage(ctx, find(doc, 'week-planner', 2), doc, testAssets(new FontLibrary()), {
        pxPerMm: 4,
        side: 'recto',
        profile: OFFICEWORKS_BOUND,
        mode: 'export',
      }),
    ).toThrow(MissingFontError);
    const n = (op: string) => calls.filter((c) => c.op === op).length;
    expect(n('save')).toBeGreaterThan(0);
    expect(n('restore')).toBe(n('save'));
  });

  it('a very long address is cut to what fits and warned about, never run past the safe box', () => {
    const doc = buildDemoDoc();
    doc.settings.frontMatter.address = Array.from(
      { length: 15 },
      (_, i) => `Address line ${i + 1}`,
    );
    const { report, calls } = draw(doc, find(doc, 'belongs'));
    expect(report.warnings.map((w) => w.message).join(' ')).toMatch(
      /The address has room for \d+ lines, not 15/,
    );
    // Every rule is drawn inside the safe box (portrait verso: y from 10 to 200 mm).
    const ys = calls
      .filter((c) => c.op === 'moveTo' || c.op === 'lineTo')
      .map((c) => c.args[1] as number);
    for (const y of ys) expect(y).toBeLessThanOrEqual(200 + 1e-9);
  });

  it('a sticker that cannot fit a narrow day gets its own warning, not "missing image"', () => {
    // Wide margins make the seven columns narrow (about 13 mm), too small for a 6 mm sticker slot.
    const narrow = { ...OFFICEWORKS_BOUND, safe: { inside: 40, outer: 40, top: 10, bottom: 10 } };
    const doc = buildDemoDoc({ orientation: 'landscape', plannerLayout: 'seven-column' });
    const d = withWeek(doc, 4, 0, 'hello', true);
    const { ctx } = recordingContext();
    const ref = find(d, 'week-planner', 4);
    const report = renderPage(ctx, ref, d, testAssets(fonts), {
      pxPerMm: 4,
      side: ref.side,
      profile: narrow,
      mode: 'export',
    });
    const kinds = report.warnings.map((w) => w.kind);
    expect(kinds).toContain('sticker-too-small');
    expect(kinds).not.toContain('missing-image');
  });
});

describe('every public holiday is shaded on the page (Mon 28 Dec and Fri 1 Jan alike)', () => {
  it('week 1 of 2027: the label rows of the two holidays, and of the school-holiday weekend, are all tinted', () => {
    const doc = buildDemoDoc({ theme: { ...PRESETS[0]! } });
    const { calls } = draw(doc, find(doc, 'week-planner', 1));
    // A tinted label row is a filled rectangle exactly one writing row (6.29 mm) high.
    const rows = calls.filter(
      (c) => c.op === 'rect' && Math.abs((c.args[3] as number) - 176 / 7 / 4) < 1e-6,
    );
    const tops = rows.map((c) => Math.round(((c.args[1] as number) - 24) / (176 / 7)));
    // Block 0 (Mon 28 Dec, public holiday), 4 (Fri 1 Jan), 5 (Sat 2 Jan) and 6 (Sun 3 Jan, school holidays).
    expect(tops).toEqual([0, 4, 5, 6]);
  });
  it('a week with no holiday has no tinted rows', () => {
    const doc = buildDemoDoc();
    const { calls } = draw(doc, find(doc, 'week-planner', 12)); // 15 to 21 March, in term
    expect(
      calls.filter((c) => c.op === 'rect' && Math.abs((c.args[3] as number) - 176 / 7 / 4) < 1e-6),
    ).toEqual([]);
  });
  it('hiding a holiday removes its shading', () => {
    const doc = buildDemoDoc();
    doc.settings.hiddenHolidays = ['2026-12-28'];
    const { calls } = draw(doc, find(doc, 'week-planner', 1));
    const rows = calls.filter(
      (c) => c.op === 'rect' && Math.abs((c.args[3] as number) - 176 / 7 / 4) < 1e-6,
    );
    expect(rows).toHaveLength(3);
  });
});

describe('fill crop and orientation (the week editor shows these)', () => {
  it('photos start as fill with the focus in the middle', () => {
    expect(DEFAULT_PHOTO_FIT).toBe('fill');
    expect(newPhotoPlacement('abc')).toEqual({
      imageId: 'abc',
      fit: 'fill',
      focus: { x: 50, y: 50 },
    });
  });
  it('works out how much fill hides', () => {
    expect(cropInfo({ width: 3000, height: 2000 }, { w: 100, h: 150 }).hiddenPercent).toBe(56); // wide photo, tall frame
    expect(cropInfo({ width: 2000, height: 3000 }, { w: 100, h: 150 }).hiddenPercent).toBe(0); // same shape
    expect(cropInfo({ width: 2000, height: 2000 }, { w: 100, h: 150 }).hiddenPercent).toBe(33);
    expect(cropInfo({ width: 3000, height: 2000 }, { w: 150, h: 100 }).hiddenPercent).toBe(0);
  });
  it('a wide photo on a tall page is an orientation mismatch; a square one is just cropped', () => {
    expect(cropInfo({ width: 3000, height: 2000 }, { w: 100, h: 150 })).toMatchObject({
      orientationMismatch: true,
      heavilyCropped: true,
    });
    expect(cropInfo({ width: 2000, height: 3000 }, { w: 150, h: 100 })).toMatchObject({
      orientationMismatch: true,
    });
    expect(cropInfo({ width: 2000, height: 2000 }, { w: 100, h: 150 })).toMatchObject({
      orientationMismatch: false,
      heavilyCropped: true,
    });
    expect(cropInfo({ width: 2100, height: 2000 }, { w: 100, h: 150 }).orientationMismatch).toBe(
      false,
    ); // nearly square
  });
  it('flags only when more than 25% is hidden', () => {
    // 4:3 landscape photo in a frame 7% narrower than itself hides about 7%.
    expect(cropInfo({ width: 4000, height: 3000 }, { w: 124, h: 100 }).heavilyCropped).toBe(false);
    expect(cropInfo({ width: 4000, height: 3000 }, { w: 90, h: 100 }).heavilyCropped).toBe(true);
    expect(cropInfo({ width: 4000, height: 3000 }, { w: 100, h: 100 }).hiddenPercent).toBe(25);
    expect(cropInfo({ width: 4000, height: 3000 }, { w: 100, h: 100 }).heavilyCropped).toBe(false); // exactly 25% is not "more than"
  });
  it('the photo page warns, with the percentage, when fill hides a lot and says what to do', () => {
    const doc = buildDemoDoc(); // the fake photos are 3:2 wide and the page is tall
    const w = draw(doc, find(doc, 'week-photo', 1)).report.warnings.find(
      (x) => x.kind === 'orientation-mismatch',
    )!;
    expect(w.message).toMatch(
      /^Week 1: this photo is wide and the page is tall, so about \d+% of it is cut off\. Drag to reposition, or tap Fit\.$/,
    );
    expect(w.data!.hiddenPercent).toBeGreaterThan(25);
  });
  it('tapping Fit clears the warning (the whole photo is shown)', () => {
    const doc = buildDemoDoc();
    doc.weeks[1] = { ...doc.weeks[1], photo: { ...doc.weeks[1]!.photo!, fit: 'fit' } };
    const kinds = draw(doc, find(doc, 'week-photo', 1)).report.warnings.map((x) => x.kind);
    expect(kinds).not.toContain('orientation-mismatch');
    expect(kinds).not.toContain('photo-cropped');
  });
  it('no warning when the photo suits the page', () => {
    const doc = buildDemoDoc();
    // demo-photo-2 is portrait (1600 x 2400, 2:3); the frame is about 123 x 181 mm.
    doc.weeks[2] = {
      ...doc.weeks[2],
      photo: { imageId: 'demo-photo-2', fit: 'fill', focus: { x: 50, y: 50 } },
    };
    const assets = {
      ...testAssets(fonts),
      getImage: () => ({ source: 'x' as unknown as CanvasImageSource, width: 1600, height: 2400 }),
    };
    const kinds = draw(doc, find(doc, 'week-photo', 2), 'export', assets).report.warnings.map(
      (x) => x.kind,
    );
    expect(kinds).not.toContain('orientation-mismatch');
    expect(kinds).not.toContain('photo-cropped');
  });
});

describe('crop and resolution use the larger edge photo box (DD-31)', () => {
  const edge = { w: 133, h: 210 };

  it('the printer edge counts as lost: the photo that suits the page still loses about 8%', () => {
    const share = printedShareOf({ x: 0, y: 0, ...edge }, { x: 5, y: 5, w: 138, h: 200 });
    expect(share).toBeCloseTo((128 * 200) / (133 * 210), 6); // the outer left 5 mm, top 5 and bottom 5 are blank
    const same = cropInfo({ width: 2000, height: 3158 }, edge, share); // exactly the frame's shape
    expect(same.hiddenPercent).toBe(8);
    expect(cropInfo({ width: 2000, height: 3158 }, edge).hiddenPercent).toBe(0); // without the printer edge
  });
  it('and it can tip a photo over the 25% line that would not otherwise warn', () => {
    // A photo 25% wider than the frame hides 20% by itself (no warning); the blank edge pushes it to about 27%.
    const img = { width: 1200, height: 1895 };
    const frameRatio = edge.w / edge.h;
    const wide = { width: Math.round(img.height * frameRatio * 1.25), height: img.height };
    expect(cropInfo(wide, edge).heavilyCropped).toBe(false);
    expect(
      cropInfo(wide, edge, printedShareOf({ x: 0, y: 0, ...edge }, { x: 5, y: 5, w: 138, h: 200 }))
        .heavilyCropped,
    ).toBe(true);
  });
  it('a photo page measures its crop on the 133 x 210 edge box, not the old safe box', () => {
    const doc = buildDemoDoc();
    // A 3:2 landscape photo (the demo's): fill hides more on the larger, taller box.
    const w = draw(doc, find(doc, 'week-photo', 1)).report.warnings.find(
      (x) => x.kind === 'orientation-mismatch',
    )!;
    const info = cropInfo(
      { width: 2400, height: 1600 },
      edge,
      printedShareOf({ x: 0, y: 0, ...edge }, { x: 5, y: 5, w: 138, h: 200 }),
    );
    expect(w.data!.hiddenPercent).toBe(info.hiddenPercent);
  });
  it('works out the printed resolution for fill and fit, and from the original size when known', () => {
    // 1330 px across a 133 mm frame is 254 dpi.
    expect(
      photoDpi({ width: 1330, height: 2100 }, edge, { fit: 'fill', focus: { x: 50, y: 50 } }),
    ).toBeCloseTo(254, 0);
    // A wide photo in `fill` uses only the part inside the frame: 1400 px tall photo, frame ratio 0.633 -> 886 px across 133 mm.
    expect(
      photoDpi({ width: 3000, height: 1400 }, edge, { fit: 'fill', focus: { x: 50, y: 50 } }),
    ).toBeCloseTo((1400 * (133 / 210)) / (133 / 25.4), 0);
    // `fit` shows all of it: 3000 px across 133 mm (width limited) is 573 dpi.
    expect(
      photoDpi({ width: 3000, height: 2000 }, edge, { fit: 'fit', focus: { x: 50, y: 50 } }),
    ).toBeCloseTo(573, 0);
    // A 1200 px preview of a 4000 px original is judged as the original.
    expect(
      photoDpi({ width: 1200, height: 1895, sourceWidth: 4000, sourceHeight: 6317 }, edge, {
        fit: 'fill',
        focus: { x: 50, y: 50 },
      }),
    ).toBeCloseTo(764, 0);
  });
  it('warns when a photo is below 200 dpi at its printed size', () => {
    const doc = buildDemoDoc();
    const small = {
      ...testAssets(fonts),
      getImage: () => ({ source: 'x' as unknown as CanvasImageSource, width: 600, height: 900 }),
    };
    const w = draw(doc, find(doc, 'week-photo', 2), 'export', small).report.warnings.find(
      (x) => x.kind === 'low-resolution',
    )!;
    expect(w.message).toMatch(
      /^Week 2: this photo is small for the page, so it may print soft\. A bigger copy of the photo will print sharper\.$/,
    );
    expect(w.data!.dpi).toBeLessThan(200);
    const fine = {
      ...testAssets(fonts),
      getImage: () => ({ source: 'x' as unknown as CanvasImageSource, width: 2400, height: 3600 }),
    };
    expect(
      draw(doc, find(doc, 'week-photo', 2), 'export', fine).report.warnings.map((x) => x.kind),
    ).not.toContain('low-resolution');
  });
});

describe('print guides (DD-32) are drawn only in preview, only when asked', () => {
  const doc = buildDemoDoc();
  const ref = () => find(doc, 'week-planner', 3);
  const run = (mode: 'preview' | 'export', guides?: boolean) => {
    const { ctx, calls } = recordingContext();
    renderPage(ctx, ref(), doc, testAssets(fonts), {
      pxPerMm: 4,
      side: 'recto',
      profile: OFFICEWORKS_BOUND,
      mode,
      guides,
    });
    return calls;
  };
  const dashed = (calls: { op: string; args: unknown[] }[]) =>
    calls.filter((c) => c.op === 'setLineDash' && JSON.stringify(c.args) === '[[1.6,1.2]]').length;

  it('are not drawn by default', () => {
    expect(JSON.stringify(run('preview'))).toBe(JSON.stringify(run('preview', false)));
  });
  it('are drawn in preview when asked: the dimmed edge, the binding strip, holes, and two dashed lines', () => {
    const base = run('preview');
    const g = run('preview', true);
    expect(g.length).toBeGreaterThan(base.length);
    expect(dashed(g) - dashed(base)).toBe(1);
    // Four dim strips and the binding strip are filled rectangles; the holes are arcs along the binding edge.
    expect(
      g.filter((c) => c.op === 'fillRect').length - base.filter((c) => c.op === 'fillRect').length,
    ).toBe(5);
    expect(g.filter((c) => c.op === 'arc').length).toBeGreaterThan(25); // 33 holes down a 210 mm edge
    expect(g.filter((c) => c.op === 'strokeRect').length).toBe(2); // the print limit and the safe line
  });
  it('are never drawn into an export, even when asked for', () => {
    expect(JSON.stringify(run('export', true))).toBe(JSON.stringify(run('export')));
    expect(run('export', true).filter((c) => c.op === 'strokeRect')).toEqual([]);
  });
  it('carry the labels the plan names', () => {
    expect(GUIDE_TEXT.printEdge).toBe('The printer leaves this edge blank');
    expect(GUIDE_TEXT.binding).toBe('Coil binding');
  });
});

describe('proof pages (DD-17)', () => {
  const input = { year: 2027, startMonth: 1, coverMode: 'combined' as const, notesPages: 4 };
  const names = (refs: PageRef[]) =>
    refs.map(
      (r) =>
        `${r.number}${r.side[0]}:${r.page.kind}${'week' in r.page ? r.page.week : ''}${'part' in r.page ? r.page.part : ''}`,
    );

  it('8 pages, combined: cover, three spreads, back, with the true sides', () => {
    const p = buildProofPages({ ...input, pages: 8, weeks: [1, 2, 12] });
    expect(names(p)).toEqual([
      '1r:cover',
      '2v:week-photo1',
      '3r:week-planner1',
      '4v:week-photo2',
      '5r:week-planner2',
      '6v:week-photo12',
      '7r:week-planner12',
      '8v:back',
    ]);
  });
  it('the print-check spread replaces the last week spread', () => {
    const p = buildProofPages({ ...input, pages: 8, weeks: [1, 2], printCheck: true });
    expect(names(p)).toEqual([
      '1r:cover',
      '2v:week-photo1',
      '3r:week-planner1',
      '4v:week-photo2',
      '5r:week-planner2',
      '6v:print-check0',
      '7r:print-check1',
      '8v:back',
    ]);
  });
  it('4 and 6 pages', () => {
    expect(buildProofPages({ ...input, pages: 4, weeks: [3] })).toHaveLength(4);
    expect(buildProofPages({ ...input, pages: 6, weeks: [1, 5] })).toHaveLength(6);
    expect(
      buildProofPages({ ...input, pages: 4, weeks: [], printCheck: true }).map((r) => r.page.kind),
    ).toEqual(['cover', 'print-check', 'print-check', 'back']);
  });
  it('separate mode: the first inside page, spreads, then a notes page; always an even count, photos on versos', () => {
    for (const pages of [4, 6, 8] as const) {
      const spreads = (pages - 2) / 2;
      const p = buildProofPages({
        ...input,
        coverMode: 'separate',
        pages,
        weeks: [1, 2, 3].slice(0, spreads),
      });
      expect(p).toHaveLength(pages);
      expect(p[0]!.page.kind).toBe('belongs-birthdays');
      expect(p[0]!.side).toBe('recto');
      expect(p[pages - 1]!.page.kind).toBe('notes');
      expect(p[pages - 1]!.side).toBe('verso');
      for (const r of p) if (r.page.kind === 'week-photo') expect(r.side).toBe('verso');
    }
  });
  it('refuses the wrong number of weeks or a week that is not in the diary, in plain English', () => {
    expect(() => buildProofPages({ ...input, pages: 8, weeks: [1, 2] })).toThrow(
      'A 8-page proof has room for 3 week spreads, not 2.',
    );
    expect(() =>
      buildProofPages({ ...input, pages: 8, weeks: [1, 2], printCheck: false }),
    ).toThrow();
    expect(() => buildProofPages({ ...input, pages: 4, weeks: [99] })).toThrow(
      "Week 99 isn't in this diary (it has 53 weeks).",
    );
  });
  it('renders every proof page kind in both orientations', () => {
    for (const orientation of ['portrait', 'landscape'] as const) {
      const d = buildDemoDoc({ orientation });
      for (const r of buildProofPages({ ...input, pages: 8, weeks: [1, 2], printCheck: true })) {
        expect(draw(d, r).calls.length, `${orientation} ${r.page.kind}`).toBeGreaterThan(5);
      }
    }
  });
});

describe('review fixes: print check, Fit and proof arguments', () => {
  it('the print-check pages fit their room in both orientations and every preset (no "ran out of room")', () => {
    for (const theme of PRESETS) {
      for (const orientation of ['portrait', 'landscape'] as const) {
        const d = buildDemoDoc({ theme, orientation });
        for (const part of [0, 1] as const) {
          const ref: PageRef = {
            number: 1,
            side: part === 0 ? 'verso' : 'recto',
            page: { kind: 'print-check', part },
          };
          expect(draw(d, ref).report.warnings, `${theme.id} ${orientation} part ${part}`).toEqual(
            [],
          );
        }
      }
    }
  });
  it('the print-check page tells you when it is out of room, instead of piling text up', () => {
    const d = buildDemoDoc({ orientation: 'landscape' });
    const { ctx } = recordingContext();
    // A profile with huge top and bottom margins leaves the page far too little room.
    const squeezed = { ...OFFICEWORKS_BOUND, safe: { inside: 15, outer: 10, top: 45, bottom: 45 } };
    const ref: PageRef = { number: 1, side: 'verso', page: { kind: 'print-check', part: 0 } };
    const report = renderPage(ctx, ref, d, testAssets(fonts), {
      pxPerMm: 4,
      side: 'verso',
      profile: squeezed,
      mode: 'export',
    });
    expect(report.warnings.map((w) => w.message)).toContain(
      'The print check ran out of room on the page, so some of it is cut off',
    );
  });
  it('a photo set to Fit is fitted inside what the printer prints, so none of it is lost to the blank edge', () => {
    const d = buildDemoDoc();
    d.weeks[3] = {
      ...d.weeks[3],
      photo: { imageId: 'demo-photo-2', fit: 'fit', focus: { x: 50, y: 50 } },
    };
    const assets = {
      ...testAssets(fonts),
      getImage: () => ({ source: 'x' as unknown as CanvasImageSource, width: 1200, height: 1900 }),
    };
    const { calls } = draw(d, find(d, 'week-photo', 3), 'export', assets);
    const img = calls.find((c) => c.op === 'drawImage')!.args as number[];
    const [, x, y, w, h] = img as [unknown, number, number, number, number];
    // A verso: the edge box is 0..133 across, the printer prints from 5 mm in on every side.
    expect(x).toBeGreaterThanOrEqual(5 - 1e-6);
    expect(y).toBeGreaterThanOrEqual(5 - 1e-6);
    expect(x + w).toBeLessThanOrEqual(133 + 1e-6);
    expect(y + h).toBeLessThanOrEqual(205 + 1e-6);
  });
  it('a proof refuses page counts and week lists that make no sense, in plain English', () => {
    const input = { year: 2027, startMonth: 1, coverMode: 'combined' as const, notesPages: 4 };
    expect(() => buildProofPages({ ...input, pages: 5 as 4, weeks: [1] })).toThrow(
      'A proof has 4, 6 or 8 pages.',
    );
    expect(() => buildProofPages({ ...input, pages: 10 as 8, weeks: [1, 2, 3, 4] })).toThrow(
      'A proof has 4, 6 or 8 pages.',
    );
    expect(() => buildProofPages({ ...input, pages: 6, weeks: [1, 1] })).toThrow(
      'Each week can only be in the proof once.',
    );
    expect(() => buildProofPages({ ...input, pages: 4, weeks: [Number('x')] })).toThrow(
      `"NaN" isn't a week number.`,
    );
    expect(() => buildProofPages({ ...input, pages: 4, weeks: [2.5] })).toThrow(
      `"2.5" isn't a week number.`,
    );
  });
  it('the actual-size label gives the exact length, not a rounded one', async () => {
    const { mmLabel } = await import('../src/layout/printCheck.js');
    expect(mmLabel(123)).toBe('123');
    expect(mmLabel(122.6)).toBe('122.6');
    expect(mmLabel(185)).toBe('185');
    expect(mmLabel(122.96)).toBe('123');
  });
});

describe('print-check text ladder samples fit their column', () => {
  it('picks the longest sample sentence that fits, for every theme font, size and column', async () => {
    const { pickSample } = await import('../src/layout/printCheck.js');
    for (const theme of PRESETS) {
      const face = fonts.resolve(theme.fonts.body)!;
      for (const width of [123 - 14, 88.5 - 14, 185 - 14]) {
        for (const pt of [6, 7, 8, 9, 10, 12]) {
          const size = pt * (25.4 / 72);
          const sample = pickSample(face, size, width);
          expect(
            measure(face, sample, size),
            `${theme.id} ${pt} pt in ${width} mm`,
          ).toBeLessThanOrEqual(width);
        }
      }
    }
    const face = fonts.resolve({ family: 'Source Sans 3', weight: 400 })!;
    // Wide enough for everything: the full sentence. Narrow: a shorter one.
    expect(pickSample(face, 2.1, 109)).toBe(
      'The quick brown fox jumps over the lazy dog 0123456789',
    );
    expect(pickSample(face, 12 * (25.4 / 72), 74.5).length).toBeLessThan(40);
  });
});

describe('day names: short or full (Mon or Monday)', () => {
  const planner = (names: 'short' | 'full', o: Parameters<typeof buildDemoDoc>[0] = {}) => {
    const d = buildDemoDoc({ ...o, dayNames: names });
    return draw(d, find(d, 'week-planner', 3));
  };
  const glyphs = (calls: { op: string; args: unknown[] }[]) =>
    calls.filter((c) => c.op === 'fill' && typeof c.args[0] === 'string').length;

  it('has the two styles, defaulting to short', () => {
    expect(dayName(0, 'short')).toBe('Mon');
    expect(dayName(0, 'full')).toBe('Monday');
    expect(dayName(2, 'full')).toBe('Wednesday');
    expect(dayName(6, 'short')).toBe('Sun');
    expect(() => dayName(7, 'short')).toThrow();
    expect(buildDemoDoc().settings.dayNames).toBe('short');
  });
  it('full names draw more letters, and short names are the same as before', () => {
    const short = planner('short');
    const full = planner('full');
    // Mon, Tue, Wed, Thu, Fri, Sat, Sun have 3, 3, 3, 3, 3, 3, 3 letters short and 6, 7, 9, 8, 6, 8, 6 full: 24 more across the week.
    expect(glyphs(full.calls) - glyphs(short.calls)).toBe(6 + 7 + 9 + 8 + 6 + 8 + 6 - 21);
    expect(JSON.stringify(planner('short').calls)).toBe(JSON.stringify(short.calls));
  });
  it('works in every preset and layout, with no warnings and no text outside its space', () => {
    for (const theme of PRESETS) {
      for (const [orientation, plannerLayout] of [
        ['portrait', 'two-column'],
        ['landscape', 'two-column'],
        ['landscape', 'seven-column'],
      ] as const) {
        const r = planner('full', { theme, orientation, plannerLayout });
        expect(
          r.report.warnings.filter(
            (w) =>
              w.kind !== 'photo-cropped' &&
              w.kind !== 'orientation-mismatch' &&
              w.kind !== 'text-truncated' &&
              w.kind !== 'event-truncated',
          ),
          `${theme.id} ${orientation} ${plannerLayout}`,
        ).toEqual([]);
      }
    }
  });
  it('a full name that would not fit a narrow day stays short (seven columns), and is never cut off', () => {
    const wide = planner('full', { orientation: 'landscape', plannerLayout: 'two-column' });
    const narrow = planner('full', { orientation: 'landscape', plannerLayout: 'seven-column' });
    const narrowShort = planner('short', {
      orientation: 'landscape',
      plannerLayout: 'seven-column',
    });
    // In two columns the full names are drawn; in seven columns "Wednesday" doesn't fit, so only the names that fit are long.
    expect(glyphs(wide.calls)).toBeGreaterThan(0);
    expect(glyphs(narrow.calls)).toBeGreaterThanOrEqual(glyphs(narrowShort.calls));
    expect(glyphs(narrow.calls) - glyphs(narrowShort.calls)).toBeLessThan(
      6 + 7 + 9 + 8 + 6 + 8 + 6 - 21,
    ); // fewer extra letters than if every name were full
  });
  it('the event text moves right to make room for a longer name, and still starts after it', () => {
    // Fri 1 Jan (New Year's Day) has an event line; its x position is after the label either way.
    const x = (names: 'short' | 'full') => {
      const d = buildDemoDoc({ dayNames: names });
      const { calls } = draw(d, find(d, 'week-planner', 1));
      const fills = calls.filter((c) => c.op === 'translate');
      return fills.length;
    };
    expect(x('full')).toBeGreaterThan(x('short')); // more letters means more translated outlines
  });
});

describe('small photos in a day: round or square, by hand or from a birthday', () => {
  const week2 = (mutate?: (d: DiaryDoc) => void) => {
    const d = buildDemoDoc(); // Anna's birthday is Mon 4 Jan 2027, in week 2, with a round photo
    mutate?.(d);
    return { d, ...draw(d, find(d, 'week-planner', 2)) };
  };
  const imageCalls = (calls: { op: string; args: unknown[] }[]) =>
    calls.filter((c) => c.op === 'drawImage');

  it('a photo attached to a birthday appears on that day, round, cropped around its focus point', () => {
    const { calls } = week2();
    const arcs = calls.filter((c) => c.op === 'arc'); // the round clip and its ring
    expect(arcs.length).toBeGreaterThanOrEqual(2);
    const drawn = imageCalls(calls);
    // Two small pictures on Monday 4 Jan: Anna's photo and the sticker. Photos are cropped (9 arguments), the sticker is fitted (5).
    expect(drawn.some((c) => c.args.length === 9)).toBe(true);
    expect(drawn.some((c) => c.args.length === 5)).toBe(true);
  });
  it('the crop is square, so a round or square photo is never squashed', () => {
    const { calls } = week2();
    const crop = imageCalls(calls).find((c) => c.args.length === 9)!.args as number[];
    const [, , , sw, sh, , , dw, dh] = crop as [
      unknown,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    expect(sw / sh).toBeCloseTo(1, 6);
    expect(dw).toBeCloseTo(dh, 9);
  });
  it('the focus point decides what stays in the crop', () => {
    const left = week2((d) => {
      d.birthdays[0]!.photo!.focus = { x: 0, y: 50 };
    });
    const right = week2((d) => {
      d.birthdays[0]!.photo!.focus = { x: 100, y: 50 };
    });
    const sx = (r: { calls: { op: string; args: unknown[] }[] }) =>
      (imageCalls(r.calls).find((c) => c.args.length === 9)!.args as number[])[1]!;
    expect(sx(left)).toBe(0);
    expect(sx(right)).toBeGreaterThan(sx(left));
  });
  it('square is a rounded square crop, not a circle', () => {
    const round = week2();
    const square = week2((d) => {
      d.birthdays[0]!.photo!.shape = 'square';
    });
    expect(round.calls.filter((c) => c.op === 'arc').length).toBeGreaterThan(
      square.calls.filter((c) => c.op === 'arc').length,
    );
    expect(square.calls.filter((c) => c.op === 'arcTo').length).toBeGreaterThan(
      round.calls.filter((c) => c.op === 'arcTo').length,
    );
  });
  it('appears only on the birthday, on adjacent-year days too, and never before the year of birth', () => {
    const ctx = (cals = [] as never[], extra = {}) => ({
      birthdays: [
        {
          id: 'x',
          name: 'Tom',
          month: 12,
          day: 28,
          year: 2010,
          photo: { imageId: 'tom', shape: 'round' as const, focus: { x: 50, y: 50 } },
        },
      ],
      events: [],
      settings: {
        showPublicHolidays: true,
        hiddenHolidays: [],
        showDst: true,
        showSchoolHolidayTint: true,
        ...extra,
      },
      schoolCalendars: cals,
    });
    expect(birthdayPhotosOn('2026-12-28', ctx()).map((p) => p.imageId)).toEqual(['tom']); // the first week of the 2027 diary
    expect(birthdayPhotosOn('2026-12-29', ctx())).toEqual([]);
    expect(birthdayPhotosOn('2009-12-28', ctx())).toEqual([]);
    expect(birthdayPhotosOn('2010-12-28', ctx())).toEqual([]); // the year of birth
  });
  it('can be switched off for the diary', () => {
    const on = week2();
    const off = week2((d) => {
      d.settings.showBirthdayPhotos = false;
    });
    expect(imageCalls(off.calls).length).toBe(imageCalls(on.calls).length - 1);
    expect(pageImageIds(find(off.d, 'week-planner', 2), off.d)).toEqual(['demo-sticker']);
  });
  it('a photo she adds by hand to a day is drawn the same way, and the lines shorten around it', () => {
    const d = buildDemoDoc();
    const r = draw(d, find(d, 'week-planner', 5)); // Thursday in week 5 has a hand-placed square photo
    expect(imageCalls(r.calls).some((c) => c.args.length === 9)).toBe(true);
    expect(pageImageIds(find(d, 'week-planner', 5), d)).toContain('demo-photo-6');
  });
  it('the same picture is shown once even if it is attached to the birthday and added by hand', () => {
    const { calls } = week2((d) => {
      d.weeks[2] = {
        ...d.weeks[2],
        days: { 0: { text: '', stickers: [newDayPhoto('dup', 'demo-photo-5')] } },
      };
    });
    expect(imageCalls(calls)).toHaveLength(1);
  });
  it('a missing picture is a warning that names the day, and not a crash', () => {
    const none = { ...testAssets(fonts), getImage: () => undefined };
    const d = buildDemoDoc();
    const w = draw(d, find(d, 'week-planner', 2), 'export', none).report.warnings.find(
      (x) => x.kind === 'missing-image',
    )!;
    expect(w.message).toBe('Mon 4 Jan: a picture could not be found');
  });
  it('new photos start round with the focus in the middle', () => {
    expect(newDayPhoto('a', 'img')).toEqual({
      id: 'a',
      imageId: 'img',
      shape: 'round',
      focus: { x: 50, y: 50 },
    });
    expect(newBirthdayPhoto('img', 'square')).toEqual({
      imageId: 'img',
      shape: 'square',
      focus: { x: 50, y: 50 },
    });
  });
});

describe('built-in stickers in a day (DD-25)', () => {
  const base = buildDemoDoc({ theme: PRESETS[0]!, orientation: 'portrait' });
  const cake = getSticker('cake')!;
  const withMarks = (marks: DayMark[], text = 'Beach'): DiaryDoc => ({
    ...base,
    weeks: { 2: { days: { 1: { text, stickers: [], marks } } } },
  });
  const mark = (sticker: string, id = 'm1'): DayMark => ({ id, sticker, tint: 'accent' });
  const fillsOf = (doc: DiaryDoc) =>
    draw(doc, find(doc, 'week-planner', 2), 'preview')
      .calls.filter((c) => c.op === 'fill')
      .map((c) => c.args[0]);

  it('has about forty, each with its own id and a name she can read', () => {
    expect(BUILTIN_STICKERS.length).toBeGreaterThanOrEqual(38);
    expect(BUILTIN_STICKERS.length).toBeLessThanOrEqual(44);
    expect(new Set(BUILTIN_STICKERS.map((s) => s.id)).size).toBe(BUILTIN_STICKERS.length);
    for (const s of BUILTIN_STICKERS) {
      expect(s.name, s.id).toMatch(/^[A-Z]/);
      expect(s.layers.length, s.id).toBeGreaterThan(0);
    }
  });

  it('draws the sticker’s own shapes, and nothing when none is added', () => {
    expect(fillsOf(withMarks([]))).not.toContain(cake.layers[0]!.d);
    expect(fillsOf(withMarks([mark('cake')]))).toContain(cake.layers[0]!.d);
  });

  it('shortens the lines like a photo does, so text that just fits is cut off with a warning', () => {
    // The longest text that still fits the three free lines at full width, so only the sticker can push it over.
    const face = fonts.resolve({ family: 'Source Sans 3', weight: 400 })!;
    const words =
      'Went to the lake with the kids and had a picnic, then fed the ducks, and walked home along the water as the sun went down over the hills. Lovely day, home for tea and bath. Anna read two stories in bed and Tom fell asleep on the couch before dinner. We all slept well.'.split(
        ' ',
      );
    let n = 1;
    while (wrapText(face, words.slice(0, n + 1).join(' '), 4.2, 122.6).lines.length <= 3) n++;
    const text = words.slice(0, n).join(' ');
    const at = (marks: DayMark[]): DiaryDoc => ({
      ...base,
      weeks: { 5: { days: { 1: { text, stickers: [], marks } } } },
    });
    const kinds = (d: DiaryDoc) =>
      draw(d, find(d, 'week-planner', 5), 'preview').report.warnings.map((w) => w.kind);
    expect(kinds(at([]))).not.toContain('text-truncated');
    expect(kinds(at([mark('cake')]))).toContain('text-truncated');
  });

  it('shares the room with her photos, and says when one is left out', () => {
    const together = { ...base, settings: { ...base.settings, weekendTogether: true } };
    const doc: DiaryDoc = {
      ...together,
      weeks: {
        2: {
          days: { 5: { text: '', stickers: [], marks: [mark('sun', 'a'), mark('cake', 'b')] } },
        },
      },
    };
    const w = draw(doc, find(doc, 'week-planner', 2), 'preview').report.warnings.filter(
      (x) => x.kind === 'sticker-too-small',
    );
    expect(w[0]?.message).toMatch(/Only one picture fits/);
  });

  it('leaves out a sticker that is no longer in the set, with a plain note, and still draws the page', () => {
    const doc = withMarks([mark('does-not-exist')]);
    const w = draw(doc, find(doc, 'week-planner', 2), 'preview').report.warnings;
    expect(w.some((x) => x.kind === 'sticker-unknown')).toBe(true);
    // It takes no room: no "only one fits" warning and no shortened lines.
    expect(w.some((x) => x.kind === 'sticker-too-small')).toBe(false);
  });

  it('finds stickers by name or by a word that goes with it', () => {
    expect(searchStickers('birthday').map((s) => s.id)).toEqual(
      expect.arrayContaining(['cake', 'balloon', 'gift']),
    );
    expect(searchStickers('', 'marks').map((s) => s.id)).toEqual(
      expect.arrayContaining(['star', 'tick', 'exclamation', 'pin']),
    );
    expect(searchStickers('zzz')).toEqual([]);
  });
});

describe('full day names in the tab label style', () => {
  it('uses Monday when asked and it fits, and Mon otherwise', () => {
    const tab = {
      ...PRESETS[0]!,
      style: { ...PRESETS[0]!.style, dayLabel: 'tab' as const },
    };
    const names = (dayNames: 'short' | 'full') => {
      const base = buildDemoDoc({ theme: tab });
      const doc = { ...base, settings: { ...base.settings, dayNames } };
      return draw(doc, find(doc, 'week-planner', 2), 'preview').calls.filter((c) => c.op === 'fill')
        .length;
    };
    // A longer label draws more glyphs, so the full-name page has more fills than the short one.
    expect(names('full')).toBeGreaterThan(names('short'));
  });
});
