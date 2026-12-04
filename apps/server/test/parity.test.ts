import sharp from 'sharp';
import { chromium } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import { buildDemoDoc } from '@photo-diary/renderer';
import { GATE, comparePixels, runParity } from '../scripts/parity.js';
import { assets, find, renderOne } from './helpers.js';

/**
 * Browser vs server parity (revised after the Phase 0 spike). Needs Playwright's Chromium with
 * its system libraries; it skips with a message when the browser can't start.
 */
async function browserWorks(): Promise<boolean> {
  try {
    const b = await chromium.launch();
    await b.close();
    return true;
  } catch {
    return false;
  }
}
const available = await browserWorks();
if (!available)
  console.warn(
    'Skipping the browser parity test: Chromium could not start (run `npx playwright install --with-deps chromium`).',
  );

describe('parity between the preview (Chromium) and the export (@napi-rs/canvas)', () => {
  it.skipIf(!available)(
    'draws identical text layout, and the pixels match: all >= 98%, ink >= 95%',
    async () => {
      const { results, summary, pass } = await runParity();
      for (const r of results) {
        expect(r.opsIdentical, `${r.name}: ${r.firstDifference ?? ''}`).toBe(true);
        expect(r.opCount).toBeGreaterThan(40);
        expect(r.inkPixels).toBeGreaterThan(10_000); // there is real ink to compare, not blank pages
      }
      expect(summary.overallPct).toBeGreaterThanOrEqual(GATE.overallPct);
      expect(summary.inkPct).toBeGreaterThanOrEqual(GATE.inkPct);
      expect(pass).toBe(true);
    },
    180_000,
  );

  // The gate has to be able to fail, or a 100% result means nothing.
  it('negative control: the comparison scores identical pages 100% and a page nudged by 1.5 mm well below the gate', async () => {
    const doc = buildDemoDoc();
    const png = await renderOne(doc, find(doc, 'week-planner', 2), 100, assets());
    const same = await comparePixels(png, png);
    expect(same.inkOk).toBe(same.ink);
    const { width } = await sharp(png).metadata();
    const shifted = await sharp(png)
      .extract({
        left: 0,
        top: 0,
        width: width! - 6,
        height: (await sharp(png).metadata()).height!,
      })
      .extend({ left: 6, background: '#ffffff' })
      .png()
      .toBuffer();
    const off = await comparePixels(png, shifted);
    expect((100 * off.inkOk) / off.ink).toBeLessThan(GATE.inkPct - 10);
  });
});
