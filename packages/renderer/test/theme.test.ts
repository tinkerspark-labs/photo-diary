import { describe, expect, it } from 'vitest';
import {
  CLASSIC,
  OFFICEWORKS_BOUND,
  PRESETS,
  linesPerDay,
  validateTheme,
  type Theme,
} from '../src/index.js';
import { contrast, mix, parseHex } from '../src/theme/color.js';
import { LINE_LIGHTEST, LINE_MIN_CONTRAST } from '../src/theme/validate.js';
import { lineWidthMm } from '../src/layout/primitives.js';

const withStyle = (o: Partial<Theme['style']>): Theme => ({
  ...CLASSIC,
  style: { ...CLASSIC.style, ...o },
});
const codes = (t: Theme) => validateTheme(t, OFFICEWORKS_BOUND).map((i) => i.code);

describe('colour maths', () => {
  it('matches the known contrast of black and white (21:1) and identical colours (1:1)', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777', '#777')).toBeCloseTo(1, 5);
  });
  it('parses short and long hex and mixes colours', () => {
    expect(parseHex('#fff')).toEqual([255, 255, 255]);
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(() => parseHex('red')).toThrow();
  });
});

describe('preset themes (print checks)', () => {
  it('has the sixteen presets, the four from M1 first', () => {
    expect(PRESETS.map((p) => p.id)).toEqual([
      'classic',
      'farmhouse',
      'blush',
      'modern',
      'coastal',
      'botanical',
      'terracotta',
      'scandi',
      'notebook',
      'vintage',
      'eucalyptus',
      'lavender',
      'golden-hour',
      'midnight',
      'playful',
      'bold-mono',
    ]);
  });
  for (const theme of PRESETS) {
    it(`${theme.name}: ink 7:1, accent and labels 3:1, lines light but visible, 3 free lines everywhere`, () => {
      expect(validateTheme(theme, OFFICEWORKS_BOUND)).toEqual([]);
      expect(contrast(theme.colours.ink, '#ffffff')).toBeGreaterThanOrEqual(7);
      expect(contrast(theme.colours.accent, '#ffffff')).toBeGreaterThanOrEqual(3);
      expect(contrast(theme.colours.muted, '#ffffff')).toBeGreaterThanOrEqual(3);
      const line = contrast(theme.colours.line, '#ffffff');
      expect(line).toBeGreaterThan(1.4);
      expect(line).toBeLessThan(4);
      for (const l of linesPerDay(theme, OFFICEWORKS_BOUND))
        expect(l.freeLines).toBeGreaterThanOrEqual(3);
    });
    it(`${theme.name}: the writing area stays pale (panel colour is a very light tint)`, () => {
      expect(contrast(theme.colours.panel, '#ffffff')).toBeLessThan(1.25);
      expect(contrast(theme.colours.ink, theme.colours.panel)).toBeGreaterThanOrEqual(6.5);
    });
  }
});

describe('validateTheme warnings', () => {
  it('warns about 7 mm and 8 mm spacing where free lines drop below 3', () => {
    const seven = validateTheme(withStyle({ lineSpacingMm: 7 }), OFFICEWORKS_BOUND).filter(
      (i) => i.code === 'free-lines',
    );
    expect(seven.map((i) => i.message)).toEqual([
      expect.stringContaining('In portrait, each day has only 2 free writing lines'),
    ]);
    const eight = validateTheme(withStyle({ lineSpacingMm: 8 }), OFFICEWORKS_BOUND).filter(
      (i) => i.code === 'free-lines',
    );
    expect(eight).toHaveLength(3);
    expect(eight.map((i) => i.message).join(' ')).toContain('landscape two-column');
    // The weekend side by side layout has taller blocks, so 7 mm is fine there and only 8 mm warns.
    expect(eight.map((i) => i.message).join(' ')).toContain('weekend side by side');
    expect(seven.map((i) => i.message).join(' ')).not.toContain('weekend side by side');
  });
  it('warns when colours are too light', () => {
    expect(codes({ ...CLASSIC, colours: { ...CLASSIC.colours, ink: '#888888' } })).toContain(
      'ink-contrast',
    );
    expect(codes({ ...CLASSIC, colours: { ...CLASSIC.colours, accent: '#e0e0a0' } })).toContain(
      'accent-contrast',
    );
    expect(codes({ ...CLASSIC, colours: { ...CLASSIC.colours, line: '#f4f4f4' } })).toContain(
      'line-too-light',
    );
    expect(codes({ ...CLASSIC, colours: { ...CLASSIC.colours, line: '#333333' } })).toContain(
      'line-too-dark',
    );
  });
  it('warns about a heavy weekend tint, because she writes over it', () => {
    const heavy = withStyle({ weekendTint: 'very-light' });
    expect(codes({ ...heavy, colours: { ...heavy.colours, panel: '#cccccc' } })).toContain(
      'tint-not-pale',
    );
  });
  it('warns about a very thin entry font', () => {
    expect(
      codes({ ...CLASSIC, fonts: { ...CLASSIC.fonts, entry: { family: 'Inter', weight: 200 } } }),
    ).toContain('thin-font');
  });
  it('checks each weekday colour when a theme gives every day its own', () => {
    const t = withStyle({ dayColours: 'per-day' });
    expect(codes(t)).toContain('day-colours'); // no colours given
    const good = ['#9a3412', '#a16207', '#166534', '#0f766e', '#1d4ed8', '#6d28d9', '#be185d'];
    expect(codes({ ...t, colours: { ...t.colours, days: good } })).not.toContain('day-colours');
    const pale = [...good.slice(0, 6), '#ffe08a'];
    expect(codes({ ...t, colours: { ...t.colours, days: pale } })).toContain('day-colours');
  });
  it('rejects spacing under 6 mm', () => {
    expect(codes(withStyle({ lineSpacingMm: 5 as 6 }))).toContain('line-spacing');
  });
});

describe('cover contrast has its own code', () => {
  it('reports hard-to-read cover text as "cover-contrast", separately from body text', () => {
    const t: Theme = {
      ...CLASSIC,
      colours: { ...CLASSIC.colours, ink: '#6a6a6a', coverBg: '#d8d0b8' },
    };
    const found = validateTheme(t, OFFICEWORKS_BOUND).map((i) => i.code);
    expect(found).toContain('cover-contrast');
    expect(found).toContain('ink-contrast'); // #6a6a6a on white is under 7:1 too, but that is a separate entry
  });
});

describe('writing lines: print-safety rule (no lighter than #BFBFBF, 0.2 mm)', () => {
  it('the rule is #BFBFBF itself', () => {
    expect(LINE_LIGHTEST).toBe('#bfbfbf');
    expect(LINE_MIN_CONTRAST).toBeCloseTo(contrast('#bfbfbf', '#ffffff'), 9);
  });
  it('flags a line colour even slightly lighter, and accepts #BFBFBF and darker', () => {
    const line = (c: string) => codes({ ...CLASSIC, colours: { ...CLASSIC.colours, line: c } });
    expect(line('#c0c0c0')).toContain('line-too-light');
    expect(line('#cfcdc6')).toContain('line-too-light'); // Classic's old line colour
    expect(line('#bfbfbf')).not.toContain('line-too-light');
    expect(line('#b0b0b0')).not.toContain('line-too-light');
    expect(line('#202020')).toContain('line-too-dark'); // but not so dark that writing over it is hard
  });
  for (const theme of PRESETS) {
    it(`${theme.name}: lines at 0.2 mm, no lighter than #BFBFBF, still light enough to write over`, () => {
      expect(lineWidthMm(theme.style.lineWeight)).toBe(0.2);
      const c = contrast(theme.colours.line, '#ffffff');
      expect(c).toBeGreaterThanOrEqual(LINE_MIN_CONTRAST - 1e-9);
      expect(c).toBeLessThan(4);
    });
  }
});

describe('typed entries look different from the labels', () => {
  it('Classic: 90% of the label size, in the soft ink #2F3E55', () => {
    expect(CLASSIC.colours.entry).toBe('#2f3e55');
    expect(CLASSIC.style.entrySizeMm).toBe(3.8);
    expect(CLASSIC.style.entrySizeMm / 4.2).toBeCloseTo(0.9, 1);
  });
  for (const theme of PRESETS) {
    it(`${theme.name}: its own entry ink (not the label ink), readable in print`, () => {
      expect(theme.colours.entry).not.toBe(theme.colours.ink);
      expect(contrast(theme.colours.entry, '#ffffff')).toBeGreaterThanOrEqual(7);
      // A handwriting font has a small x-height, so it is allowed to be larger than a sans at 90%.
      const handwriting = [
        'Caveat',
        'Patrick Hand',
        'Kalam',
        'Shadows Into Light',
        'Indie Flower',
      ].includes(theme.fonts.entry.family);
      if (!handwriting) expect(theme.style.entrySizeMm).toBeLessThan(4.2);
    });
  }
});
