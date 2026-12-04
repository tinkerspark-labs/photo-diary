import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  OFFICEWORKS_BOUND,
  buildDemoDoc,
  buildPages,
  buildProofPages,
  getPreset,
  type DiaryDoc,
  type PageRef,
} from '@photo-diary/renderer';
import { demoImageBytes } from '../src/dev/demoImages.js';
import { toCmykJpeg } from '../src/export/cmyk.js';
import { PdfBuilder, ServerAssets } from '../src/export/pdf.js';
import { renderPages } from '../src/export/pipeline.js';
import { loadPresetFonts } from '../src/fonts/library.js';

/**
 * Writes a demo proof PDF (DD-17): a short run of the diary with true sides, optionally with the
 * print-check spread. `--cmyk` converts each page with sharp's built-in CMYK profile (a spike for D5,
 * RGB stays the default). `--single week-planner:2` writes one page instead, for printing at home.
 *   npm run proof -- --demo --print-check --out .devdata/review/proof-demo-rgb.pdf
 *   npm run proof -- --demo --print-check --cmyk --out .devdata/review/proof-demo-cmyk.pdf
 *   npm run proof -- --demo --theme modern --single week-planner:2 --out modern-planner.pdf
 * Picking the weeks automatically is Phase 4; here they are named (default 1, 2, 12).
 */
const { values } = parseArgs({
  options: {
    demo: { type: 'boolean' },
    out: { type: 'string' },
    pages: { type: 'string', default: '8' },
    weeks: { type: 'string' },
    'print-check': { type: 'boolean' },
    cmyk: { type: 'boolean' },
    single: { type: 'string' },
    theme: { type: 'string' },
    orientation: { type: 'string' },
    cover: { type: 'string' },
    dpi: { type: 'string' },
    'day-names': { type: 'string' },
    help: { type: 'boolean' },
  },
});

if (values.help || !values.demo || !values.out) {
  console.log(`Usage: npm run proof -- --demo --out <file.pdf> [--pages 4|6|8] [--weeks 1,2,12] [--print-check]
       [--cmyk] [--single <kind[:week]>] [--theme classic|farmhouse|blush|modern]
       [--orientation portrait|landscape] [--cover combined|separate] [--dpi 300]
  --cmyk           convert every page with sharp's built-in CMYK profile (D5 spike; RGB is the default)
  --single         one page only, for example week-planner:2, week-photo:1, cover, print-check:1 or :2`);
  process.exit(values.help ? 0 : 1);
}

const theme = values.theme ? getPreset(values.theme) : undefined;
if (values.theme && !theme) throw new Error(`There is no theme called "${values.theme}".`);
const doc: DiaryDoc = buildDemoDoc({
  theme,
  orientation: values.orientation as DiaryDoc['orientation'] | undefined,
  coverMode: values.cover as DiaryDoc['coverMode'] | undefined,
  dayNames: values['day-names'] as DiaryDoc['settings']['dayNames'] | undefined,
});
const input = {
  year: doc.year,
  startMonth: doc.startMonth,
  coverMode: doc.coverMode,
  notesPages: doc.notesPages,
};

let refs: PageRef[];
if (values.single) {
  const [kind, arg] = values.single.split(':');
  if (kind === 'print-check') {
    // Numbered like the page itself says: print-check:1 is "1 of 2" (colour and type), :2 is "2 of 2".
    const n = Number(arg ?? 1);
    if (n !== 1 && n !== 2)
      throw new Error('The print check has two pages: use print-check:1 or print-check:2.');
    const part = (n - 1) as 0 | 1;
    refs = [
      { number: 1, side: part === 0 ? 'verso' : 'recto', page: { kind: 'print-check', part } },
    ];
  } else {
    const found = buildPages(input).inside.find(
      (p) =>
        p.page.kind === kind &&
        (arg === undefined || ('week' in p.page && p.page.week === Number(arg))),
    );
    if (!found) throw new Error(`There is no page called "${values.single}".`);
    refs = [{ ...found, number: 1 }];
  }
} else {
  const pages = Number(values.pages) as 4 | 6 | 8;
  const printCheck = !!values['print-check'];
  const slots = (pages - 2) / 2 - (printCheck ? 1 : 0);
  if (![4, 6, 8].includes(pages)) throw new Error('--pages must be 4, 6 or 8.');
  const weeks = values.weeks ? values.weeks.split(',').map(Number) : [1, 2, 12].slice(0, slots);
  refs = buildProofPages({ ...input, pages, weeks, printCheck });
}

const cmyk = !!values.cmyk;
const dpi = values.dpi ? Number(values.dpi) : OFFICEWORKS_BOUND.dpi;
const profile = { ...OFFICEWORKS_BOUND, dpi };
const assets = new ServerAssets(loadPresetFonts());
const title = `Photo Diary demo proof${cmyk ? ' (CMYK)' : ' (RGB)'}`;
const builder = await PdfBuilder.create(doc, profile, title);
const warnings: string[] = [];
for await (const page of renderPages(
  doc,
  refs,
  profile,
  assets,
  (id) => demoImageBytes(id),
  cmyk ? 'png' : 'jpeg',
  dpi,
)) {
  await builder.addJpegPage(cmyk ? await toCmykJpeg(page.data) : page.data, page.ref.side);
  for (const w of page.warnings) if (!warnings.includes(w.message)) warnings.push(w.message);
}
const pdf = await builder.save();
const out = path.resolve(process.env.INIT_CWD ?? process.cwd(), values.out);
await fs.mkdir(path.dirname(out), { recursive: true });
await fs.writeFile(out, pdf);
console.log(
  `${refs.map((r) => `${r.number}${r.side[0]}:${r.page.kind}${'week' in r.page ? r.page.week : ''}${'part' in r.page ? r.page.part : ''}`).join(' ')}\n` +
    `${builder.pageCount} page${builder.pageCount === 1 ? '' : 's'}, ${cmyk ? 'CMYK' : 'RGB'}, ${doc.theme.name}, ${doc.orientation}, ${(pdf.length / 1048576).toFixed(1)} MB -> ${out}` +
    (warnings.length
      ? `\n${warnings.length} warning(s):\n${warnings.map((w) => '  - ' + w).join('\n')}`
      : ''),
);
