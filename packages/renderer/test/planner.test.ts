import { describe, expect, it } from 'vitest';
import {
  HEADER_MM,
  MIN_FREE_LINES,
  MIN_SPACING_MM,
  OFFICEWORKS_BOUND,
  CLASSIC,
  PRESETS,
  pageBoxes,
  plannerBlocks,
  plannerMetrics,
  rowMetrics,
  type PlannerLayout,
  type ThemeStyle,
} from '../src/index.js';
import { plannerShape } from '../src/layout/planner.js';

const safeOf = (o: 'portrait' | 'landscape') => pageBoxes(OFFICEWORKS_BOUND, o, 'recto').safe;
const SHAPES = [
  { orientation: 'portrait', layout: 'two-column', shape: 'portrait' },
  { orientation: 'landscape', layout: 'two-column', shape: 'two-column' },
  { orientation: 'landscape', layout: 'seven-column', shape: 'seven-column' },
] as const;

describe('planner blocks (DD-12)', () => {
  for (const s of SHAPES) {
    it(`${s.shape}: equal day blocks inside the safe box, under a header of at most 14 mm`, () => {
      const safe = safeOf(s.orientation);
      const { header, blocks } = plannerBlocks(safe, s.shape);
      expect(HEADER_MM).toBeLessThanOrEqual(14);
      expect(header.h).toBeLessThanOrEqual(14);
      const days = blocks.filter((b) => b.day !== null);
      expect(days.map((b) => b.day)).toEqual([0, 1, 2, 3, 4, 5, 6]);
      // Seven day blocks, all the same size, weekends included.
      for (const b of blocks) {
        expect(b.box.w).toBeCloseTo(blocks[0]!.box.w, 9);
        expect(b.box.h).toBeCloseTo(blocks[0]!.box.h, 9);
        expect(b.box.x).toBeGreaterThanOrEqual(safe.x - 1e-9);
        expect(b.box.x + b.box.w).toBeLessThanOrEqual(safe.x + safe.w + 1e-9);
        expect(b.box.y).toBeGreaterThanOrEqual(safe.y + header.h - 1e-9);
        expect(b.box.y + b.box.h).toBeLessThanOrEqual(safe.y + safe.h + 1e-9);
      }
      // Two-column adds an equal Notes block (8 in all); the others have exactly 7.
      expect(blocks.length).toBe(s.shape === 'two-column' ? 8 : 7);
      if (s.shape === 'two-column') expect(blocks.find((b) => b.day === null)).toBeDefined();
    });
  }
  it('uses seven-column or two-column only for landscape', () => {
    expect(plannerShape('portrait', 'seven-column')).toBe('portrait');
    expect(plannerShape('landscape', 'seven-column')).toBe('seven-column');
    expect(plannerShape('landscape', 'two-column')).toBe('two-column');
  });
});

describe('lines per day (G-04: 3 free lines, not counting the label line, 6 mm apart)', () => {
  const at = (orientation: 'portrait' | 'landscape', layout: PlannerLayout, min: 6 | 7 | 8) =>
    plannerMetrics(OFFICEWORKS_BOUND, orientation, layout, {
      ...PRESETS[0]!.style,
      lineSpacingMm: min,
      dayDividers: 'rule',
    });

  it('portrait at 6 mm: 4 lines per day (label line + 3 free), 6.29 mm apart', () => {
    const m = at('portrait', 'two-column', 6);
    expect(m.rows).toBe(4);
    expect(m.freeLines).toBe(3);
    expect(m.spacing).toBeCloseTo(176 / 7 / 4, 6);
    expect(m.blockH).toBeCloseTo(176 / 7, 6);
  });
  it('landscape two-column at 6 mm: 4 lines per day (label + 3 free), 7.13 mm apart', () => {
    const m = at('landscape', 'two-column', 6);
    expect(m.rows).toBe(4);
    expect(m.freeLines).toBe(3);
    expect(m.spacing).toBeCloseTo(114 / 4 / 4, 6);
    expect(m.blocksPerPage).toBe(8);
  });
  it('landscape seven-column at 6 mm: 19 lines (label + 18 free), 6 mm apart', () => {
    const m = at('landscape', 'seven-column', 6);
    expect(m.rows).toBe(19);
    expect(m.freeLines).toBe(18);
    expect(m.spacing).toBeCloseTo(6, 6);
  });
  it('never spaces lines closer than 6 mm, whatever the theme asks for', () => {
    for (const o of ['portrait', 'landscape'] as const) {
      for (const l of ['two-column', 'seven-column'] as const) {
        for (const min of [6, 7, 8] as const)
          expect(at(o, l, min).spacing).toBeGreaterThanOrEqual(MIN_SPACING_MM - 1e-9);
      }
    }
  });
  it('7 mm leaves portrait short of 3 free lines, and 8 mm does the same in two-column (these get warnings)', () => {
    expect(at('portrait', 'two-column', 7).freeLines).toBe(2);
    expect(at('portrait', 'two-column', 8).freeLines).toBe(2);
    expect(at('landscape', 'two-column', 7).freeLines).toBe(3);
    expect(at('landscape', 'two-column', 8).freeLines).toBe(2);
    expect(at('landscape', 'seven-column', 8).freeLines).toBeGreaterThanOrEqual(MIN_FREE_LINES);
  });
  it('boxed days lose 0.8 mm to the gap between boxes, and still keep 3 free lines at 6 mm', () => {
    for (const style of ['boxed', 'rounded'] as const) {
      for (const [o, l] of [
        ['portrait', 'two-column'],
        ['landscape', 'two-column'],
        ['landscape', 'seven-column'],
      ] as const) {
        const m = plannerMetrics(OFFICEWORKS_BOUND, o, l, {
          ...PRESETS[0]!.style,
          lineSpacingMm: 6,
          dayDividers: style,
        });
        expect(m.freeLines, `${style} ${o} ${l}`).toBeGreaterThanOrEqual(MIN_FREE_LINES);
        expect(m.spacing).toBeGreaterThanOrEqual(6 - 1e-9);
      }
    }
  });
  it('every preset keeps 3 free lines, 6 mm apart, in every orientation and layout', () => {
    for (const t of PRESETS) {
      for (const [o, l] of [
        ['portrait', 'two-column'],
        ['landscape', 'two-column'],
        ['landscape', 'seven-column'],
      ] as const) {
        const m = plannerMetrics(OFFICEWORKS_BOUND, o, l, t.style);
        expect(m.freeLines, `${t.id} ${o} ${l}`).toBeGreaterThanOrEqual(MIN_FREE_LINES);
        expect(m.spacing, `${t.id} ${o} ${l}`).toBeGreaterThanOrEqual(6 - 1e-9);
      }
    }
  });
  it('rowMetrics stretches the rows to fill the block exactly', () => {
    const r = rowMetrics(25.142857, 6, false);
    expect(r.rows * r.spacing).toBeCloseTo(25.142857, 6);
  });
});

describe('weekend side by side (portrait option; amends DD-12 only when chosen)', () => {
  const safe = safeOf('portrait');
  const { header, blocks } = plannerBlocks(safe, 'portrait-weekend');
  const day = (n: number) => blocks.find((b) => b.day === n)!.box;

  it('is only used for portrait, and only when asked for', () => {
    expect(plannerShape('portrait', 'two-column', true)).toBe('portrait-weekend');
    expect(plannerShape('portrait', 'two-column', false)).toBe('portrait');
    expect(plannerShape('portrait', 'two-column')).toBe('portrait');
    expect(plannerShape('landscape', 'two-column', true)).toBe('two-column');
    expect(plannerShape('landscape', 'seven-column', true)).toBe('seven-column');
  });

  it('has the seven days, Monday to Friday full width and one row each', () => {
    expect(blocks.map((b) => b.day)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    for (let d = 0; d < 5; d++) {
      expect(day(d).w).toBeCloseTo(safe.w, 9);
      expect(day(d).h).toBeCloseTo((safe.h - header.h) / 6, 9);
    }
  });

  it('puts Saturday and Sunday in the last row, equal to each other, with a gap, inside the safe box', () => {
    const sat = day(5);
    const sun = day(6);
    expect(sat.y).toBeCloseTo(sun.y, 9);
    expect(sat.y).toBeCloseTo(day(4).y + day(4).h, 9);
    expect(sat.w).toBeCloseTo(sun.w, 9);
    expect(sat.h).toBeCloseTo(day(0).h, 9);
    expect(sat.w).toBeLessThan(day(0).w / 2);
    expect(sun.x).toBeGreaterThan(sat.x + sat.w);
    expect(sun.x + sun.w).toBeCloseTo(safe.x + safe.w, 9);
    expect(sat.x).toBeCloseTo(safe.x, 9);
    expect(sun.y + sun.h).toBeCloseTo(safe.y + safe.h, 9);
  });

  it('gives every day more room than the stacked layout: taller blocks, so wider line spacing', () => {
    for (const t of PRESETS) {
      const stacked = plannerMetrics(OFFICEWORKS_BOUND, 'portrait', 'two-column', t.style);
      const together = plannerMetrics(OFFICEWORKS_BOUND, 'portrait', 'two-column', t.style, true);
      expect(together.blockH, t.id).toBeGreaterThan(stacked.blockH);
      expect(together.spacing, t.id).toBeGreaterThanOrEqual(6 - 1e-9);
      expect(together.freeLines, t.id).toBeGreaterThanOrEqual(MIN_FREE_LINES);
      expect(together.spacing, t.id).toBeGreaterThanOrEqual(stacked.spacing - 1e-9);
      expect(together.blocksPerPage).toBe(7);
    }
  });
});

describe('day-label styles', () => {
  it('every style keeps the same rows and free lines (the label never costs a writing line)', () => {
    const rows = (dayLabel: ThemeStyle['dayLabel']) =>
      plannerMetrics(OFFICEWORKS_BOUND, 'portrait', 'two-column', { ...CLASSIC.style, dayLabel });
    const inline = rows('inline');
    for (const s of ['split', 'left-column', 'stacked', 'tab'] as const) {
      expect(rows(s).rows).toBe(inline.rows);
      expect(rows(s).freeLines).toBe(3);
    }
  });
});
