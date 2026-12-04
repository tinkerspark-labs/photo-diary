import type { PageContext } from '../context.js';
import { drawText } from '../fonts/draw.js';
import { measure, wrapText, type FontFace } from '../fonts/engine.js';
import type { Box } from '../print/geometry.js';
import { fillBox, inset, strokeBox, strokeRule } from './primitives.js';

/**
 * The print-check spread (proof only, DD-17). It is real printed content, not a preview overlay.
 * Page 1 of 2 checks colour and type; page 2 of 2 checks size, edges and line weights. Her printer
 * can then be judged by eye before the full order: are the greys, skin tones and small text
 * right, is the page at its true size, and how much edge does the printer really leave blank?
 */
const GREY_STEPS = [0, 2, 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
const SKIN_TONES = ['#f6dcc9', '#efc4a4', '#deaa82', '#c68a5c', '#9a6440', '#5f3b27'];
const TEXT_SIZES_PT = [6, 7, 8, 9, 10, 12];
const LINE_WEIGHTS_MM = [0.1, 0.15, 0.2, 0.25, 0.35, 0.5];
const PT_MM = 25.4 / 72;
const SAMPLES = [
  'The quick brown fox jumps over the lazy dog 0123456789',
  'The quick brown fox jumps over the lazy dog',
  'The quick brown fox jumps over',
  'The quick brown fox',
  'Quick brown fox',
];

/** The longest sample sentence that fits in `maxWidth` mm at this size, so a big size never spills into its label. */
export function pickSample(face: FontFace, sizeMm: number, maxWidth: number): string {
  return SAMPLES.find((s) => measure(face, s, sizeMm) <= maxWidth) ?? SAMPLES[SAMPLES.length - 1]!;
}

export function drawPrintCheck(pc: PageContext, part: 0 | 1): void {
  if (part === 0) drawColourAndType(pc);
  else drawSizeAndEdges(pc);
}

const grey = (percentBlack: number): string => {
  const v = Math.round(255 * (1 - percentBlack / 100));
  return `rgb(${v}, ${v}, ${v})`;
};

/** A length for the printed instructions: "123" for a whole number, "122.6" otherwise. */
export function mmLabel(mm: number): string {
  return Number.isInteger(Math.round(mm * 10) / 10)
    ? String(Math.round(mm))
    : (Math.round(mm * 10) / 10).toFixed(1);
}

function heading(pc: PageContext, title: string, sub: string, box: Box): number {
  const { ink, muted } = pc.theme.colours;
  pc.text(pc.theme.fonts.heading, title, box.x, box.y + 7, 6.6, ink);
  pc.text(pc.theme.fonts.body, sub, box.x, box.y + 12.2, 3.1, muted);
  return box.y + 17;
}

function sectionLabel(pc: PageContext, text: string, box: Box, y: number): void {
  pc.text(
    { ...pc.theme.fonts.label, weight: 600 },
    text.toUpperCase(),
    box.x,
    y,
    2.7,
    pc.theme.colours.muted,
    {
      tracking: 0.35,
    },
  );
}

/** Warns, in plain English, when a print-check page needed more room than the safe box has. */
function checkRoom(pc: PageContext, bottom: number): void {
  if (bottom > pc.safe.y + pc.safe.h + 1e-6) {
    pc.warn(
      'text-truncated',
      'The print check ran out of room on the page, so some of it is cut off',
    );
  }
}

// Each section draws into a column and returns the y it ended at, so the page can be laid out as one
// column (portrait) or two (landscape) and can tell when it has run out of room.
function coloursSection(pc: PageContext, box: Box, y: number): number {
  const { ctx, theme } = pc;
  const c = theme.colours;
  const small = { ...theme.fonts.body, weight: 400 };
  sectionLabel(pc, 'Colours', box, y + 4);
  const swatches: [string, string][] = [
    ['Text', c.ink],
    ['Labels', c.muted],
    ['Accent', c.accent],
    ['Writing line', c.line],
    ['Panel tint', c.panel],
    ['Entries', c.entry],
  ];
  const sw = (box.w - 2 * 4) / 3;
  swatches.forEach(([name, hex], i) => {
    const x = box.x + (i % 3) * (sw + 4);
    const top = y + 7 + Math.floor(i / 3) * 21;
    fillBox(ctx, { x, y: top, w: sw, h: 13 }, hex);
    strokeBox(ctx, { x, y: top, w: sw, h: 13 }, 'rgb(200, 200, 200)', 0.15);
    pc.text(small, `${name} ${hex}`, x, top + 16.8, 2.5, c.ink);
  });
  return y + 7 + 21 * 2 + 1;
}

function greysSection(pc: PageContext, box: Box, y: number): number {
  const { ctx, theme } = pc;
  const c = theme.colours;
  const small = { ...theme.fonts.body, weight: 400 };
  // A ramp from white to black. The lightest steps should still be told apart from the paper.
  sectionLabel(pc, 'Greys (percent black)', box, y + 3);
  const gw = box.w / GREY_STEPS.length;
  GREY_STEPS.forEach((p, i) => {
    fillBox(ctx, { x: box.x + i * gw, y: y + 5.5, w: gw, h: 11 }, grey(p));
    pc.text(small, String(p), box.x + i * gw + gw / 2, y + 19.6, 2.2, c.ink, { align: 'center' });
  });
  strokeBox(ctx, { x: box.x, y: y + 5.5, w: box.w, h: 11 }, 'rgb(200, 200, 200)', 0.15);
  return y + 24;
}

function skinSection(pc: PageContext, box: Box, y: number): number {
  // Skin tones: they should look natural, not grey, orange or pink.
  sectionLabel(pc, 'Skin tones (should look natural)', box, y + 3);
  const kw = box.w / SKIN_TONES.length;
  SKIN_TONES.forEach((hex, i) =>
    fillBox(pc.ctx, { x: box.x + i * kw, y: y + 5.5, w: kw, h: 12 }, hex),
  );
  return y + 23;
}

function textSection(pc: PageContext, box: Box, y: number): number {
  const { ctx, theme } = pc;
  const c = theme.colours;
  const small = { ...theme.fonts.body, weight: 400 };
  // Text ladder: the smallest size that still reads well on this paper.
  sectionLabel(pc, 'Text sizes', box, y + 3);
  let ty = y + 7;
  for (const pt of TEXT_SIZES_PT) {
    const size = pt * PT_MM;
    ty += size * 1.15;
    const face = pc.face(theme.fonts.body);
    const sample = face ? pickSample(face, size, box.w - 14) : SAMPLES[0]!;
    pc.text(theme.fonts.body, sample, box.x, ty, size, c.ink);
    pc.text(small, `${pt} pt`, box.x + box.w, ty, 2.4, c.muted, { align: 'right' });
    ty += size * 0.45;
  }
  // White on dark, which is where fine text fills in first.
  const band = { x: box.x, y: ty + 2, w: box.w, h: 8 };
  fillBox(ctx, band, c.ink);
  pc.text(
    theme.fonts.body,
    'White text on the text colour, 8 pt',
    band.x + 2,
    band.y + 5.3,
    8 * PT_MM,
    '#ffffff',
  );
  return band.y + band.h;
}

function drawColourAndType(pc: PageContext): void {
  const S = pc.safe;
  const y0 = heading(
    pc,
    'Print check',
    '1 of 2: colour and type. This page is for the proof only.',
    S,
  );
  if (pc.doc.orientation === 'landscape') {
    // A wide page has no height to stack everything in: colours, greys and skin tones on the left,
    // the text ladder on the right.
    const gap = 8;
    const left: Box = { x: S.x, y: y0, w: (S.w - gap) / 2, h: S.y + S.h - y0 };
    const right: Box = { ...left, x: S.x + left.w + gap };
    let y = coloursSection(pc, left, y0);
    y = greysSection(pc, left, y);
    y = skinSection(pc, left, y);
    checkRoom(pc, Math.max(y, textSection(pc, right, y0)));
    return;
  }
  const box: Box = { x: S.x, y: y0, w: S.w, h: S.y + S.h - y0 };
  let y = coloursSection(pc, box, y0);
  y = greysSection(pc, box, y);
  y = skinSection(pc, box, y);
  checkRoom(pc, textSection(pc, box, y));
}

function drawSizeAndEdges(pc: PageContext): void {
  const S = pc.safe;
  // The text sits just inside the solid safe-box outline, not on it, so no letter is struck through.
  const T = inset(S, 2);
  const { ctx, theme, boxes, opts } = pc;
  const c = theme.colours;
  const small = { ...theme.fonts.body, weight: 400 };
  const trim = boxes.trim;
  const pe = opts.profile.printerEdge;

  // Millimetre rulers on all four sides, running right to the page edge. The first mark you can
  // see shows how much edge the printer leaves blank.
  ctx.save();
  ctx.strokeStyle = c.ink;
  ctx.lineWidth = 0.15;
  const tick = (mm: number) => (mm % 10 === 0 ? 4.5 : mm % 5 === 0 ? 3 : 1.8);
  const rule = (length: number, draw: (pos: number, len: number) => void) => {
    for (let mm = 0; mm <= length; mm++) draw(mm, tick(mm));
  };
  ctx.beginPath();
  rule(trim.w, (mm, len) => {
    ctx.moveTo(trim.x + mm, trim.y);
    ctx.lineTo(trim.x + mm, trim.y + len);
    ctx.moveTo(trim.x + mm, trim.y + trim.h);
    ctx.lineTo(trim.x + mm, trim.y + trim.h - len);
  });
  rule(trim.h, (mm, len) => {
    ctx.moveTo(trim.x, trim.y + mm);
    ctx.lineTo(trim.x + len, trim.y + mm);
    ctx.moveTo(trim.x + trim.w, trim.y + mm);
    ctx.lineTo(trim.x + trim.w - len, trim.y + mm);
  });
  ctx.stroke();
  ctx.restore();
  // Numbers every 10 mm, in millimetres from the corner, drawn directly because they sit outside the safe box.
  for (let mm = 10; mm < trim.w; mm += 10) {
    drawText(pc.host, small, String(mm), trim.x + mm, trim.y + 8.2, 2.1, c.ink, {
      align: 'center',
    });
    drawText(pc.host, small, String(mm), trim.x + mm, trim.y + trim.h - 5.4, 2.1, c.ink, {
      align: 'center',
    });
  }
  for (let mm = 10; mm < trim.h; mm += 10) {
    drawText(pc.host, small, String(mm), trim.x + 5.6, trim.y + mm + 0.7, 2.1, c.ink);
    drawText(pc.host, small, String(mm), trim.x + trim.w - 5.6, trim.y + mm + 0.7, 2.1, c.ink, {
      align: 'right',
    });
  }

  let y = heading(
    pc,
    'Print check',
    '2 of 2: size, edges and lines. This page is for the proof only.',
    T,
  );

  // Plain-English instructions.
  const face = pc.face(theme.fonts.body);
  const notes = [
    `1. Actual size. The bar below should measure ${mmLabel(S.w)} mm. If it doesn't, the page was shrunk or stretched. Ask for Actual size (100%), not Fit to page.`,
    `2. Edges. The rulers run right to the edge of the page. The first mark you can see shows how much edge the printer leaves blank. We expect ${pe} mm.`,
    '3. Lines. Text stays inside the solid line. The dashed line is where we expect printing to start.',
  ];
  if (face) {
    for (const note of notes) {
      const wrapped = wrapText(face, note, 3.1, T.w);
      for (const line of wrapped.lines) {
        pc.text(theme.fonts.body, line, T.x, y + 3.1, 3.1, c.ink);
        y += 4.2;
      }
      y += 1.4;
    }
  }

  // The actual-size bar.
  y += 3;
  ctx.save();
  ctx.strokeStyle = c.ink;
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  ctx.moveTo(S.x, y);
  ctx.lineTo(S.x + S.w, y);
  ctx.moveTo(S.x, y - 2.2);
  ctx.lineTo(S.x, y + 2.2);
  ctx.moveTo(S.x + S.w, y - 2.2);
  ctx.lineTo(S.x + S.w, y + 2.2);
  ctx.stroke();
  ctx.restore();
  pc.text(
    { ...theme.fonts.label, weight: 600 },
    `${Math.round(S.w)} mm`,
    S.x + S.w / 2,
    y - 1.6,
    3.2,
    c.ink,
    {
      align: 'center',
    },
  );
  y += 8;

  // Line weights: which thin lines survive this printer.
  pc.text({ ...theme.fonts.label, weight: 600 }, 'LINE WEIGHTS', T.x, y + 2, 2.7, c.muted, {
    tracking: 0.35,
  });
  y += 5;
  for (const w of LINE_WEIGHTS_MM) {
    strokeRule(ctx, 'solid', T.x, T.x + 70, y, c.ink, w);
    pc.text(small, `${w.toFixed(2)} mm`, T.x + 74, y + 0.9, 2.5, c.ink);
    y += 4.4;
  }
  strokeRule(ctx, 'solid', T.x, T.x + 70, y, c.line, 0.2);
  pc.text(small, `Writing line ${c.line}, 0.20 mm`, T.x + 74, y + 0.9, 2.5, c.ink);
  y += 8;

  // The theme's fonts.
  pc.text({ ...theme.fonts.label, weight: 600 }, 'FONTS', T.x, y + 2, 2.7, c.muted, {
    tracking: 0.35,
  });
  y += 4;
  for (const role of ['heading', 'label', 'body', 'entry'] as const) {
    const ref = theme.fonts[role];
    const name = `${ref.family}${ref.weight >= 600 ? ' bold' : ''}`;
    y += 5.2;
    pc.text(small, role, T.x, y, 2.4, c.muted);
    pc.text(ref, `${name}: Aa Bb Cc 0123`, T.x + 14, y, 4.2, role === 'entry' ? c.entry : c.ink);
  }

  checkRoom(pc, y);

  // The safe line (solid) and the print start (dashed), drawn as real lines so they can be measured.
  strokeBox(ctx, S, c.ink, 0.25);
  ctx.save();
  ctx.setLineDash([1.6, 1.2]);
  ctx.strokeStyle = c.ink;
  ctx.lineWidth = 0.25;
  ctx.strokeRect(boxes.printable.x, boxes.printable.y, boxes.printable.w, boxes.printable.h);
  ctx.restore();
}
