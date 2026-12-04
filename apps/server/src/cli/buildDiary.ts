import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  OFFICEWORKS_BOUND,
  buildPages,
  buildProofPages,
  buildWeeks,
  defaultSettings,
  getPreset,
  importActCalendar,
  newBirthdayPhoto,
  newPhotoPlacement,
  type CoverMode,
  type DiaryDoc,
  type Orientation,
  type PageRef,
  type WeekContent,
} from '@photo-diary/renderer';
import { parseDatesCsv } from '../dates/csv.js';
import { exportPdf } from '../export/pipeline.js';
import { ServerAssets } from '../export/pdf.js';
import { loadPresetFonts } from '../fonts/library.js';
import { ingestImage, UnreadableImageError } from '../images/ingest.js';

/**
 * Plan B (DD-30): a complete diary PDF from a folder of photos named by week plus a dates file, with no web
 * app and no database. It uses the same page builder, renderer and PDF code as the real export, so it works
 * with the server down, including from the container on the NAS.
 */
export interface BuildOptions {
  photosDir: string;
  /** A dates.csv (see src/dates/csv.ts). Optional. */
  datesFile?: string;
  year: number;
  startMonth?: number;
  orientation?: Orientation;
  theme?: string;
  coverMode?: CoverMode;
  notesPages?: number;
  dayNames?: 'short' | 'full';
  /** An 8-page proof (cover, three week spreads, back) instead of the whole diary. */
  proof?: boolean;
  dpi?: number;
  /** Where the diary goes. In separate mode the cover file sits beside it as `<name>-Cover.pdf`. */
  out: string;
}

export interface BuildSummary {
  files: { path: string; pages: number; bytes: number; kind: 'diary' | 'inside' | 'cover' }[];
  weeks: number;
  weeksWithPhoto: number;
  weeksWithoutPhoto: number[];
  /** Photo files in the folder that were not used, with the reason. */
  notUsed: { file: string; reason: string }[];
  /** Photos that could not be read (such as HEIC), so their week prints blank. */
  unreadable: { file: string; message: string }[];
  /** From the dates file. */
  dates: { birthdays: number; events: number; problems: string[] };
  warnings: string[];
  notes: string[];
}

export class PlanBError extends Error {}

const EXT = '(?:jpe?g|png|webp|avif)';
const WEEK_RE = new RegExp(`^(?:week[-_ ]?|w)?0*(\\d{1,3})\\.${EXT}$`, 'i');
const COVER_RE = new RegExp(`^cover\\.${EXT}$`, 'i');
const BACK_RE = new RegExp(`^back\\.${EXT}$`, 'i');
const IGNORED = /^(\.|thumbs\.db$|desktop\.ini$)/i;

export interface PhotoScan {
  weeks: Map<number, string>;
  cover?: string;
  back?: string;
  others: string[];
}

/** Sorts a folder's files into week photos, the cover, the back and everything else. Two files for one week is an error. */
export function scanPhotos(files: string[]): PhotoScan {
  const scan: PhotoScan = { weeks: new Map(), others: [] };
  const clash = (what: string, a: string, b: string) => {
    throw new PlanBError(
      `${what} has two photos: "${a}" and "${b}". Keep just one of them and run it again.`,
    );
  };
  for (const f of [...files].sort()) {
    if (IGNORED.test(f)) continue;
    let m: RegExpExecArray | null;
    if (COVER_RE.test(f)) {
      if (scan.cover) clash('The cover', scan.cover, f);
      scan.cover = f;
    } else if (BACK_RE.test(f)) {
      if (scan.back) clash('The back cover', scan.back, f);
      scan.back = f;
    } else if ((m = WEEK_RE.exec(f))) {
      const n = Number(m[1]);
      const prev = scan.weeks.get(n);
      if (prev) clash(`Week ${n}`, prev, f);
      scan.weeks.set(n, f);
    } else scan.others.push(f);
  }
  return scan;
}

export async function buildDiaryFromFolder(o: BuildOptions): Promise<BuildSummary> {
  const startMonth = o.startMonth ?? 1;
  const orientation = o.orientation ?? 'portrait';
  const coverMode = o.coverMode ?? 'combined';
  const theme = getPreset(o.theme ?? 'classic');
  if (!theme)
    throw new PlanBError(
      `There is no theme called "${o.theme}". Try classic, farmhouse, blush or modern.`,
    );
  if (!Number.isInteger(o.year) || o.year < 2020 || o.year > 2100)
    throw new PlanBError('The year must be between 2020 and 2100.');
  if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12)
    throw new PlanBError('The start month must be a number from 1 to 12 (7 for July).');
  if (
    o.notesPages !== undefined &&
    (!Number.isInteger(o.notesPages) || o.notesPages < 2 || o.notesPages > 8)
  )
    throw new PlanBError('The number of notes pages must be from 2 to 8.');

  let names: string[];
  try {
    names = (await fs.readdir(o.photosDir, { withFileTypes: true }))
      .filter((e) => e.isFile())
      .map((e) => e.name);
  } catch {
    throw new PlanBError(
      `The photo folder "${o.photosDir}" can't be opened. Check the name and try again.`,
    );
  }
  const scan = scanPhotos(names);
  const weeks = buildWeeks(o.year, startMonth);
  const n = weeks.length;

  const summary: BuildSummary = {
    files: [],
    weeks: n,
    weeksWithPhoto: 0,
    weeksWithoutPhoto: [],
    notUsed: [],
    unreadable: [],
    dates: { birthdays: 0, events: 0, problems: [] },
    warnings: [],
    notes: [],
  };

  // The dates file.
  const dates = o.datesFile
    ? parseDatesCsv(
        await fs.readFile(o.datesFile, 'utf8').catch(() => {
          throw new PlanBError(`The dates file "${o.datesFile}" can't be opened.`);
        }),
      )
    : undefined;
  if (dates?.errors.length)
    throw new PlanBError(
      `The dates file has problems, so nothing was made:\n  ${dates.errors.join('\n  ')}`,
    );
  if (!dates) summary.notes.push('No dates file was given, so there are no birthdays or events.');

  // Photos: read each into the same four-size store the server uses, one at a time.
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'photo-diary-planb-'));
  const ready = new Map<string, string>(); // file name -> image id
  const use = async (file: string | undefined): Promise<string | undefined> => {
    if (!file) return undefined;
    const known = ready.get(file);
    if (known) return known;
    try {
      const id = `f${ready.size}`;
      await ingestImage(
        await fs.readFile(path.join(o.photosDir, file)),
        path.join(work, id),
        path.extname(file).slice(1).toLowerCase(),
      );
      ready.set(file, id);
      return id;
    } catch (e) {
      if (e instanceof UnreadableImageError) summary.unreadable.push({ file, message: e.message });
      else throw e;
      return undefined;
    }
  };

  try {
    const weekDocs: Record<number, WeekContent> = {};
    for (const w of weeks) {
      const file = scan.weeks.get(w.n);
      const id = await use(file);
      weekDocs[w.n] = id ? { photo: newPhotoPlacement(id) } : {};
      if (id) summary.weeksWithPhoto++;
      else summary.weeksWithoutPhoto.push(w.n);
    }
    for (const [wk, file] of scan.weeks)
      if (wk > n || wk < 1)
        summary.notUsed.push({
          file,
          reason: `a ${o.year} diary starting in month ${startMonth} has ${n} weeks, so there is no week ${wk}`,
        });
    const coverId = await use(scan.cover);
    const backId = await use(scan.back);

    const settings = defaultSettings(dates?.title ?? `Diary ${o.year}`);
    settings.cover = {
      layout: coverId ? 'full-photo' : 'title-only',
      ...(coverId ? { photo: newPhotoPlacement(coverId) } : {}),
    };
    settings.back = {
      layout: backId ? 'photo-text' : 'text',
      text: '',
      ...(backId ? { photo: newPhotoPlacement(backId) } : {}),
    };
    settings.frontMatter = {
      owner: dates?.owner ?? '',
      phone: dates?.phone ?? '',
      address: dates?.address ?? [],
      contactLines: 4,
    };
    if (o.dayNames) settings.dayNames = o.dayNames;

    const birthdays = [];
    for (const [i, b] of (dates?.birthdays ?? []).entries()) {
      const photoFile = dates?.birthdayPhotoFiles[b.name.toLowerCase()];
      let photo;
      if (photoFile) {
        if (!names.includes(photoFile))
          summary.dates.problems.push(
            `${b.name}'s photo "${photoFile}" isn't in the photo folder.`,
          );
        else {
          const id = await use(photoFile);
          if (id) photo = newBirthdayPhoto(id);
        }
      }
      birthdays.push({ id: `b${i}`, ...b, ...(photo ? { photo } : {}) });
    }
    summary.dates.birthdays = birthdays.length;
    summary.dates.events = dates?.events.length ?? 0;

    const used = new Set([
      ...scan.weeks.values(),
      scan.cover,
      scan.back,
      ...Object.values(dates?.birthdayPhotoFiles ?? {}),
    ]);
    for (const f of scan.others)
      if (!used.has(f))
        summary.notUsed.push({
          file: f,
          reason: "the name isn't a week number (try week-01.jpg), cover.jpg or back.jpg",
        });

    const school = importActCalendar(o.year, {
      id: 'cal-act',
      name: 'ACT public schools',
      colour: '#3b6ea5',
    });
    if (!school)
      summary.notes.push(
        `There is no built-in ACT school or holiday data for ${o.year}, so terms and public holidays are not shown.`,
      );
    const doc: DiaryDoc = {
      year: o.year,
      startMonth,
      orientation,
      coverMode,
      notesPages: o.notesPages ?? 4,
      theme,
      settings,
      weeks: weekDocs,
      events: (dates?.events ?? []).map((e, i) => ({ id: `e${i}`, ...e })),
      birthdays,
      schoolCalendars: school ? [school] : [],
    };

    const dpi = o.dpi ?? OFFICEWORKS_BOUND.dpi;
    const profile = { ...OFFICEWORKS_BOUND, dpi };
    const assets = new ServerAssets(loadPresetFonts());
    const loadBytes = async (id: string) => fs.readFile(path.join(work, id, 'print.jpg'));
    const book = buildPages({
      year: doc.year,
      startMonth: doc.startMonth,
      coverMode: doc.coverMode,
      notesPages: doc.notesPages,
    });
    const warnings = new Set<string>();

    const write = async (
      refs: PageRef[],
      file: string,
      title: string,
      kind: BuildSummary['files'][number]['kind'],
    ) => {
      const r = await exportPdf(doc, refs, profile, assets, loadBytes, title);
      const mb = r.pdf.length / 1048576;
      if (mb > profile.maxFileMb)
        throw new PlanBError(
          `The diary came out at ${mb.toFixed(0)} MB, which is over the ${profile.maxFileMb} MB limit for an online order. Use fewer or smaller photos.`,
        );
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, r.pdf);
      summary.files.push({ path: file, pages: r.pages, bytes: r.pdf.length, kind });
      for (const w of r.warnings) warnings.add(w.message);
      if (mb > profile.warnFileMb)
        warnings.add(
          `The file is ${mb.toFixed(0)} MB, which is large. Check Officeworks will take it.`,
        );
    };

    const base = o.out.replace(/\.pdf$/i, '');
    if (o.proof) {
      const pick = [...new Set([1, Math.max(2, Math.ceil(n / 2)), n])].slice(0, 3);
      const refs = buildProofPages({
        year: doc.year,
        startMonth: doc.startMonth,
        coverMode: doc.coverMode,
        notesPages: doc.notesPages,
        pages: 8,
        weeks: pick,
        printCheck: false,
      });
      await write(
        refs,
        `${base}.pdf`,
        `Photo Diary ${o.year} (proof)`,
        coverMode === 'separate' ? 'inside' : 'diary',
      );
    } else {
      await write(
        book.inside,
        `${base}.pdf`,
        `Photo Diary ${o.year}`,
        coverMode === 'separate' ? 'inside' : 'diary',
      );
      if (coverMode === 'separate')
        await write(book.cover, `${base}-Cover.pdf`, `Photo Diary ${o.year} (cover)`, 'cover');
    }
    summary.warnings = [...warnings];
    const big = summary.files.find((f) => f.bytes > 50 * 1048576);
    if (big)
      summary.notes.push(
        "The file is over 50 MB, so it can't go through the self-serve machines. Order it online or at the counter.",
      );
    summary.notes.push(
      orientation === 'portrait'
        ? 'Print double-sided and flip on the long edge.'
        : 'Print double-sided and flip on the short edge.',
    );
    return summary;
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}

export function describe(s: BuildSummary): string {
  const out: string[] = [];
  for (const f of s.files)
    out.push(
      `Made ${f.path}: ${f.pages} pages, ${(f.bytes / 1048576).toFixed(1)} MB (${f.kind === 'cover' ? 'cover file' : f.kind === 'inside' ? 'inside pages' : 'whole diary'}).`,
    );
  out.push(`${s.weeksWithPhoto} of ${s.weeks} weeks have a photo.`);
  if (s.weeksWithoutPhoto.length)
    out.push(`Weeks with no photo (they print blank): ${s.weeksWithoutPhoto.join(', ')}.`);
  out.push(`Dates file: ${s.dates.birthdays} birthdays, ${s.dates.events} events.`);
  for (const p of s.dates.problems) out.push(`  - ${p}`);
  if (s.unreadable.length) {
    out.push('Photos that could not be read:');
    for (const u of s.unreadable) out.push(`  - ${u.file}: ${u.message}`);
  }
  if (s.notUsed.length) {
    out.push('Files that were not used:');
    for (const u of s.notUsed) out.push(`  - ${u.file}: ${u.reason}`);
  }
  if (s.warnings.length) {
    out.push('Things to check:');
    for (const w of s.warnings) out.push(`  - ${w}`);
  }
  for (const n of s.notes) out.push(n);
  return out.join('\n');
}

const USAGE = `Plan B: make a whole diary PDF from a folder of photos, without the web app.

  npm run build-diary -- --photos <folder> --dates <dates.csv> --year 2027 --out diary.pdf

  --photos       folder of photos named by week: week-01.jpg, week-2.jpg, 03.jpg, w12.png ...
                 plus optional cover.jpg and back.jpg
  --dates        optional dates.csv (type,date,text,extra): birthday, event, title, owner, phone, address
  --year         the diary's year
  --out          where to write the PDF (separate covers also write <name>-Cover.pdf)
  --orientation  portrait (default) or landscape
  --theme        classic (default), farmhouse, blush or modern
  --cover        combined (default) or separate
  --start-month  1 to 12 (default 1)    --notes <pages>    --day-names short|full
  --proof        make an 8-page proof instead of the whole diary
`;

async function main() {
  const { values } = parseArgs({
    options: {
      photos: { type: 'string' },
      dates: { type: 'string' },
      year: { type: 'string' },
      out: { type: 'string' },
      orientation: { type: 'string' },
      theme: { type: 'string' },
      cover: { type: 'string' },
      'start-month': { type: 'string' },
      notes: { type: 'string' },
      'day-names': { type: 'string' },
      proof: { type: 'boolean' },
      dpi: { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help || !values.photos || !values.year || !values.out) {
    console.log(USAGE);
    process.exit(values.help ? 0 : 1);
  }
  const cwd = process.env.INIT_CWD ?? process.cwd();
  const abs = (p: string) => path.resolve(cwd, p);
  const oneOf = <T extends string>(
    v: string | undefined,
    allowed: T[],
    what: string,
  ): T | undefined => {
    if (v === undefined) return undefined;
    if (!allowed.includes(v as T)) throw new PlanBError(`${what} must be ${allowed.join(' or ')}.`);
    return v as T;
  };
  try {
    const summary = await buildDiaryFromFolder({
      photosDir: abs(values.photos),
      datesFile: values.dates ? abs(values.dates) : undefined,
      year: Number(values.year),
      out: abs(values.out),
      orientation: oneOf(values.orientation, ['portrait', 'landscape'], '--orientation'),
      theme: values.theme,
      coverMode: oneOf(values.cover, ['combined', 'separate'], '--cover'),
      startMonth: values['start-month'] ? Number(values['start-month']) : undefined,
      notesPages: values.notes ? Number(values.notes) : undefined,
      dayNames: oneOf(values['day-names'], ['short', 'full'], '--day-names'),
      proof: values.proof,
      dpi: values.dpi ? Number(values.dpi) : undefined,
    });
    console.log(describe(summary));
  } catch (e) {
    if (e instanceof PlanBError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
