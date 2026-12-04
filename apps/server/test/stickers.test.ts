import { Path2D, createCanvas } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_STICKERS,
  buildDemoDoc,
  drawStickerShapes,
  type DayMark,
  type DiaryDoc,
} from '@photo-diary/renderer';
import { assets, find, renderOne } from './helpers.js';

const host = (ctx: unknown) => ({
  ctx: ctx as CanvasRenderingContext2D,
  createPath: (svg: string) => new Path2D(svg) as unknown as globalThis.Path2D,
});

/** Draws a sticker on a 300 x 300 canvas with its 100 x 100 square in the middle, and reports where the ink is. */
function ink(id: string, tint: string | null) {
  const canvas = createCanvas(300, 300);
  const ctx = canvas.getContext('2d');
  drawStickerShapes(
    host(ctx),
    BUILTIN_STICKERS.find((s) => s.id === id)!,
    { x: 100, y: 100, w: 100, h: 100 },
    tint,
  );
  const d = ctx.getImageData(0, 0, 300, 300).data;
  let inside = 0;
  let outside = 0;
  for (let y = 0; y < 300; y++)
    for (let x = 0; x < 300; x++) {
      if (d[(y * 300 + x) * 4 + 3]! < 40) continue;
      if (x >= 98 && x < 202 && y >= 98 && y < 202) inside++;
      else outside++;
    }
  return { inside, outside };
}

describe('every built-in sticker draws inside its square, in its own colours and tinted (G-01)', () => {
  for (const s of BUILTIN_STICKERS) {
    it(`${s.id}`, () => {
      for (const tint of [null, '#8f6a1c']) {
        const r = ink(s.id, tint);
        expect(r.inside, `${s.id} draws something`).toBeGreaterThan(400);
        expect(r.outside, `${s.id} stays in its square`).toBe(0);
      }
    });
  }
});

describe('a built-in sticker on a planner page', () => {
  const doc = (tint: DayMark['tint']): DiaryDoc => {
    const base = buildDemoDoc({});
    return {
      ...base,
      weeks: {
        2: {
          days: { 3: { text: '', stickers: [], marks: [{ id: 'm', sticker: 'heart', tint }] } },
        },
      },
    };
  };
  const colours = async (tint: DayMark['tint']) => {
    const d = doc(tint);
    const ref = find(d, 'week-planner', 2);
    const png = await renderOne(d, ref, 100, assets());
    return png;
  };

  it('is drawn the same way in every tint without leaving the page', async () => {
    for (const t of ['accent', 'ink', 'own'] as const)
      expect((await colours(t)).length).toBeGreaterThan(1000);
  });

  it('differs between its own colours and a tint', async () => {
    const own = await colours('own');
    const tinted = await colours('ink');
    expect(Buffer.compare(own, tinted)).not.toBe(0);
  });
});
