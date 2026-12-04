import fs from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from '@playwright/test';
import { createCanvas } from '@napi-rs/canvas';
import sharp from 'sharp';
import {
  CLASSIC,
  BLUSH,
  FARMHOUSE,
  MODERN,
  OFFICEWORKS_BOUND,
  PRESETS,
  buildDemoDoc,
  buildPages,
  pageBoxes,
  pageImageIds,
  renderPage,
  type DiaryDoc,
  type FontLibrary,
  type PageRef,
} from '@photo-diary/renderer';
import { DEV_DATA_DIR } from '../src/config.js';
import { demoImageBytes } from '../src/dev/demoImages.js';
import { ServerAssets } from '../src/export/pdf.js';
import { presetFontDir, loadPresetFonts } from '../src/fonts/library.js';

/**
 * Parity between the browser preview and the server export (DD-08), in two parts:
 *  1. Text layout is IDENTICAL: the whole page is drawn into a recording context in Chromium and in
 *     Node, and every drawing call (every glyph position, every line) must match.
 *  2. A pixel comparison at preview scale (4 px/mm) between Chromium's canvas and @napi-rs/canvas,
 *     weighted by ink so blank paper doesn't flatter the number.
 * Run: npm run parity -w @photo-diary/server   (needs Playwright's Chromium)
 */
export const GATE = { overallPct: 98, inkPct: 95 };
const PPM = 4;
const TOLERANCE = 32;

interface Case {
  name: string;
  doc: DiaryDoc;
  ref: PageRef;
}

function pick(doc: DiaryDoc, kind: string, week?: number, half?: 0 | 1): PageRef {
  const ref = buildPages(doc).inside.find(
    (p) =>
      p.page.kind === kind &&
      (week === undefined || ('week' in p.page && p.page.week === week)) &&
      (half === undefined || ('half' in p.page && p.page.half === half)),
  );
  if (!ref) throw new Error(`No ${kind} page.`);
  return ref;
}

/** Phase 5: every look, the day-label styles, built-in stickers and a font picked in the settings. */
function phase5Cases(
  mk: (o: Parameters<typeof buildDemoDoc>[0]) => DiaryDoc,
  classic: DiaryDoc,
): Case[] {
  const cases: Case[] = PRESETS.slice(4).map((theme) => {
    const doc = mk({ theme });
    return { name: `${theme.name} planner, week 2`, doc, ref: pick(doc, 'week-planner', 2) };
  });
  const leftColumn = mk({
    theme: {
      ...CLASSIC,
      style: { ...CLASSIC.style, dayLabel: 'left-column', dayColours: 'per-day' },
      colours: {
        ...CLASSIC.colours,
        days: ['#9a3412', '#a16207', '#166534', '#0f766e', '#1d4ed8', '#6d28d9', '#be185d'],
      },
    },
  });
  cases.push({
    name: 'Classic planner with a left-column day label and a colour per day',
    doc: leftColumn,
    ref: pick(leftColumn, 'week-planner', 2),
  });
  for (const tint of ['own', 'accent'] as const) {
    const stickers: DiaryDoc = {
      ...classic,
      weeks: {
        ...classic.weeks,
        2: {
          ...classic.weeks[2],
          days: {
            ...classic.weeks[2]?.days,
            2: {
              text: 'Party at the lake',
              stickers: [],
              marks: [
                { id: 'a', sticker: 'cake', tint },
                { id: 'b', sticker: 'balloon', tint },
              ],
            },
          },
        },
      },
    };
    cases.push({
      name: `Classic planner, week 2 (built-in stickers, ${tint})`,
      doc: stickers,
      ref: pick(stickers, 'week-planner', 2),
    });
  }
  const overridden: DiaryDoc = {
    ...classic,
    fontOverrides: {
      heading: { family: 'Lora', weight: 700 },
      entry: { family: 'Caveat', weight: 400 },
    },
  };
  cases.push({
    name: 'Classic planner with fonts picked in the settings',
    doc: overridden,
    ref: pick(overridden, 'week-planner', 2),
  });
  return cases;
}

export function parityCases(): Case[] {
  const mk = (o: Parameters<typeof buildDemoDoc>[0]) => buildDemoDoc(o);
  const classic = mk({ theme: CLASSIC });
  const farm = mk({ theme: FARMHOUSE });
  const blushL = mk({ theme: BLUSH, orientation: 'landscape' });
  const modern = mk({ theme: MODERN });
  const framed = mk({ theme: CLASSIC, coverLayout: 'framed' });
  return [
    {
      name: 'Classic planner, week 2 (sticker)',
      doc: classic,
      ref: pick(classic, 'week-planner', 2),
    },
    {
      name: 'Farmhouse planner, week 1 (Caveat entry font)',
      doc: farm,
      ref: pick(farm, 'week-planner', 1),
    },
    {
      name: 'Blush planner, week 3 (landscape two-column)',
      doc: blushL,
      ref: pick(blushL, 'week-planner', 3),
    },
    { name: 'Classic photo page, week 1', doc: classic, ref: pick(classic, 'week-photo', 1) },
    {
      name: 'Farmhouse photo page, week 2 (white border)',
      doc: farm,
      ref: pick(farm, 'week-photo', 2),
    },
    {
      name: 'Modern year at a glance',
      doc: modern,
      ref: pick(modern, 'year-glance', undefined, 0),
    },
    { name: 'Classic birthdays page', doc: classic, ref: pick(classic, 'birthdays') },
    { name: 'Classic framed cover', doc: framed, ref: pick(framed, 'cover') },
    ...phase5Cases(mk, classic),
  ];
}

/** A drawing context that records every call and property set, with numbers rounded. Same source in both places. */
const RECORDER_SRC = `(function () {
  const ops = [];
  const val = (v) => typeof v === 'number' ? Math.round(v * 1e5) / 1e5
    : (v === null || typeof v === 'string' || typeof v === 'boolean' || v === undefined) ? v
    : Array.isArray(v) ? v.map(val) : '[object]';
  const store = {};
  const proxy = new Proxy(store, {
    get(t, p) { if (p === '__ops') return ops; if (p in t) return t[p]; return (...a) => { ops.push([p, ...a.map(val)]); }; },
    set(t, p, v) { t[p] = v; ops.push(['set', p, val(v)]); return true; },
  });
  return proxy;
})`;

interface Result {
  name: string;
  opsIdentical: boolean;
  opCount: number;
  firstDifference?: string;
  overallPct: number;
  inkPct: number;
  /** The same, but only pixels within 8 of each other count as matching. */
  inkPctStrict: number;
  inkPixels: number;
}

function nodeRecord(c: Case): unknown[] {
  const recFonts = loadPresetFonts(presetFontDir(), true); // its own glyph cache: this host's "paths" are strings
  const rec = new Function(`return ${RECORDER_SRC}`)()() as CanvasRenderingContext2D & {
    __ops: unknown[];
  };
  renderPage(rec, c.ref, c.doc, recordingAssets(recFonts), {
    pxPerMm: PPM,
    side: c.ref.side,
    profile: OFFICEWORKS_BOUND,
    mode: 'preview',
  });
  return rec.__ops;
}

// Recording draws no pixels, so any image will do; the id keeps it in the record.
const recordingAssets = (fonts: FontLibrary) => ({
  fonts,
  createPath: (svg: string) => svg as unknown as Path2D,
  getImage: (id: string) => ({
    source: id as unknown as CanvasImageSource,
    width: 2400,
    height: 1600,
  }),
});

async function nodePixels(c: Case, assets: ServerAssets): Promise<Buffer> {
  const ids = pageImageIds(c.ref, c.doc);
  for (const id of ids) await assets.addImage(id, await demoImageBytes(id));
  const { media } = pageBoxes(OFFICEWORKS_BOUND, c.doc.orientation, c.ref.side);
  const canvas = createCanvas(Math.round(media.w * PPM), Math.round(media.h * PPM));
  renderPage(canvas.getContext('2d') as unknown as CanvasRenderingContext2D, c.ref, c.doc, assets, {
    pxPerMm: PPM,
    side: c.ref.side,
    profile: OFFICEWORKS_BOUND,
    mode: 'preview',
  });
  for (const id of ids) assets.removeImage(id);
  return canvas.toBuffer('image/png');
}

/** Counts pixels that match within TOLERANCE (and within 8), over the whole page and over ink only. */
export async function comparePixels(a: Buffer, b: Buffer) {
  const sa = await sharp(a).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const sb = await sharp(b).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  if (sa.info.width !== sb.info.width || sa.info.height !== sb.info.height)
    throw new Error('The two pages are different sizes.');
  const n = sa.info.width * sa.info.height;
  let ink = 0;
  let inkOk = 0;
  let inkOkStrict = 0;
  let ok = 0;
  for (let p = 0; p < n; p++) {
    const d = Math.max(
      Math.abs(sa.data[p * 3]! - sb.data[p * 3]!),
      Math.abs(sa.data[p * 3 + 1]! - sb.data[p * 3 + 1]!),
      Math.abs(sa.data[p * 3 + 2]! - sb.data[p * 3 + 2]!),
    );
    if (d <= TOLERANCE) ok++;
    // "Ink" is any pixel that isn't (nearly) white in either picture, so blank paper doesn't flatter the number.
    const isInk = [0, 1, 2].some((c) => sa.data[p * 3 + c]! < 250 || sb.data[p * 3 + c]! < 250);
    if (isInk) {
      ink++;
      if (d <= TOLERANCE) inkOk++;
      if (d <= 8) inkOkStrict++;
    }
  }
  return { n, ok, ink, inkOk, inkOkStrict };
}

export interface ParitySummary {
  overallPct: number;
  inkPct: number;
  worstInkPct: number;
  strictInkPct: number;
}

export async function runParity(
  outDir?: string,
): Promise<{ results: Result[]; pass: boolean; summary: ParitySummary }> {
  const dir = outDir ?? path.join(DEV_DATA_DIR, 'parity');
  await fs.mkdir(dir, { recursive: true });
  const cases = parityCases();
  const assets = new ServerAssets(loadPresetFonts());

  const bundle = await build({
    entryPoints: [path.resolve(import.meta.dirname, '../../../packages/renderer/src/index.ts')],
    bundle: true,
    format: 'iife',
    globalName: 'PDRenderer',
    write: false,
    logLevel: 'silent',
  });

  // Every preset font, as the browser would receive them from our server (G-15).
  const fontDir = presetFontDir();
  const manifest = JSON.parse(await fs.readFile(path.join(fontDir, 'manifest.json'), 'utf8')) as {
    fonts: { family: string; file: string }[];
  };
  const fonts = await Promise.all(
    manifest.fonts.map(async (f) => {
      const [style, weight] = path.basename(f.file, '.ttf').split('-');
      return {
        family: f.family,
        weight: Number(weight),
        italic: style === 'italic',
        b64: (await fs.readFile(path.join(fontDir, f.file))).toString('base64'),
      };
    }),
  );
  const images: Record<string, string> = {};
  for (const c of cases) {
    for (const id of pageImageIds(c.ref, c.doc)) {
      const bytes = await demoImageBytes(id);
      images[id] =
        `data:${id.includes('sticker') ? 'image/png' : 'image/jpeg'};base64,${bytes.toString('base64')}`;
    }
  }

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<canvas id="c"></canvas>');
    await page.addScriptTag({ content: 'window.__name = (f) => f;' }); // tsx's keepNames helper, used inside evaluate
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
    const browserOut = await page.evaluate(
      async ({ fonts, images, cases, recorderSrc, ppm, profile }) => {
        // @ts-expect-error PDRenderer is injected by the bundle above
        const R = window.PDRenderer;
        // Two libraries, because a library's glyph cache holds this host's Path2D objects.
        const newLib = () => {
          const l = new R.FontLibrary();
          for (const f of fonts)
            l.add(
              f.family,
              f.weight,
              f.italic,
              Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0)),
            );
          return l;
        };
        const libRec = newLib();
        const lib = newLib();
        const imgs: Record<string, HTMLImageElement> = {};
        for (const [id, url] of Object.entries(images)) {
          const img = new Image();
          img.src = url;
          await img.decode();
          imgs[id] = img;
        }
        const makeRecorder = new Function(`return ${recorderSrc}`)();
        const out: { ops: unknown[]; png: string }[] = [];
        for (const c of cases) {
          const rec = makeRecorder();
          R.renderPage(
            rec,
            c.ref,
            c.doc,
            {
              fonts: libRec,
              createPath: (svg: string) => svg,
              getImage: (id: string) => ({ source: id, width: 2400, height: 1600 }),
            },
            { pxPerMm: ppm, side: c.ref.side, profile, mode: 'preview' },
          );
          const boxes = R.pageBoxes(profile, c.doc.orientation, c.ref.side);
          const canvas = document.getElementById('c') as HTMLCanvasElement;
          canvas.width = Math.round(boxes.media.w * ppm);
          canvas.height = Math.round(boxes.media.h * ppm);
          R.renderPage(
            canvas.getContext('2d'),
            c.ref,
            c.doc,
            {
              fonts: lib,
              createPath: (svg: string) => new Path2D(svg),
              getImage: (id: string) => ({
                source: imgs[id],
                width: imgs[id]!.naturalWidth,
                height: imgs[id]!.naturalHeight,
              }),
            },
            { pxPerMm: ppm, side: c.ref.side, profile, mode: 'preview' },
          );
          out.push({ ops: rec.__ops, png: canvas.toDataURL('image/png').split(',')[1]! });
        }
        return out;
      },
      {
        fonts,
        images,
        cases: cases.map((c) => ({ ref: c.ref, doc: c.doc })),
        recorderSrc: RECORDER_SRC,
        ppm: PPM,
        profile: OFFICEWORKS_BOUND,
      },
    );

    const results: Result[] = [];
    let allInk = 0;
    let allInkOk = 0;
    let allPx = 0;
    let allOk = 0;
    for (const [i, c] of cases.entries()) {
      const slug = c.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/-$/, '');
      const nodeOps = nodeRecord(c);
      const a = JSON.stringify(nodeOps);
      const b = JSON.stringify(browserOut[i]!.ops);
      let firstDifference: string | undefined;
      if (a !== b) {
        const n = nodeOps as unknown[][];
        const m = browserOut[i]!.ops as unknown[][];
        const at = n.findIndex((op, k) => JSON.stringify(op) !== JSON.stringify(m[k]));
        firstDifference = `call ${at}: node ${JSON.stringify(n[at])?.slice(0, 120)} vs browser ${JSON.stringify(m[at])?.slice(0, 120)}`;
      }
      const serverPng = await nodePixels(c, assets);
      const browserPng = Buffer.from(browserOut[i]!.png, 'base64');
      await fs.writeFile(path.join(dir, `${slug}-server.png`), serverPng);
      await fs.writeFile(path.join(dir, `${slug}-browser.png`), browserPng);
      const cmp = await comparePixels(serverPng, browserPng);
      const { n, ok, ink, inkOk } = cmp;
      allPx += n;
      allOk += ok;
      allInk += ink;
      allInkOk += inkOk;
      results.push({
        name: c.name,
        opsIdentical: a === b,
        opCount: nodeOps.length,
        firstDifference,
        overallPct: (100 * ok) / n,
        inkPct: (100 * inkOk) / ink,
        inkPctStrict: (100 * cmp.inkOkStrict) / ink,
        inkPixels: ink,
      });
    }
    const summary = {
      overallPct: (100 * allOk) / allPx,
      inkPct: (100 * allInkOk) / allInk,
      worstInkPct: Math.min(...results.map((r) => r.inkPct)),
      strictInkPct: results.reduce((s, r) => s + r.inkPctStrict * r.inkPixels, 0) / allInk,
    };
    const pass =
      results.every((r) => r.opsIdentical) &&
      summary.overallPct >= GATE.overallPct &&
      summary.inkPct >= GATE.inkPct;
    await fs.writeFile(
      path.join(dir, 'result.json'),
      JSON.stringify({ results, summary, gate: GATE, pass }, null, 2),
    );
    return { results, pass, summary };
  } finally {
    await browser.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { results, pass, summary } = await runParity();
  for (const r of results) {
    console.log(
      `${r.opsIdentical ? 'same layout' : 'LAYOUT DIFFERS'}  overall ${r.overallPct.toFixed(2)}%  ink ${r.inkPct.toFixed(1)}%  ${r.name}${r.firstDifference ? '\n    ' + r.firstDifference : ''}`,
    );
  }
  console.log(
    `\nAll cases: overall ${summary.overallPct.toFixed(2)}%  ink ${summary.inkPct.toFixed(1)}%  (worst case ink ${summary.worstInkPct.toFixed(1)}%; strict tolerance 8: ink ${summary.strictInkPct.toFixed(1)}%)`,
  );
  console.log(
    `Gate: overall >= ${GATE.overallPct}% and ink >= ${GATE.inkPct}% and identical layout: ${pass ? 'PASS' : 'FAIL'}`,
  );
  process.exit(pass ? 0 : 1);
}
