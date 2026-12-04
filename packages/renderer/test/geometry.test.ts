import { describe, expect, it } from 'vitest';
import { OFFICEWORKS_BOUND, pageBoxes } from '../src/index.js';

describe('pageBoxes (Officeworks profile)', () => {
  it('portrait recto: 15 mm binding edge on the left, 10 mm elsewhere', () => {
    const b = pageBoxes(OFFICEWORKS_BOUND, 'portrait', 'recto');
    expect(b.trim).toEqual({ x: 0, y: 0, w: 148, h: 210 });
    expect(b.safe).toEqual({ x: 15, y: 10, w: 123, h: 190 });
  });
  it('portrait verso mirrors the margins', () => {
    const b = pageBoxes(OFFICEWORKS_BOUND, 'portrait', 'verso');
    expect(b.safe).toEqual({ x: 10, y: 10, w: 123, h: 190 });
  });
  it('landscape swaps trim width and height', () => {
    const b = pageBoxes(OFFICEWORKS_BOUND, 'landscape', 'recto');
    expect(b.trim).toMatchObject({ w: 210, h: 148 });
    expect(b.safe).toEqual({ x: 15, y: 10, w: 185, h: 128 });
  });
  it('has no bleed or slug, so media equals trim', () => {
    const b = pageBoxes(OFFICEWORKS_BOUND, 'portrait', 'recto');
    expect(b.media).toEqual(b.trim);
  });
});

import { intersect } from '../src/index.js';

describe('edge, printable and binding boxes (DD-31, DD-32)', () => {
  it('the Officeworks profile has no bleed, no trimming and a 5 mm printer edge', () => {
    expect(OFFICEWORKS_BOUND.bleedMm).toBe(0);
    expect(OFFICEWORKS_BOUND.printerEdge).toBe(5);
  });
  it('portrait recto: photos run to the top, bottom and right edges and stop at the 15 mm binding margin on the left', () => {
    const b = pageBoxes(OFFICEWORKS_BOUND, 'portrait', 'recto');
    expect(b.bindingSide).toBe('left');
    expect(b.edge).toEqual({ x: 15, y: 0, w: 133, h: 210 });
    expect(b.binding).toEqual({ x: 0, y: 0, w: 15, h: 210 });
  });
  it('portrait verso mirrors it: the binding margin is on the right', () => {
    const b = pageBoxes(OFFICEWORKS_BOUND, 'portrait', 'verso');
    expect(b.bindingSide).toBe('right');
    expect(b.edge).toEqual({ x: 0, y: 0, w: 133, h: 210 });
    expect(b.binding).toEqual({ x: 133, y: 0, w: 15, h: 210 });
  });
  it('landscape: the same, on the short edge', () => {
    const r = pageBoxes(OFFICEWORKS_BOUND, 'landscape', 'recto');
    expect(r.edge).toEqual({ x: 15, y: 0, w: 195, h: 148 });
    const v = pageBoxes(OFFICEWORKS_BOUND, 'landscape', 'verso');
    expect(v.edge).toEqual({ x: 0, y: 0, w: 195, h: 148 });
  });
  it('the edge box never overlaps the binding margin, and always contains the safe box', () => {
    for (const o of ['portrait', 'landscape'] as const) {
      for (const side of ['recto', 'verso'] as const) {
        const b = pageBoxes(OFFICEWORKS_BOUND, o, side);
        expect(intersect(b.edge, b.binding).w).toBe(0);
        const inside = intersect(b.edge, b.safe);
        expect(inside).toEqual(b.safe);
        expect(b.edge.x + b.edge.w === b.trim.x + b.trim.w || b.edge.x === b.trim.x).toBe(true);
      }
    }
  });
  it('printable is the page less 5 mm on every side', () => {
    expect(pageBoxes(OFFICEWORKS_BOUND, 'portrait', 'recto').printable).toEqual({
      x: 5,
      y: 5,
      w: 138,
      h: 200,
    });
  });
  it('a profile with bleed puts the edge at the bleed box, still stopping at the binding margin', () => {
    const p = { ...OFFICEWORKS_BOUND, bleedMm: 3 };
    const b = pageBoxes(p, 'portrait', 'recto');
    expect(b.edge.y).toBe(0);
    expect(b.edge.x).toBe(b.trim.x + 15);
    expect(b.edge.x + b.edge.w).toBe(b.bleed.x + b.bleed.w);
  });
  it('intersect gives an empty box for boxes that only touch', () => {
    expect(intersect({ x: 0, y: 0, w: 5, h: 5 }, { x: 5, y: 0, w: 5, h: 5 }).w).toBe(0);
  });
});
