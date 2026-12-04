import { createStore } from 'zustand/vanilla';

/**
 * How long the preview takes to redraw, kept for the `#/debug` readout (measured on the real phone).
 * `js` is the time spent drawing; `frame` is the time until the screen has had two more frames, which includes
 * the browser turning the drawing into pixels, so it is the number that matches what she waits for.
 */
export interface DrawSample {
  js: number;
  frame: number;
}
export interface DrawStats {
  samples: DrawSample[];
}
export const drawStats = createStore<DrawStats>(() => ({ samples: [] }));

export function recordDraw(js: number, frame: number) {
  drawStats.setState((s) => ({ samples: [...s.samples.slice(-59), { js, frame }] }));
}

export function summarise(values: number[]) {
  if (values.length === 0) return { count: 0, last: 0, median: 0, p95: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
  return {
    count: values.length,
    last: values[values.length - 1]!,
    median: at(0.5),
    p95: at(0.95),
    max: sorted[sorted.length - 1]!,
  };
}
