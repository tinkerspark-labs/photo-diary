import fs from 'node:fs/promises';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import {
  OFFICEWORKS_BOUND,
  PRESETS,
  buildDemoDoc,
  buildPages,
  drawText,
  pageBoxes,
  type BookLayout,
  type CoverMode,
  type DiaryDoc,
  type Orientation,
  type PageRef,
  type Theme,
} from '@photo-diary/renderer';
import { demoImageBytes } from '../src/dev/demoImages.js';
import { ServerAssets } from '../src/export/pdf.js';
import { renderPages } from '../src/export/pipeline.js';
import { loadPresetFonts } from '../src/fonts/library.js';

/**
 * Contact sheets for review by eye: one sheet per preset × orientation × cover mode, showing
 * every page type (cover layouts, back covers, front matter, spreads, notes), plus an index.
 * Run: npm run review   (writes to ./.devdata/review/)
 */
const OUT = path.resolve(
  process.env.INIT_CWD ?? process.cwd(),
  process.env.REVIEW_OUT ?? '.devdata/review',
);
const DPI = 60;
const MAX_ROW_PX = 1560;
const GAP = 22;
const PAD = 28;
const LABEL_H = 34;

const assets = new ServerAssets(loadPresetFonts());
const profile = OFFICEWORKS_BOUND;
const ink = '#2b2b2b';
const label = { family: 'Source Sans 3', weight: 600 };
const labelLight = { family: 'Source Sans 3', weight: 400 };

interface Item {
  title: string;
  pages: { image: Buffer; w: number; h: number }[];
  note: string;
}

async function pageImage(doc: DiaryDoc, ref: PageRef): Promise<Buffer> {
  for await (const r of renderPages(
    doc,
    [ref],
    profile,
    assets,
    (id) => demoImageBytes(id),
    'png',
    DPI,
  ))
    return r.data;
  throw new Error('No page was rendered.');
}

async function item(
  doc: DiaryDoc,
  title: string,
  refs: PageRef[],
  noteOverride?: string,
): Promise<Item> {
  const pages = [];
  for (const ref of refs) {
    const b = pageBoxes(profile, doc.orientation, ref.side).media;
    pages.push({
      image: await pageImage(doc, ref),
      w: Math.round((b.w * DPI) / 25.4),
      h: Math.round((b.h * DPI) / 25.4),
    });
  }
  const nums = refs.map((r) => r.number);
  const note =
    noteOverride ??
    (refs.length === 2
      ? `pages ${nums[0]}–${nums[1]}`
      : `page ${nums[0]} (${refs[0]!.side === 'recto' ? 'right-hand' : 'left-hand'})`);
  return { title, pages, note };
}

const find = (book: BookLayout, pred: (p: PageRef) => boolean): PageRef => {
  const p = [...book.inside, ...book.cover].find(pred);
  if (!p) throw new Error('A page the review needs is missing.');
  return p;
};
const pair = (book: BookLayout, kind: string, week?: number): PageRef[] => {
  const a = find(
    book,
    (p) =>
      p.page.kind === kind && (week === undefined || ('week' in p.page && p.page.week === week)),
  );
  const b = book.inside.find((p) => p.number === a.number + 1)!;
  return [a, b];
};

async function sheetItems(
  theme: Theme,
  orientation: Orientation,
  mode: CoverMode,
): Promise<Item[]> {
  const base = { theme, orientation, coverMode: mode };
  const doc = buildDemoDoc(base);
  const book = buildPages(doc);
  const items: Item[] = [];
  const coverRef = (d: DiaryDoc) => find(buildPages(d), (p) => p.page.kind === 'cover');
  const backRef = (d: DiaryDoc) => find(buildPages(d), (p) => p.page.kind === 'back');
  const where = mode === 'separate' ? 'Cover file: ' : '';

  for (const [layout, name] of [
    ['full-photo', 'full photo'],
    ['framed', 'framed'],
    ['title-only', 'title only'],
  ] as const) {
    const d = buildDemoDoc({ ...base, coverLayout: layout });
    items.push(await item(d, `${where}Front cover, ${name}`, [coverRef(d)]));
  }
  for (const [layout, name] of [
    ['text', 'text'],
    ['photo-text', 'photo and text'],
  ] as const) {
    const d = buildDemoDoc({ ...base, backLayout: layout });
    items.push(await item(d, `${where}Back cover, ${name}`, [backRef(d)]));
  }
  if (mode === 'combined') {
    items.push(
      await item(doc, 'This diary belongs to  |  Birthdays and key dates', pair(book, 'belongs')),
    );
  } else {
    items.push(
      await item(doc, 'Belongs to and birthdays, together', [
        find(book, (p) => p.page.kind === 'belongs-birthdays'),
      ]),
    );
  }
  items.push(await item(doc, 'Year at a glance', pair(book, 'year-glance')));
  items.push(await item(doc, 'Week 1: photo and planner', pair(book, 'week-photo', 1)));
  items.push(await item(doc, 'Week 2: sticker on Monday', pair(book, 'week-photo', 2)));
  items.push(await item(doc, 'Week 12: later in the year', pair(book, 'week-photo', 12)));
  // The day-names option and a small photo in a day (Anna's birthday photo, round, on Mon 4 Jan).
  const fullNames = buildDemoDoc({ ...base, dayNames: 'full' });
  items.push(
    await item(
      fullNames,
      'Week 2 with full day names and a birthday photo',
      pair(buildPages(fullNames), 'week-photo', 2),
    ),
  );
  items.push(await item(doc, 'A notes page', [find(book, (p) => p.page.kind === 'notes')]));
  // The proof's print-check spread: real printed content, only in proofs.
  items.push(
    await item(
      doc,
      'Print check (proof only)',
      [
        { number: 0, side: 'verso', page: { kind: 'print-check', part: 0 } },
        { number: 1, side: 'recto', page: { kind: 'print-check', part: 1 } },
      ],
      'in the proof only: colours, rulers to the page edge',
    ),
  );
  return items;
}

function pxWidth(it: Item): number {
  return it.pages.reduce((s, p) => s + p.w, 0);
}

async function drawSheet(title: string, items: Item[]): Promise<Buffer> {
  // Lay items out in rows no wider than MAX_ROW_PX.
  const rows: Item[][] = [[]];
  let rowW = 0;
  for (const it of items) {
    const w = pxWidth(it);
    if (rows[rows.length - 1]!.length && rowW + GAP + w > MAX_ROW_PX) {
      rows.push([]);
      rowW = 0;
    }
    rows[rows.length - 1]!.push(it);
    rowW += (rowW ? GAP : 0) + w;
  }
  const rowHeights = rows.map(
    (r) => Math.max(...r.flatMap((i) => i.pages.map((p) => p.h))) + LABEL_H,
  );
  const width =
    PAD * 2 +
    Math.max(...rows.map((r) => r.reduce((s, i) => s + pxWidth(i), 0) + GAP * (r.length - 1)));
  const height = PAD * 2 + 56 + rowHeights.reduce((s, h) => s + h + GAP, 0);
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
  drawText(host, { family: 'Playfair Display', weight: 700 }, title, PAD, PAD + 26, 26, ink);

  let y = PAD + 56;
  for (const [ri, row] of rows.entries()) {
    let x = PAD;
    for (const it of row) {
      let px = x;
      for (const p of it.pages) {
        ctx.fillStyle = 'rgba(0,0,0,0.18)';
        ctx.fillRect(px + 3, y + 3, p.w, p.h);
        ctx.drawImage(await loadImage(p.image), px, y, p.w, p.h);
        px += p.w;
      }
      drawText(host, label, it.title, x, y + Math.max(...it.pages.map((p) => p.h)) + 14, 13, ink);
      drawText(
        host,
        labelLight,
        it.note,
        x,
        y + Math.max(...it.pages.map((p) => p.h)) + 28,
        11,
        '#555555',
      );
      x += pxWidth(it) + GAP;
    }
    y += rowHeights[ri]! + GAP;
  }
  return canvas.toBuffer('image/png');
}

await fs.mkdir(OUT, { recursive: true });
const names: { file: string; title: string; image: Buffer }[] = [];
for (const theme of PRESETS) {
  for (const orientation of ['portrait', 'landscape'] as const) {
    for (const mode of ['combined', 'separate'] as const) {
      const modeName = mode === 'combined' ? 'cover inside the PDF' : 'separate cover file';
      const title = `${theme.name}  ·  ${orientation === 'portrait' ? 'Portrait' : 'Landscape'}  ·  ${modeName}`;
      const file = `${theme.id}-${orientation}-${mode}.png`;
      const image = await drawSheet(title, await sheetItems(theme, orientation, mode));
      await fs.writeFile(path.join(OUT, file), image);
      names.push({ file, title, image });
      console.log('wrote', file);
    }
  }
}

// An overview with one thumbnail per sheet.
const thumbW = 520;
const cols = 4;
const thumbs = await Promise.all(names.map(async (n) => ({ ...n, img: await loadImage(n.image) })));
const th = (img: { width: number; height: number }) =>
  Math.round((img.height * thumbW) / img.width);
const cellH = Math.max(...thumbs.map((t) => th(t.img))) + 44;
const idxW = PAD * 2 + cols * thumbW + (cols - 1) * GAP;
const idxH = PAD * 2 + 56 + Math.ceil(thumbs.length / cols) * (cellH + GAP);
const idx = createCanvas(idxW, idxH);
const ictx = idx.getContext('2d');
ictx.fillStyle = '#e6e2da';
ictx.fillRect(0, 0, idxW, idxH);
const ihost = {
  ctx: ictx as unknown as CanvasRenderingContext2D,
  fonts: assets.fonts,
  createPath: (s: string) => assets.createPath(s),
  strict: true,
};
drawText(
  ihost,
  { family: 'Playfair Display', weight: 700 },
  'Photo Diary: review sheets',
  PAD,
  PAD + 26,
  26,
  ink,
);
thumbs.forEach((t, i) => {
  const x = PAD + (i % cols) * (thumbW + GAP);
  const y = PAD + 56 + Math.floor(i / cols) * (cellH + GAP);
  ictx.drawImage(t.img, x, y, thumbW, th(t.img));
  drawText(ihost, label, t.title, x, y + th(t.img) + 18, 13, ink);
  drawText(ihost, labelLight, t.file, x, y + th(t.img) + 33, 11, '#555555');
});
await fs.writeFile(path.join(OUT, 'index.png'), idx.toBuffer('image/png'));

await fs.writeFile(
  path.join(OUT, 'README.txt'),
  `PHOTO DIARY: REVIEW SHEETS
==========================

What these are
--------------
Pictures of every kind of page in the diary, so you can look at them together before
anything is printed. They are small versions of the real pages (the real pages print
sharp at full size). The pictures are made-up scenery and the names, phone number and
birthdays are made up, so nothing here is private.

Start with index.png. It shows all 16 sheets at a glance. Then open any sheet to look
closer. Each sheet has a title, such as "Classic · Portrait · cover inside the PDF".

The 16 sheets
-------------
  4 styles:        Classic, Farmhouse, Blush, Modern
  2 page shapes:   Portrait (tall) and Landscape (wide)
  2 cover choices: "cover inside the PDF" (the cover is printed with the other pages) and
                   "separate cover file" (the cover is a separate file for card, and the
                   inside pages start on a right-hand page)

How to read a sheet
-------------------
Pages that sit side by side are a spread, the two pages you see when the diary is open.
The label under each says which pages they are. Left-hand pages have the binding on their
right edge and right-hand pages have it on their left, so the margin next to the
binding is wider (15 mm) than the other three (10 mm).

Each week spread has a photo on the left and the planner on the right.

Things worth looking at
-----------------------
  - Is there enough room to write on each day? Each day has the day name on its first
    line and three more lines below it.
  - Is the writing (the typed text) easy to read? One long entry is cut off with "…" on
    purpose, to show what happens when there is too much to fit.
  - Do the colours and the fonts feel right for the style?
  - On the covers: which of the three layouts do you like?
  - Is anything too close to the edge or the binding? Photos and cover backgrounds run to the page
    edge on three sides and stop at the binding margin (the printer leaves about 5 mm blank).
  - The shaded days are school holidays (this demo uses a made-up school with one term
    date moved by a day). Holidays are in the accent colour.

Tell me what to change. Nothing is final until you print a proof.
`,
);
console.log(`Done. ${names.length} sheets, index.png and README.txt are in ${OUT}`);
