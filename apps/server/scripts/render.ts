import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  OFFICEWORKS_BOUND,
  CALENDAR_STAPLED,
  buildCalendarPages,
  buildDemoCalendar,
  buildDemoDoc,
  buildPages,
  calendarPageImageIds,
  getPreset,
  type DiaryDoc,
  type PageRef,
} from '@photo-diary/renderer';
import { demoImageBytes } from '../src/dev/demoImages.js';
import { renderPages } from '../src/export/pipeline.js';
import { ServerAssets, renderCalendarPageImage } from '../src/export/pdf.js';
import { loadPresetFonts } from '../src/fonts/library.js';

/**
 * Renders pages of a diary to PNG with the same pipeline as the export.
 *   npm run render -- --demo --page 7 --out page.png
 *   npm run render -- --demo --page all --out .devdata/render --orientation landscape --cover separate
 * (The `--diary <id>` form arrives in Phase 2, once diaries are stored in the database.)
 */
const { values } = parseArgs({
  options: {
    demo: { type: 'boolean' },
    calendar: { type: 'boolean' },
    paper: { type: 'string' },
    'week-start': { type: 'string' },
    doc: { type: 'string' },
    page: { type: 'string', default: 'all' },
    out: { type: 'string' },
    orientation: { type: 'string' },
    cover: { type: 'string' },
    theme: { type: 'string' },
    layout: { type: 'string' },
    'day-names': { type: 'string' },
    weekend: { type: 'boolean' },
    'day-label': { type: 'string' },
    'per-day': { type: 'boolean' },
    file: { type: 'string', default: 'inside' },
    dpi: { type: 'string' },
    help: { type: 'boolean' },
  },
});

if (values.help || (!values.demo && !values.doc && !values.calendar) || !values.out) {
  console.log(`Usage: npm run render -- (--demo | --doc <file.json>) --out <file.png | folder>
  --page <n | all | 1,5,7-9>      page numbers in the chosen file (default all)
  --file inside|cover             which PDF's pages (cover is the 2-page cover file; separate mode only)
  --orientation portrait|landscape   --cover combined|separate   --theme classic|farmhouse|blush|modern
  --calendar [--paper A5|A4] [--week-start sunday|monday]   a wall calendar (DD-33): pages 1-28, A5 or A4 landscape pages, spine across the middle
  --layout two-column|seven-column   --day-names short|full   --day-label inline|split|left-column|stacked|tab   --per-day   --weekend (portrait: Saturday and Sunday side by side)   --dpi <n>  (default: the profile's, 300)`);
  process.exit(values.help ? 0 : 1);
}

let theme = values.theme ? getPreset(values.theme) : undefined;
if (values.theme && !theme) throw new Error(`There is no theme called "${values.theme}".`);
// A look-development aid: try a day-label style or a colour for each day on any preset.
if (values['day-label'] || values['per-day']) {
  const base = theme ?? getPreset('classic')!;
  theme = {
    ...base,
    style: {
      ...base.style,
      ...(values['day-label']
        ? { dayLabel: values['day-label'] as typeof base.style.dayLabel }
        : {}),
      ...(values['per-day'] ? { dayColours: 'per-day' as const } : {}),
    },
    colours: {
      ...base.colours,
      days: ['#9a3412', '#a16207', '#166534', '#0f766e', '#1d4ed8', '#6d28d9', '#be185d'],
    },
  };
}
const doc: DiaryDoc = values.doc
  ? (JSON.parse(
      await fs.readFile(path.resolve(process.env.INIT_CWD ?? process.cwd(), values.doc), 'utf8'),
    ) as DiaryDoc)
  : buildDemoDoc({
      orientation: values.orientation as DiaryDoc['orientation'] | undefined,
      coverMode: values.cover as DiaryDoc['coverMode'] | undefined,
      plannerLayout: values.layout as DiaryDoc['settings']['plannerLayout'] | undefined,
      weekendTogether: values.weekend,
      dayNames: values['day-names'] as DiaryDoc['settings']['dayNames'] | undefined,
      theme,
    });

if (values.calendar) {
  const paper = (values.paper ?? 'A5').toUpperCase();
  if (paper !== 'A5' && paper !== 'A4')
    throw new Error(`--paper must be A5 or A4 (the page size), not "${values.paper}".`);
  const weekStartWord = (values['week-start'] ?? 'sunday').toLowerCase();
  if (weekStartWord !== 'sunday' && weekStartWord !== 'monday')
    throw new Error(`--week-start must be sunday or monday, not "${values['week-start']}".`);
  const cal = buildDemoCalendar({
    paper,
    weekStart: weekStartWord === 'monday' ? 1 : 0,
    theme,
  });
  const book = buildCalendarPages({ notesPages: cal.notesPages });
  const wanted = new Set<number>();
  for (const part of (values.page ?? 'all') === 'all'
    ? [`1-${book.pages.length}`]
    : values.page!.split(',')) {
    const [a, b] = part.split('-').map(Number) as [number, number | undefined];
    if (!Number.isInteger(a) || (b !== undefined && !Number.isInteger(b)))
      throw new Error(`"${part}" isn't a page number or a range such as 3-5.`);
    for (let n = a; n <= (b ?? a); n++) wanted.add(n);
  }
  const picked = book.pages.filter((p) => wanted.has(p.number));
  if (picked.length !== wanted.size)
    throw new Error(`Some of those pages don't exist (the calendar has ${book.pages.length}).`);
  const base = process.env.INIT_CWD ?? process.cwd();
  const outPath = path.resolve(base, values.out);
  const single = picked.length === 1 && outPath.toLowerCase().endsWith('.png');
  if (!single) await fs.mkdir(outPath, { recursive: true });
  const dpi = values.dpi ? Number(values.dpi) : CALENDAR_STAPLED.dpi;
  const assets = new ServerAssets(loadPresetFonts());
  for (const ref of picked) {
    const ids = calendarPageImageIds(ref, cal);
    for (const id of ids)
      if (!assets.hasImage(id)) await assets.addImage(id, await demoImageBytes(id));
    const out = renderCalendarPageImage(ref, cal, assets, CALENDAR_STAPLED, 'png', dpi);
    for (const id of ids) assets.removeImage(id);
    const file = single
      ? outPath
      : path.join(outPath, `calendar-page-${String(ref.number).padStart(3, '0')}.png`);
    await fs.writeFile(file, out.data);
    for (const w of out.warnings) console.log(`  warning (page ${ref.number}): ${w.message}`);
  }
  console.log(
    `${picked.length} calendar page${picked.length === 1 ? '' : 's'} written to ${outPath} (${cal.calendar!.paper} landscape pages, ${book.pages.length} in the booklet, ${dpi} dpi)`,
  );
  process.exit(0);
}

const book = buildPages(doc);
const pool: PageRef[] = values.file === 'cover' ? book.cover : book.inside;
if (pool.length === 0) throw new Error('This diary has no cover file (use --cover separate).');

function select(spec: string): PageRef[] {
  if (spec === 'all') return pool;
  const wanted = new Set<number>();
  for (const part of spec.split(',')) {
    const [a, b] = part.split('-').map(Number) as [number, number | undefined];
    for (let n = a; n <= (b ?? a); n++) wanted.add(n);
  }
  const picked = pool.filter((p) => wanted.has(p.number));
  if (picked.length !== wanted.size)
    throw new Error(`Some of those pages don't exist (this file has ${pool.length}).`);
  return picked;
}
const refs = select(values.page!);
// npm runs this from apps/server, so resolve relative paths from where the command was typed.
const base = process.env.INIT_CWD ?? process.cwd();
const outPath = path.resolve(base, values.out);

const assets = new ServerAssets(loadPresetFonts());
const single = refs.length === 1 && outPath.toLowerCase().endsWith('.png');
if (!single) await fs.mkdir(outPath, { recursive: true });
const dpi = values.dpi ? Number(values.dpi) : OFFICEWORKS_BOUND.dpi;

let count = 0;
for await (const page of renderPages(
  doc,
  refs,
  OFFICEWORKS_BOUND,
  assets,
  (id) => demoImageBytes(id),
  'png',
  dpi,
)) {
  const file = single
    ? outPath
    : path.join(outPath, `${values.file}-page-${String(page.ref.number).padStart(3, '0')}.png`);
  await fs.writeFile(file, page.data);
  for (const w of page.warnings) console.log(`  warning (page ${page.ref.number}): ${w.message}`);
  count++;
}
console.log(
  `${count} page${count === 1 ? '' : 's'} written to ${outPath} (${doc.orientation}, ${doc.coverMode}, ${book.inside.length} inside pages` +
    `${book.cover.length ? ` + ${book.cover.length} cover pages` : ''}, ${dpi} dpi)`,
);
