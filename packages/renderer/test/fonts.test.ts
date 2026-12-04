import { describe, expect, it } from 'vitest';
import { drawText, type TextHost } from '../src/fonts/draw.js';
import {
  MissingFontError,
  inkExtent,
  measure,
  truncateToWidth,
  wrapText,
} from '../src/fonts/engine.js';
import { loadPresetFonts, recordingContext } from './helpers.js';

const fonts = loadPresetFonts();
const face = (family: string, weight = 400, italic = false) =>
  fonts.resolve({ family, weight, italic })!;

describe('font resolution', () => {
  it('finds every M1 preset family', () => {
    for (const f of [
      'Playfair Display',
      'Source Sans 3',
      'Lora',
      'Lato',
      'Caveat',
      'Cormorant Garamond',
      'Nunito',
      'Inter',
    ]) {
      expect(fonts.has(f), f).toBe(true);
    }
  });
  it('uses the upright face when a family has no italic (never a faked slant)', () => {
    const f = fonts.resolve({ family: 'Inter', weight: 400, italic: true })!;
    expect(f.italic).toBe(false);
  });
  it('picks the nearest weight', () => {
    expect(fonts.resolve({ family: 'Inter', weight: 500 })!.weight).toBeOneOf([400, 600]);
    expect(fonts.resolve({ family: 'Inter', weight: 800 })!.weight).toBe(700);
  });
  it('returns nothing for a family that is not loaded', () => {
    expect(fonts.resolve({ family: 'Nope Sans', weight: 400 })).toBeUndefined();
  });
});

describe('shaping', () => {
  it('applies kerning (Playfair "AVAWAY" is narrower than its letters added up)', () => {
    const f = face('Playfair Display', 700);
    const text = 'AVAWAY Ta To Yo';
    const kerned = measure(f, text, 100);
    const unkerned = Array.from(text).reduce((sum, ch) => sum + measure(f, ch, 100), 0);
    expect(kerned).toBeLessThan(unkerned - 5);
    // Matches what Chromium and Skia measured for the same font file in the Phase 0 comparison.
    expect(kerned).toBeCloseTo(797.4, 0);
  });
  it('applies ligatures (Caveat "fi" becomes one glyph)', () => {
    const f = face('Caveat');
    const text = 'office fi fl';
    expect(f.shape(text).glyphs.length).toBeLessThan(Array.from(text).length);
  });
  it('measures the same every time (cached shaping is deterministic)', () => {
    const f = face('Lora');
    const a = measure(f, "Anna's swimming lesson", 4);
    const b = measure(f, "Anna's swimming lesson", 4);
    expect(a).toBe(b);
  });
  it('reports ink extents that include overhang', () => {
    const ink = inkExtent(face('Playfair Display', 700), 'W', 20)!;
    expect(ink.right).toBeGreaterThan(ink.left);
  });
});

describe('truncateToWidth (G-05)', () => {
  const f = face('Source Sans 3');
  it('leaves text that fits alone', () => {
    expect(truncateToWidth(f, 'Dentist', 4, 50)).toEqual({ text: 'Dentist', truncated: false });
  });
  it('cuts long text with an ellipsis that fits the width', () => {
    const long = 'Dentist then parent-teacher night and a very long list of other things to do';
    const r = truncateToWidth(f, long, 4, 40);
    expect(r.truncated).toBe(true);
    expect(r.text.endsWith('…')).toBe(true);
    expect(measure(f, r.text, 4)).toBeLessThanOrEqual(40);
    expect(measure(f, r.text, 4)).toBeGreaterThan(30); // keeps as much as fits
  });
  it('returns nothing when even the ellipsis does not fit', () => {
    expect(truncateToWidth(f, 'Dentist', 4, 0.5).text).toBe('');
  });
});

describe('wrapText', () => {
  const f = face('Caveat');
  const sample =
    'Swimming at the pool then dinner with Nan and Pop, and a very long note about the weekend plans';
  it('breaks by word and every line fits', () => {
    const { lines, truncated } = wrapText(f, sample, 5, 60);
    expect(truncated).toBe(false);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(measure(f, l, 5)).toBeLessThanOrEqual(60);
    expect(lines.join(' ')).toBe(sample);
  });
  it('is deterministic', () => {
    expect(wrapText(f, sample, 5, 60)).toEqual(wrapText(f, sample, 5, 60));
  });
  it('shortens lines around a sticker (width depends on the line)', () => {
    const narrowAt = (i: number) => (i < 2 ? 30 : 60);
    const { lines } = wrapText(f, sample, 5, narrowAt);
    lines.forEach((l, i) => expect(measure(f, l, 5)).toBeLessThanOrEqual(narrowAt(i)));
  });
  it('cuts off the last allowed line with an ellipsis and says so', () => {
    const r = wrapText(f, sample, 5, 60, { maxLines: 2 });
    expect(r.lines).toHaveLength(2);
    expect(r.truncated).toBe(true);
    expect(r.lines[1]!.endsWith('…')).toBe(true);
    expect(measure(f, r.lines[1]!, 5)).toBeLessThanOrEqual(60);
  });
  it('does not mark text that fits as truncated', () => {
    expect(wrapText(f, 'Short note', 5, 60, { maxLines: 3 })).toEqual({
      lines: ['Short note'],
      truncated: false,
    });
  });
  it('splits a word that is wider than the line', () => {
    const { lines } = wrapText(f, 'Supercalifragilisticexpialidocious', 5, 25);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(measure(f, l, 5)).toBeLessThanOrEqual(25);
    expect(lines.join('')).toBe('Supercalifragilisticexpialidocious');
  });
  it('keeps explicit newlines', () => {
    expect(wrapText(f, 'one\ntwo', 5, 60).lines).toEqual(['one', 'two']);
  });
});

describe('drawText', () => {
  const make = (
    strict: boolean,
  ): { host: TextHost; calls: ReturnType<typeof recordingContext>['calls'] } => {
    const { ctx, calls } = recordingContext();
    return {
      host: { ctx, fonts, createPath: (svg) => ({ svg }) as unknown as Path2D, strict },
      calls,
    };
  };
  const ref = { family: 'Lora', weight: 400 };

  it('fills one outline per visible glyph and none for spaces', () => {
    const { host, calls } = make(true);
    drawText(host, ref, 'a b', 10, 20, 4, '#000');
    expect(calls.filter((c) => c.op === 'fill')).toHaveLength(2);
  });
  it('throws a plain-English error for a missing font when exporting (strict)', () => {
    const { host } = make(true);
    expect(() =>
      drawText(host, { family: 'Nope Sans', weight: 400 }, 'Hi', 0, 0, 4, '#000'),
    ).toThrow(MissingFontError);
    expect(() =>
      drawText(host, { family: 'Nope Sans', weight: 400 }, 'Hi', 0, 0, 4, '#000'),
    ).toThrow(/isn't available/);
  });
  it('records the missing font and draws nothing in preview', () => {
    const { host, calls } = make(false);
    const lib = loadPresetFonts();
    drawText({ ...host, fonts: lib }, { family: 'Nope Sans', weight: 400 }, 'Hi', 0, 0, 4, '#000');
    expect(calls).toHaveLength(0);
    expect(lib.missing.has('Nope Sans')).toBe(true);
  });
  it('shifts a run right so overhanging ink stays inside the box (G-01)', () => {
    const { host, calls } = make(true);
    drawText(host, { family: 'Playfair Display', weight: 700 }, 'W', 15, 30, 9, '#000', {
      clamp: { minX: 15, maxX: 100 },
    });
    const firstTranslate = calls.find((c) => c.op === 'translate')!;
    const ink = inkExtent(fonts.resolve({ family: 'Playfair Display', weight: 700 })!, 'W', 9)!;
    expect(firstTranslate.args[0]! + ink.left).toBeGreaterThanOrEqual(15 - 1e-9);
  });
});

describe('ink stays inside the box in both directions (G-01)', () => {
  it('moves a line with a descender up so its ink stops at the bottom edge', () => {
    const { ctx, calls } = recordingContext();
    const host: TextHost = {
      ctx,
      fonts,
      createPath: (svg) => svg as unknown as Path2D,
      strict: true,
    };
    const ref = { family: 'Caveat', weight: 400 };
    const f = fonts.resolve(ref)!;
    const ink = inkExtent(f, 'gypsy', 5.4)!;
    expect(ink.bottom).toBeGreaterThan(0.5); // Caveat's g, y and p hang below the baseline
    const bottom = 100;
    drawText(host, ref, 'gypsy', 10, bottom - 0.2, 5.4, '#000', {
      clamp: { minX: 0, maxX: 200, minY: 0, maxY: bottom },
    });
    const y = calls.find((c) => c.op === 'translate')!.args[1] as number;
    expect(y + ink.bottom).toBeLessThanOrEqual(bottom + 1e-9);
    expect(y).toBeLessThan(bottom - 0.2); // it moved up
  });
  it('leaves text alone when its ink already fits', () => {
    const { ctx, calls } = recordingContext();
    const host: TextHost = {
      ctx,
      fonts,
      createPath: (svg) => svg as unknown as Path2D,
      strict: true,
    };
    drawText(host, { family: 'Lora', weight: 400 }, 'Hello', 10, 50, 4, '#000', {
      clamp: { minX: 0, maxX: 200, minY: 0, maxY: 100 },
    });
    expect(calls.find((c) => c.op === 'translate')!.args[1]).toBe(50);
  });
});
