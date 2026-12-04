import { useMemo, useState } from 'react';
import {
  actYear,
  daysInMonth,
  defaultSettings,
  newBirthdayPhoto,
  type Birthday,
  type DiaryEvent,
  type DiarySettings,
  type Sticker,
} from '@photo-diary/renderer';
import { type LibraryPhoto } from '../api/assets.js';
import { api } from '../api/client.js';
import { docs } from '../api/docs.js';
import { makeList } from '../api/listsApi.js';
import { ids } from '../api/ids.js';
import { panels } from '../api/panelsInstance.js';
import { bookOf, findDiaryPage, spreadOf } from '../api/spreads.js';
import { DayPhotos } from './DayPhotos.js';
import { DraftNumber } from './DraftNumber.js';
import { GuidesToggle } from './GuidesToggle.js';
import { HistoryButton, HistoryPanel } from './HistoryPanel.js';
import { Library, LIBRARY_SHEET } from './Library.js';
import { SpreadPreview } from './SpreadPreview.js';
import { useDiary } from './useDiary.js';
import { useVanilla } from './useStore.js';
import { hrefOf } from './useRoute.js';

/** "2026-11-14" as "14 Nov 2026"; anything else is shown as it came. */
function niceDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month.slice(0, 3)} ${m[1]}` : iso;
}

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
type Tab = 'birthdays' | 'events' | 'holidays' | 'files';
const TABS: { id: Tab; name: string }[] = [
  { id: 'birthdays', name: 'Birthdays' },
  { id: 'events', name: 'Events' },
  { id: 'holidays', name: 'Holidays' },
  { id: 'files', name: 'Dates file' },
];

/** Birthdays, one-off events, which holidays show, and the dates file: everything about dates, with the page they fill in beside it. */
export function DatesScreen({ id }: { id: string }) {
  const { diary, doc, status } = useDiary(id);
  const lists = useVanilla(docs.store, (s) => s.diaryLists[id]);
  const [tab, setTab] = useState<Tab>('birthdays');
  const [pickedList, setPickedList] = useState<string>();
  const spread = useMemo(() => {
    if (!doc) return undefined;
    const page = findDiaryPage(doc, 'birthdays') ?? findDiaryPage(doc, 'belongs-birthdays');
    return page ? spreadOf(bookOf(doc).inside, page) : undefined;
  }, [doc]);
  if (status === 'missing')
    return (
      <p className="error">
        That diary isn’t there. <a href={hrefOf({ name: 'diaries' })}>Back to My diaries</a>
      </p>
    );
  if (!diary || !doc || !spread) return <p>Loading the diary…</p>;

  // Each tab keeps its own document, so History follows the tab (the dates file has none).
  const firstBirthdayList = activeList(
    (lists?.info ?? []).filter((l) => l.kind === 'birthdays'),
    pickedList,
  );
  const historyKey = {
    birthdays: firstBirthdayList ? `list:${firstBirthdayList.id}` : undefined,
    events: `diary:${id}:events`,
    holidays: `diary:${id}:settings`,
    files: undefined,
  }[tab];
  const historyTitle = {
    birthdays: 'the birthdays',
    events: 'the events',
    holidays: 'the holiday choices',
    files: '',
  }[tab];

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>Dates</h1>
        <div className="row">
          {historyKey && <HistoryButton docKey={historyKey} />}
          <a className="btn" href={hrefOf({ name: 'diary', id })}>
            All weeks
          </a>
        </div>
      </div>
      {historyKey && <HistoryPanel docKey={historyKey} title={`History of ${historyTitle}`} />}
      <div className="editor-grid" style={{ marginTop: '1rem' }}>
        <div>
          <GuidesToggle />
          <SpreadPreview
            doc={doc}
            spread={spread}
            labels={['Belongs to', 'Birthdays and key dates']}
            startOn="right"
          />
        </div>
        <div className="editor-grid__side">
          <div className="tabs-row" role="tablist" aria-label="Dates">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                className={`btn ${tab === t.id ? 'btn--primary' : ''}`}
                onClick={() => setTab(t.id)}
              >
                {t.name}
              </button>
            ))}
          </div>
          <section
            className="panel"
            role="tabpanel"
            aria-label={TABS.find((t) => t.id === tab)!.name}
          >
            {tab === 'birthdays' && (
              <BirthdayLists
                id={id}
                canMake={diary.role === 'owner'}
                picked={pickedList}
                setPicked={setPickedList}
              />
            )}
            {tab === 'events' && <EventsTab id={id} events={doc.events} year={doc.year} />}
            {tab === 'holidays' && (
              <HolidaysTab
                id={id}
                title={diary.title}
                settings={doc.settings}
                years={[doc.year, ...(doc.startMonth === 1 ? [] : [doc.year + 1])]}
              />
            )}
            {tab === 'files' && <FilesTab id={id} />}
          </section>
        </div>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ birthdays

/** The list the Birthdays tab is working on: the one picked, else the first the person can change, else the first. */
function activeList<T extends { id: string; canEdit: boolean }>(
  mine: T[],
  picked?: string,
): T | undefined {
  return mine.find((l) => l.id === picked) ?? mine.find((l) => l.canEdit) ?? mine[0];
}

/** The birthday lists this diary shows: pick one to work on (when there are several), or make the first. */
function BirthdayLists({
  id,
  canMake,
  picked,
  setPicked,
}: {
  id: string;
  canMake: boolean;
  picked: string | undefined;
  setPicked: (id: string) => void;
}) {
  const lists = useVanilla(docs.store, (s) => s.diaryLists[id]);
  const entries = useVanilla(docs.store, (s) => s.docs);
  const mine = (lists?.info ?? []).filter((l) => l.kind === 'birthdays');
  const [error, setError] = useState('');
  const active = activeList(mine, picked);
  if (!active)
    return (
      <>
        <h2>Birthdays</h2>
        <p>This diary doesn’t show a birthday list yet.</p>
        {canMake ? (
          <button
            type="button"
            className="btn btn--primary needs-edit"
            onClick={async () => {
              const r = await makeList('birthdays', 'Birthdays');
              if (!r.ok) return setError(r.message);
              await docs.loadDiary(id);
            }}
          >
            Make a birthday list
          </button>
        ) : (
          <p>Ask the person who owns this diary to share a birthday list with you.</p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </>
    );
  const key = `list:${active.id}`;
  const items = ((entries[key]?.data as { items?: Birthday[] } | null)?.items ?? []) as Birthday[];
  return (
    <>
      {mine.length > 1 && (
        <div className="field">
          <label htmlFor="b-list">Birthday list</label>
          <select id="b-list" value={active.id} onChange={(e) => setPicked(e.target.value)}>
            {mine.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
                {l.canEdit ? '' : ' (look only)'}
              </option>
            ))}
          </select>
        </div>
      )}
      <fieldset className="bare-fieldset" disabled={!active.canEdit}>
        <BirthdaysTab key={active.id} listKey={key} listName={active.name} birthdays={items} />
      </fieldset>
      {!active.canEdit && (
        <p className="hint">
          {active.ownerName
            ? `${active.ownerName} shared this list with you to look at.`
            : 'This list is look only.'}
        </p>
      )}
    </>
  );
}

function BirthdaysTab({
  listKey,
  listName,
  birthdays,
}: {
  listKey: string;
  listName: string;
  birthdays: Birthday[];
}) {
  const [name, setName] = useState('');
  const [day, setDay] = useState(1);
  const [month, setMonth] = useState(1);
  const [year, setYear] = useState('');
  const [error, setError] = useState('');
  const [pickFor, setPickFor] = useState<string>();
  const [confirm, setConfirm] = useState<string>();

  const edit = (fn: (items: Birthday[]) => Birthday[]) =>
    docs.edit(listKey, (cur) => ({
      ...((cur as { items?: Birthday[] } | null) ?? {}),
      items: fn(((cur as { items?: Birthday[] } | null)?.items ?? []).slice()),
    }));
  const update = (bid: string, patch: Partial<Birthday>) =>
    edit((items) => items.map((b) => (b.id === bid ? { ...b, ...patch } : b)));

  const validDay = day >= 1 && day <= daysInMonth(2024, month); // 29 February counts
  async function add() {
    setError('');
    try {
      const bid = await ids.next('birthday');
      const y = year.trim() === '' ? undefined : Number(year);
      const b: Birthday = { id: bid, name: name.trim(), month, day, ...(y ? { year: y } : {}) };
      edit((items) => [...items, b]);
      setName('');
      setYear('');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const sorted = [...birthdays].sort((a, b) => a.month - b.month || a.day - b.day);
  return (
    <>
      <h2>{listName}</h2>
      <p>
        A birthday shows on its day every year, with the age if you give the year. Every diary that
        shows this list gets the same birthdays.
      </p>
      <form
        className="birthday-add"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <div className="field">
          <label htmlFor="b-name">Name</label>
          <input
            id="b-name"
            type="text"
            className="needs-edit"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="b-day">Day</label>
          <input
            id="b-day"
            type="number"
            min={1}
            max={31}
            className="needs-edit"
            value={day}
            onChange={(e) => setDay(Number(e.target.value))}
            onFocus={(e) => e.target.select()}
          />
        </div>
        <div className="field">
          <label htmlFor="b-month">Month</label>
          <select
            id="b-month"
            className="needs-edit"
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
          >
            {MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="b-year">Year born (optional)</label>
          <input
            id="b-year"
            type="number"
            min={1850}
            max={2100}
            className="needs-edit"
            value={year}
            onChange={(e) => setYear(e.target.value)}
          />
        </div>
        <button
          type="submit"
          className="btn btn--primary needs-edit"
          disabled={!name.trim() || !validDay}
        >
          Add birthday
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!validDay && (
        <p className="error">
          {MONTHS[month - 1]} doesn’t have a day {day}.
        </p>
      )}

      {sorted.length === 0 && <p>No birthdays yet.</p>}
      <ul className="item-list">
        {sorted.map((b) => (
          <li key={b.id} className="item-card">
            <div className="item-card__row">
              <div className="field">
                <label htmlFor={`bn-${b.id}`}>Name</label>
                <input
                  id={`bn-${b.id}`}
                  type="text"
                  className="needs-edit"
                  value={b.name}
                  onChange={(e) => {
                    const v = e.target.value;
                    update(b.id, { name: v });
                  }}
                />
              </div>
              <div className="field">
                <label htmlFor={`bd-${b.id}`}>Day</label>
                <DraftNumber
                  id={`bd-${b.id}`}
                  className="needs-edit"
                  min={1}
                  max={31}
                  value={b.day}
                  valid={(n) => n >= 1 && n <= daysInMonth(2024, b.month)}
                  onCommit={(n) => n !== undefined && update(b.id, { day: n })}
                />
              </div>
              <div className="field">
                <label htmlFor={`bm-${b.id}`}>Month</label>
                <select
                  id={`bm-${b.id}`}
                  className="needs-edit"
                  value={b.month}
                  onChange={(e) => {
                    const m = Number(e.target.value);
                    update(b.id, { month: m, day: Math.min(b.day, daysInMonth(2024, m)) });
                  }}
                >
                  {MONTHS.map((m, i) => (
                    <option key={m} value={i + 1}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor={`by-${b.id}`}>Year born</label>
                <DraftNumber
                  id={`by-${b.id}`}
                  className="needs-edit"
                  optional
                  value={b.year}
                  valid={(n) => n >= 1850 && n <= 2100}
                  onCommit={(n) => update(b.id, { year: n })}
                />
              </div>
            </div>
            <DayPhotos
              label={b.name || 'this person'}
              max={1}
              allowWhole={false}
              photos={b.photo ? [{ id: b.id, ...b.photo } as Sticker] : []}
              onAdd={() => {
                setPickFor(b.id);
                panels.open(LIBRARY_SHEET);
              }}
              onChange={(next) => {
                const p = next[0];
                update(b.id, {
                  photo: p
                    ? {
                        imageId: p.imageId,
                        shape: p.shape === 'square' ? 'square' : 'round',
                        focus: p.focus ?? { x: 50, y: 50 },
                      }
                    : undefined,
                });
              }}
            />
            {confirm === b.id ? (
              <div className="row">
                <button
                  type="button"
                  className="btn btn--danger needs-edit"
                  onClick={() => {
                    edit((items) => items.filter((x) => x.id !== b.id));
                    setConfirm(undefined);
                  }}
                >
                  Yes, remove {b.name || 'this birthday'}
                </button>
                <button type="button" className="btn" onClick={() => setConfirm(undefined)}>
                  Keep
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn--quiet needs-edit"
                onClick={() => setConfirm(b.id)}
              >
                Remove {b.name || 'this birthday'}
              </button>
            )}
          </li>
        ))}
      </ul>
      <Library
        pickFor={birthdays.find((b) => b.id === pickFor)?.name || 'this birthday'}
        onPick={(p: LibraryPhoto) => {
          if (pickFor) update(pickFor, { photo: newBirthdayPhoto(p.id) });
          panels.close(LIBRARY_SHEET);
        }}
      />
    </>
  );
}

// ------------------------------------------------------------------ events

function EventsTab({ id, events, year }: { id: string; events: DiaryEvent[]; year: number }) {
  const key = `diary:${id}:events`;
  const [date, setDate] = useState(`${year}-01-01`);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<string>();
  const edit = (fn: (items: DiaryEvent[]) => DiaryEvent[]) =>
    docs.edit(key, (cur) => ({
      ...((cur as { items?: DiaryEvent[] } | null) ?? {}),
      items: fn(((cur as { items?: DiaryEvent[] } | null)?.items ?? []).slice()),
    }));
  const update = (eid: string, patch: Partial<DiaryEvent>) =>
    edit((items) => items.map((e) => (e.id === eid ? { ...e, ...patch } : e)));

  async function add() {
    setError('');
    try {
      const eid = await ids.next('event');
      const ev: DiaryEvent = { id: eid, date, text: text.trim() };
      edit((items) => [...items, ev]);
      setText('');
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const sorted = [...events].sort((a, b) => a.date.localeCompare(b.date));
  return (
    <>
      <h2>Events</h2>
      <p>
        One-off things in this diary: a school fair, a holiday, an appointment. They show on that
        day in the planner.
      </p>
      <form
        className="birthday-add"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <div className="field">
          <label htmlFor="e-date">Date</label>
          <input
            id="e-date"
            type="date"
            className="needs-edit"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        <div className="field" style={{ gridColumn: 'span 2' }}>
          <label htmlFor="e-text">What’s on</label>
          <input
            id="e-text"
            type="text"
            className="needs-edit"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <button
          type="submit"
          className="btn btn--primary needs-edit"
          disabled={!text.trim() || !date}
        >
          Add event
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {sorted.length === 0 && <p>No events yet.</p>}
      <ul className="item-list">
        {sorted.map((e) => (
          <li key={e.id} className="item-card">
            <div className="item-card__row">
              <div className="field">
                <label htmlFor={`ed-${e.id}`}>Date</label>
                <input
                  id={`ed-${e.id}`}
                  type="date"
                  className="needs-edit"
                  value={e.date}
                  onChange={(ev) => {
                    const v = ev.target.value;
                    if (v) update(e.id, { date: v });
                  }}
                />
              </div>
              <div className="field" style={{ gridColumn: 'span 2' }}>
                <label htmlFor={`et-${e.id}`}>What’s on</label>
                <input
                  id={`et-${e.id}`}
                  type="text"
                  className="needs-edit"
                  value={e.text}
                  onChange={(ev) => {
                    const v = ev.target.value;
                    update(e.id, { text: v });
                  }}
                />
              </div>
            </div>
            {confirm === e.id ? (
              <div className="row">
                <button
                  type="button"
                  className="btn btn--danger needs-edit"
                  onClick={() => {
                    edit((items) => items.filter((x) => x.id !== e.id));
                    setConfirm(undefined);
                  }}
                >
                  Yes, remove it
                </button>
                <button type="button" className="btn" onClick={() => setConfirm(undefined)}>
                  Keep
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn--quiet needs-edit"
                onClick={() => setConfirm(e.id)}
              >
                Remove “{e.text || 'this event'}”
              </button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

// ------------------------------------------------------------------ holidays

function HolidaysTab({
  id,
  title,
  settings,
  years,
}: {
  id: string;
  title: string;
  settings: DiarySettings;
  years: number[];
}) {
  const set = (patch: Partial<DiarySettings>) =>
    docs.edit(`diary:${id}:settings`, (cur) => ({
      ...((cur as DiarySettings | null) ?? defaultSettings(title)),
      ...patch,
    }));
  const hidden = new Set(settings.hiddenHolidays);
  const toggle = (date: string, show: boolean) =>
    set({
      hiddenHolidays: show
        ? settings.hiddenHolidays.filter((d) => d !== date)
        : [...settings.hiddenHolidays, date],
    });
  const check = (label: string, value: boolean, onChange: (v: boolean) => void, hint?: string) => (
    <label className="check-row">
      <input
        type="checkbox"
        className="needs-edit"
        checked={value}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        {label}
        {hint && <span className="hint">{hint}</span>}
      </span>
    </label>
  );
  return (
    <>
      <h2>Holidays and extras</h2>
      {check('Show public holidays', settings.showPublicHolidays, (v) =>
        set({ showPublicHolidays: v }),
      )}
      {check(
        'Show daylight saving changes',
        settings.showDst,
        (v) => set({ showDst: v }),
        'The weekends clocks go forward and back.',
      )}
      {check('Tint school holidays', settings.showSchoolHolidayTint, (v) =>
        set({ showSchoolHolidayTint: v }),
      )}
      {check('Show photos on birthdays', settings.showBirthdayPhotos, (v) =>
        set({ showBirthdayPhotos: v }),
      )}
      {settings.showPublicHolidays &&
        years.map((y) => {
          const data = actYear(y);
          return (
            <section key={y} style={{ marginTop: '1rem' }}>
              <h3>Public holidays in {y}</h3>
              {!data ? (
                <p>No holiday data for {y}.</p>
              ) : (
                <>
                  <p className="hint">
                    From the ACT Government, checked on {niceDate(data.checkedOn)}. Untick one to
                    leave it off the pages.
                  </p>
                  <ul className="holiday-list">
                    {data.publicHolidays.map((h) => (
                      <li key={h.date}>
                        {check(
                          `${h.name} (${h.date.slice(8)}/${h.date.slice(5, 7)})`,
                          !hidden.has(h.date),
                          (v) => toggle(h.date, v),
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          );
        })}
    </>
  );
}

// ------------------------------------------------------------------ the dates file

interface Plan {
  applied: boolean;
  errors: string[];
  add: { birthdays: { name: string }[]; events: { text: string }[] };
  skipped: { birthdays: unknown[]; events: unknown[] };
  set: Record<string, unknown>;
  keptOwn: string[];
}

function FilesTab({ id }: { id: string }) {
  const [file, setFile] = useState<File>();
  const [plan, setPlan] = useState<Plan>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(f: File, apply: boolean): Promise<Plan | undefined> {
    const form = new FormData();
    form.append('file', f, f.name);
    const res = await api(`/api/diaries/${id}/dates/import${apply ? '?apply=1' : ''}`, {
      method: 'POST',
      body: form,
    });
    const body = (await res.json().catch(() => ({}))) as Plan & { error?: string };
    if (!res.ok && !body.errors) throw new Error(body.error ?? 'The file couldn’t be read.');
    if (!res.ok) {
      setPlan({ ...body, applied: false });
      setError(body.error ?? '');
      return undefined;
    }
    return body;
  }

  async function preview(f: File) {
    setFile(f);
    setPlan(undefined);
    setMessage('');
    setError('');
    setBusy(true);
    try {
      setPlan(await send(f, false));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      await docs.flush();
      const done = await send(file, true);
      if (done) {
        await docs.loadDiary(id);
        setMessage(
          `Added ${done.add.birthdays.length} birthday${done.add.birthdays.length === 1 ? '' : 's'} and ${done.add.events.length} event${done.add.events.length === 1 ? '' : 's'}.`,
        );
        setPlan(undefined);
        setFile(undefined);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h2>Dates file</h2>
      <p>
        A plain file (it opens in Excel or Notepad) with birthdays, events and the details for the
        first page. You can download this diary’s dates, or add dates from a file. Adding never
        removes or replaces what’s already here.
      </p>
      <p>
        <a className="btn" href={`/api/diaries/${id}/dates.csv`} download>
          Download this diary’s dates
        </a>
      </p>
      <div className="field">
        <label htmlFor="dates-file">Add dates from a file</label>
        <input
          id="dates-file"
          type="file"
          accept=".csv,text/csv,text/plain"
          className="needs-edit"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void preview(f);
          }}
        />
      </div>
      {busy && <p>Reading the file…</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="notice notice--info" role="status">
          {message}
        </p>
      )}
      {plan && (
        <div className="stack" aria-live="polite">
          {plan.errors.length > 0 ? (
            <div className="notice" role="alert">
              <div>
                <p>
                  <strong>The file has problems, so nothing will be added.</strong>
                </p>
                <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                  {plan.errors.map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
              </div>
            </div>
          ) : (
            <>
              <p>
                This will add {plan.add.birthdays.length} birthday
                {plan.add.birthdays.length === 1 ? '' : 's'} and {plan.add.events.length} event
                {plan.add.events.length === 1 ? '' : 's'}.
                {plan.skipped.birthdays.length + plan.skipped.events.length > 0 &&
                  ` ${plan.skipped.birthdays.length + plan.skipped.events.length} already here will be left as they are.`}
              </p>
              {Object.keys(plan.set).length > 0 && (
                <p>It will also fill in blank details: {Object.keys(plan.set).join(', ')}.</p>
              )}
              {plan.keptOwn.length > 0 && (
                <p className="hint">
                  Details you’ve already typed are kept: {plan.keptOwn.join(', ')}.
                </p>
              )}
              <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                {plan.add.birthdays.map((b, i) => (
                  <li key={`b${i}`}>Birthday: {b.name}</li>
                ))}
                {plan.add.events.map((e, i) => (
                  <li key={`e${i}`}>Event: {e.text}</li>
                ))}
              </ul>
              <button
                type="button"
                className="btn btn--primary needs-edit"
                disabled={busy}
                onClick={() => void apply()}
              >
                Add these dates
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}
