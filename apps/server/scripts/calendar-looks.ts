import fs from 'node:fs/promises';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import {
  CALENDAR_STAPLED,
  PRESETS,
  buildCalendarPages,
  buildDemoCalendar,
  calendarPageBoxes,
  drawText,
  type Paper,
} from '@photo-diary/renderer';
import { demoImageBytes } from '../src/dev/demoImages.js';
import { ServerAssets, renderCalendarPageImage } from '../src/export/pdf.js';
import { loadPresetFonts } from '../src/fonts/library.js';

/**
 * A contact sheet of one wall calendar month (the photo page above the grid page, as it hangs) in every look, for review
 * by eye (DD-33). Run: npm run calendar-looks [-- --paper A4] [-- --month 1] [-- --out <file.png>]
 *   writes ./.devdata/calendar-looks.png
 */
const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const paperArg = (opt('paper') ?? 'A5').toUpperCase();
if (paperArg !== 'A5' && paperArg !== 'A4')
  throw new Error(`--paper must be A5 or A4 (the page size), not "${opt('paper')}".`);
const paper = paperArg as Paper;
const month = Number(opt('month') ?? 1);
if (!Number.isInteger(month) || month < 1 || month > 12)
  throw new Error(`--month must be 1 to 12, not "${opt('month')}".`);
const out = path.resolve(
  process.env.INIT_CWD ?? process.cwd(),
  opt('out') ?? '.devdata/calendar-looks.png',
);

const DPI = 38;
const COLS = 4;
const GAP = 22;
const PAD = 28;
const LABEL_H = 22;
const assets = new ServerAssets(loadPresetFonts());
const profile = { ...CALENDAR_STAPLED, dpi: DPI };

async function spreadOf(themeId: string) {
  const theme = PRESETS.find((p) => p.id === themeId)!;
  const doc = buildDemoCalendar({ theme, paper });
  const pages = buildCalendarPages({ notesPages: doc.notesPages }).pages;
  const refs = [
    pages.find((p) => p.page.kind === 'month-photo' && p.page.month === month)!,
    pages.find((p) => p.page.kind === 'month-grid' && p.page.month === month)!,
  ];
  const images = [];
  for (const ref of refs) {
    const ids = [
      ...(ref.page.kind === 'month-photo' ? [`demo-photo-${((month - 1) % 6) + 1}`] : []),
    ];
    for (const id of ids)
      if (!assets.hasImage(id)) await assets.addImage(id, await demoImageBytes(id));
    const made = renderCalendarPageImage(ref, doc, assets, profile, 'png', DPI);
    for (const id of ids) assets.removeImage(id);
    const { media } = calendarPageBoxes(profile, doc, ref.side);
    images.push({
      image: await loadImage(made.data),
      w: Math.round((media.w * DPI) / 25.4),
      h: Math.round((media.h * DPI) / 25.4),
    });
  }
  return images;
}

const cells = [];
for (const t of PRESETS) cells.push({ name: t.name, pages: await spreadOf(t.id) });
const cellW = Math.max(...cells.map((c) => c.pages[0]!.w));
const cellH = Math.max(...cells.map((c) => c.pages.reduce((s, p) => s + p.h, 4))) + LABEL_H;
const rows = Math.ceil(cells.length / COLS);
const width = PAD * 2 + COLS * cellW + (COLS - 1) * GAP;
const height = PAD * 2 + 48 + rows * cellH + (rows - 1) * GAP;
const canvas = createCanvas(width, height);
const ctx = canvas.getContext('2d');
ctx.fillStyle = '#e6e2da';
ctx.fillRect(0, 0, width, height);
const host = {
  ctx: ctx as unknown as CanvasRenderingContext2D,
  fonts: assets.fonts,
  createPath: (svg: string) => assets.createPath(svg),
  strict: true,
};
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
drawText(
  host,
  { family: 'Playfair Display', weight: 700 },
  `Wall calendar, ${MONTHS[month - 1]}, in every look (${paper === 'A5' ? 'A4' : 'A3'} sheets)`,
  PAD,
  PAD + 24,
  24,
  '#2b2b2b',
);
cells.forEach((c, i) => {
  const x = PAD + (i % COLS) * (cellW + GAP);
  let y = PAD + 48 + Math.floor(i / COLS) * (cellH + GAP);
  drawText(host, { family: 'Source Sans 3', weight: 600 }, c.name, x, y + 14, 14, '#2b2b2b');
  y += LABEL_H;
  for (const p of c.pages) {
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(x + 3, y + 3, p.w, p.h);
    ctx.drawImage(p.image, x, y, p.w, p.h);
    y += p.h + 4;
  }
});
await fs.mkdir(path.dirname(out), { recursive: true });
await fs.writeFile(out, canvas.toBuffer('image/png'));
console.log(`wrote ${out} (${cells.length} looks, ${paper === 'A5' ? 'A4' : 'A3'} sheets)`);
