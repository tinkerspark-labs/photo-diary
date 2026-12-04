import { isValidDate, type Birthday, type DiaryEvent } from '@photo-diary/renderer';

/**
 * The dates file (DD-30): one plain CSV that the app imports and exports and the Plan B command reads,
 * so dates are typed once. Columns are `type,date,text,extra`:
 *
 *   birthday,2022-01-04,Anna            (the year is the year of birth; `--01-04` leaves it out)
 *   event,2027-03-20,School fair
 *   title,,Our Year at the Lake        owner / phone / address work the same way
 *
 * Blank lines and lines starting with # are ignored. It is pure (no files, no database).
 */
export interface DatesFile {
  birthdays: Omit<Birthday, 'id'>[];
  events: Omit<DiaryEvent, 'id'>[];
  title?: string;
  owner?: string;
  phone?: string;
  address: string[];
  /** Plan B: a birthday's photo file name, by the person's name. */
  birthdayPhotoFiles: Record<string, string>;
  /** Plain-English problems, each starting with its line number. A file with any of these isn't applied. */
  errors: string[];
}

interface Record_ {
  line: number;
  fields: string[];
}

/** Splits CSV text into records, honouring quotes (commas and "" inside quotes), CRLF and a leading BOM. */
export function splitCsv(text: string): { records: Record_[]; unclosedQuoteLine?: number } {
  const records: Record_[] = [];
  let fields: string[] = [];
  let cur = '';
  let quoted = false;
  let quoteStart = 0;
  let line = 1;
  let recordLine = 1;
  const t = text.replace(/^\uFEFF/, '');
  const endRecord = () => {
    fields.push(cur);
    cur = '';
    if (!(fields.length === 1 && fields[0]!.trim() === ''))
      records.push({ line: recordLine, fields });
    fields = [];
  };
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (quoted) {
      if (ch === '"') {
        if (t[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else {
        if (ch === '\n') line++;
        cur += ch;
      }
    } else if (ch === '"' && cur === '') {
      quoted = true;
      quoteStart = line;
    } else if (ch === ',') {
      fields.push(cur);
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      endRecord();
      line++;
      recordLine = line;
    } else cur += ch;
  }
  if (quoted) return { records, unclosedQuoteLine: quoteStart };
  if (cur !== '' || fields.length) endRecord();
  return { records };
}

const LEAP = 2024; // a year that has 29 Feb, for checking a birthday without a year

function parseBirthdayDate(s: string): { month: number; day: number; year?: number } | undefined {
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m)
    return isValidDate(s)
      ? { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) }
      : undefined;
  m = /^(?:--|\?\?\?\?-)(\d{2})-(\d{2})$/.exec(s);
  if (m && isValidDate(`${LEAP}-${m[1]}-${m[2]}`))
    return { month: Number(m[1]), day: Number(m[2]) };
  return undefined;
}

const TYPES = ['birthday', 'event', 'title', 'owner', 'phone', 'address'];

export function parseDatesCsv(text: string): DatesFile {
  const out: DatesFile = {
    birthdays: [],
    events: [],
    address: [],
    birthdayPhotoFiles: {},
    errors: [],
  };
  const { records, unclosedQuoteLine } = splitCsv(text);
  const err = (line: number, msg: string) => out.errors.push(`Line ${line}: ${msg}`);
  if (unclosedQuoteLine) err(unclosedQuoteLine, 'a quote mark was opened but never closed.');
  let first = true;
  for (const { line, fields } of records) {
    const [typeRaw = '', dateRaw = '', textRaw = '', extraRaw = ''] = fields.map((f) => f.trim());
    if (typeRaw.startsWith('#')) continue;
    const type = typeRaw.toLowerCase();
    if (first) {
      first = false;
      if (type === 'type') continue; // the header row
    }
    if (!TYPES.includes(type)) {
      err(line, `"${typeRaw}" isn't a kind of row. Use ${TYPES.join(', ')}.`);
      continue;
    }
    if (type === 'birthday') {
      const d = parseBirthdayDate(dateRaw);
      if (!textRaw) err(line, 'a birthday needs a name in the third column.');
      else if (!d)
        err(
          line,
          `${dateRaw === '' ? 'a birthday needs a date' : `"${dateRaw}" isn't a real date`}. Use 2022-01-04, or --01-04 if you don't know the year.`,
        );
      else {
        out.birthdays.push({
          name: textRaw,
          month: d.month,
          day: d.day,
          ...(d.year ? { year: d.year } : {}),
        });
        if (extraRaw) out.birthdayPhotoFiles[textRaw.toLowerCase()] = extraRaw;
      }
    } else if (type === 'event') {
      if (!textRaw) err(line, 'an event needs some text in the third column.');
      else if (!isValidDate(dateRaw))
        err(
          line,
          `${dateRaw === '' ? 'an event needs a date' : `${dateRaw} isn't a real date`}. Use the form 2027-03-20.`,
        );
      else out.events.push({ date: dateRaw, text: textRaw });
    } else {
      if (!textRaw) err(line, `a ${type} row needs its text in the third column.`);
      else if (type === 'address') out.address.push(textRaw);
      else out[type as 'title' | 'owner' | 'phone'] = textRaw;
    }
  }
  return out;
}

const q = (s: string) => (/[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s);
const p2 = (n: number) => String(n).padStart(2, '0');

/** Writes the same format back out, so what was typed in the app can feed Plan B. */
export function writeDatesCsv(
  f: Pick<DatesFile, 'birthdays' | 'events' | 'title' | 'owner' | 'phone' | 'address'>,
): string {
  const rows: string[][] = [['type', 'date', 'text', 'extra']];
  if (f.title) rows.push(['title', '', f.title, '']);
  if (f.owner) rows.push(['owner', '', f.owner, '']);
  if (f.phone) rows.push(['phone', '', f.phone, '']);
  for (const a of f.address) rows.push(['address', '', a, '']);
  for (const b of f.birthdays)
    rows.push([
      'birthday',
      b.year ? `${b.year}-${p2(b.month)}-${p2(b.day)}` : `--${p2(b.month)}-${p2(b.day)}`,
      b.name,
      '',
    ]);
  for (const e of [...f.events].sort((a, b) => a.date.localeCompare(b.date)))
    rows.push(['event', e.date, e.text, '']);
  return rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
}
