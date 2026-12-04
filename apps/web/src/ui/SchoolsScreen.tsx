import { useState } from 'react';
import {
  actYear,
  blankCalendar,
  defaultSettings,
  differencesFromAct,
  importActCalendar,
  MAX_SCHOOL_CALENDARS,
  resetToAct,
  validateCalendar,
  type DiarySettings,
  type SchoolCalendar,
  type SchoolDay,
  type Term,
} from '@photo-diary/renderer';
import { docs } from '../api/docs.js';
import { makeList } from '../api/listsApi.js';
import { ids } from '../api/ids.js';
import { useDiary } from './useDiary.js';
import { hrefOf } from './useRoute.js';
import { useVanilla } from './useStore.js';

/** Marker colours that stay readable on the page. */
const COLOURS = [
  { value: '#2a5c4f', name: 'Green' },
  { value: '#1b4db3', name: 'Blue' },
  { value: '#8c2f1b', name: 'Red' },
  { value: '#7a4a9c', name: 'Purple' },
  { value: '#b86e00', name: 'Orange' },
  { value: '#00707a', name: 'Teal' },
];

/**
 * School calendars: one or more for each year (for example "Anna's school"), each starting from the ACT public
 * school terms or blank and then editable; and the choice of up to three to show on this diary.
 */
export function SchoolsScreen({ id }: { id: string }) {
  const { diary, doc, status } = useDiary(id);
  const [error, setError] = useState('');
  const settingsKey = `diary:${id}:settings`;
  const allDocs = useVanilla(docs.store, (s) => s.docs);
  const lists = useVanilla(docs.store, (s) => s.diaryLists[id]);
  if (status === 'missing')
    return (
      <p className="error">
        That diary isn’t there. <a href={hrefOf({ name: 'diaries' })}>Back to My diaries</a>
      </p>
    );
  if (!diary || !doc) return <p>Loading the diary…</p>;

  const years = [doc.year, ...(doc.startMonth === 1 ? [] : [doc.year + 1])];
  // The school-calendar lists this diary shows. Each holds calendars for any year; a calendar belongs to its list.
  const schoolLists = (lists?.info ?? []).filter((l) => l.kind === 'schools');
  const listCalendars = (listId: string) =>
    (allDocs[`list:${listId}`]?.data as { calendars?: SchoolCalendar[] } | null)?.calendars ?? [];
  const calendars = (y: number) =>
    schoolLists.flatMap((l) =>
      listCalendars(l.id)
        .filter((c) => c.year === y)
        .map((c) => ({ cal: c, listId: l.id, canEdit: l.canEdit, listName: l.name })),
    );
  const everyCalendar = years.flatMap((y) => calendars(y).map((e) => e.cal));
  const target = schoolLists.find((l) => l.canEdit);
  // `undefined` means "the first three", which is what is drawn until she chooses.
  // Only calendars that still exist count: one can be deleted, or belong to another year.
  const known = new Set(everyCalendar.map((c) => c.id));
  const chosen = (
    doc.settings.schoolCalendarIds ?? everyCalendar.slice(0, MAX_SCHOOL_CALENDARS).map((c) => c.id)
  ).filter((c) => known.has(c));

  const setChosen = (next: string[]) =>
    docs.edit(settingsKey, (cur) => ({
      ...((cur as DiarySettings | null) ?? defaultSettings(diary.title)),
      schoolCalendarIds: next,
    }));

  const editIn = (listId: string, fn: (cals: SchoolCalendar[]) => SchoolCalendar[]) =>
    docs.edit(`list:${listId}`, (cur) => ({
      ...((cur as { calendars?: SchoolCalendar[] } | null) ?? {}),
      calendars: fn(((cur as { calendars?: SchoolCalendar[] } | null)?.calendars ?? []).slice()),
    }));

  async function add(y: number, from: 'act' | 'blank', name: string, colour: string) {
    setError('');
    try {
      const calId = await ids.next('calendar');
      const meta = { id: calId, name, colour };
      const cal = from === 'act' ? importActCalendar(y, meta) : blankCalendar(y, meta);
      if (!cal)
        throw new Error(`No holiday data for ${y}, so there are no ACT dates to start from.`);
      if (!target) throw new Error('There is no school calendar list you can add to.');
      editIn(target.id, (cals) => [...cals, cal]);
      if (chosen.length < MAX_SCHOOL_CALENDARS) setChosen([...chosen, calId]);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>School terms</h1>
        <a className="btn" href={hrefOf({ name: 'diary', id })}>
          All weeks
        </a>
      </div>
      <p style={{ marginTop: '0.75rem' }}>
        Add a calendar for each school, then choose up to {MAX_SCHOOL_CALENDARS} to show in this
        diary. Term starts, term ends and student-free days appear on the planner, and school
        holidays are lightly tinted.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!target && (
        <section className="panel">
          <h2>School calendar list</h2>
          <p>
            {schoolLists.length
              ? 'The school calendar lists this diary shows are look only.'
              : 'This diary doesn’t show a school calendar list yet.'}
          </p>
          {diary.role === 'owner' && (
            <button
              type="button"
              className="btn btn--primary needs-edit"
              onClick={async () => {
                const r = await makeList('schools', 'School calendars');
                if (!r.ok) return setError(r.message);
                await docs.loadDiary(id);
              }}
            >
              Make a school calendar list
            </button>
          )}
        </section>
      )}
      {years.map((y) => (
        <section key={y} className="panel">
          <h2>{y}</h2>
          {calendars(y).length === 0 && <p>No school calendars for {y} yet.</p>}
          <ul className="item-list">
            {calendars(y).map(({ cal: c, listId, canEdit, listName }) => (
              <CalendarCard
                key={c.id}
                cal={c}
                listName={schoolLists.length > 1 ? listName : undefined}
                readOnly={!canEdit}
                shown={chosen.includes(c.id)}
                canShow={chosen.length < MAX_SCHOOL_CALENDARS}
                onShow={(on) =>
                  setChosen(on ? [...chosen, c.id] : chosen.filter((x) => x !== c.id))
                }
                onChange={(next) =>
                  editIn(listId, (cals) => cals.map((x) => (x.id === c.id ? next : x)))
                }
                onDelete={() => {
                  editIn(listId, (cals) => cals.filter((x) => x.id !== c.id));
                  setChosen(chosen.filter((x) => x !== c.id));
                }}
              />
            ))}
          </ul>
          {target && (
            <AddCalendar year={y} onAdd={(from, name, colour) => void add(y, from, name, colour)} />
          )}
        </section>
      ))}
    </>
  );
}

function AddCalendar({
  year,
  onAdd,
}: {
  year: number;
  onAdd: (from: 'act' | 'blank', name: string, colour: string) => void;
}) {
  const [name, setName] = useState('');
  const [colour, setColour] = useState(COLOURS[1]!.value);
  const hasAct = !!actYear(year);
  return (
    <details style={{ marginTop: '1rem' }}>
      <summary className="btn" style={{ display: 'inline-flex' }}>
        Add a school calendar
      </summary>
      <div className="stack" style={{ marginTop: '0.75rem' }}>
        <div className="field">
          <label htmlFor={`sc-name-${year}`}>School’s name</label>
          <input
            id={`sc-name-${year}`}
            type="text"
            className="needs-edit"
            value={name}
            placeholder="For example: Anna’s school"
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <Swatches value={colour} onChange={setColour} name={`sc-colour-${year}`} />
        <div className="row">
          <button
            type="button"
            className="btn btn--primary needs-edit"
            disabled={!name.trim() || !hasAct}
            onClick={() => {
              onAdd('act', name.trim(), colour);
              setName('');
            }}
          >
            Start from the ACT public school dates
          </button>
          <button
            type="button"
            className="btn needs-edit"
            disabled={!name.trim()}
            onClick={() => {
              onAdd('blank', name.trim(), colour);
              setName('');
            }}
          >
            Start blank
          </button>
        </div>
        {!hasAct && (
          <p className="hint">
            No holiday data for {year}, so there are no ACT dates to start from.
          </p>
        )}
      </div>
    </details>
  );
}

function Swatches({
  value,
  onChange,
  name,
}: {
  value: string;
  onChange: (v: string) => void;
  name: string;
}) {
  return (
    <fieldset className="field" style={{ border: 0, padding: 0 }}>
      <legend>Marker colour</legend>
      <div className="choice">
        {COLOURS.map((c) => (
          <label key={c.value}>
            <input
              type="radio"
              name={name}
              checked={value === c.value}
              onChange={() => onChange(c.value)}
            />
            <span className="swatch" style={{ background: c.value }} aria-hidden="true" />
            {c.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function CalendarCard({
  cal,
  shown,
  canShow,
  onShow,
  onChange,
  onDelete,
  listName,
  readOnly,
}: {
  cal: SchoolCalendar;
  /** The list it is in, shown when the diary shows more than one list. */
  listName?: string;
  /** In a list shared to look at only: it can be shown, but not changed. */
  readOnly?: boolean;
  shown: boolean;
  canShow: boolean;
  onShow: (on: boolean) => void;
  onChange: (next: SchoolCalendar) => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<'reset' | 'delete'>();
  const issues = validateCalendar(cal);
  const errors = issues.filter((i) => i.level === 'error');
  const warnings = issues.filter((i) => i.level === 'warning');
  const differs = cal.importedFromAct ? differencesFromAct(cal) : [];
  const setTerm = (n: number, patch: Partial<Term>) =>
    onChange({ ...cal, terms: cal.terms.map((t) => (t.term === n ? { ...t, ...patch } : t)) });
  const setDay = (i: number, patch: Partial<SchoolDay>) =>
    onChange({
      ...cal,
      schoolDays: cal.schoolDays.map((d, k) => (k === i ? { ...d, ...patch } : d)),
    });
  const nextTerm = Math.max(0, ...cal.terms.map((t) => t.term)) + 1;

  return (
    <li className="item-card">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <label className="check-row" style={{ flex: 1 }}>
          <input
            type="checkbox"
            className="needs-edit"
            checked={shown}
            disabled={!shown && !canShow}
            onChange={(e) => onShow(e.target.checked)}
          />
          <span>
            <strong>
              <span className="swatch" style={{ background: cal.colour }} aria-hidden="true" />{' '}
              {cal.name}
            </strong>
            {listName && <span className="hint">In {listName}</span>}
            <span className="hint">
              {shown
                ? 'Shown in this diary'
                : canShow
                  ? 'Not shown in this diary'
                  : 'Three are already shown'}
            </span>
          </span>
        </label>
        {readOnly ? (
          <span className="hint">Can look</span>
        ) : (
          <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Close' : 'Edit dates'}
          </button>
        )}
      </div>
      {errors.length > 0 && (
        <div className="notice" role="alert">
          <div>
            <p>
              <strong>These need fixing before the changes can be saved:</strong>
            </p>
            <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
              {errors.map((e, i) => (
                <li key={i}>{e.message}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {open && (
        <div className="stack" style={{ marginTop: '0.75rem' }}>
          <div className="field">
            <label htmlFor={`cn-${cal.id}`}>Name</label>
            <input
              id={`cn-${cal.id}`}
              type="text"
              className="needs-edit"
              value={cal.name}
              onChange={(e) => {
                const name = e.target.value;
                onChange({ ...cal, name });
              }}
            />
          </div>
          <Swatches
            value={cal.colour}
            onChange={(colour) => onChange({ ...cal, colour })}
            name={`cc-${cal.id}`}
          />

          <h3>Terms</h3>
          {cal.terms.length === 0 && <p>No terms yet.</p>}
          {cal.terms.map((t) => (
            <div key={t.term} className="item-card__row term-row">
              <strong style={{ alignSelf: 'center' }}>Term {t.term}</strong>
              <div className="field">
                <label htmlFor={`ts-${cal.id}-${t.term}`}>Starts</label>
                <input
                  id={`ts-${cal.id}-${t.term}`}
                  type="date"
                  className="needs-edit"
                  value={t.start}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v) setTerm(t.term, { start: v });
                  }}
                />
              </div>
              <div className="field">
                <label htmlFor={`te-${cal.id}-${t.term}`}>Ends</label>
                <input
                  id={`te-${cal.id}-${t.term}`}
                  type="date"
                  className="needs-edit"
                  value={t.end}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v) setTerm(t.term, { end: v });
                  }}
                />
              </div>
              <button
                type="button"
                className="btn btn--quiet needs-edit"
                aria-label={`Remove term ${t.term}`}
                onClick={() =>
                  onChange({ ...cal, terms: cal.terms.filter((x) => x.term !== t.term) })
                }
              >
                Remove
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn needs-edit"
            onClick={() =>
              onChange({
                ...cal,
                terms: [
                  ...cal.terms,
                  { term: nextTerm, start: `${cal.year}-01-01`, end: `${cal.year}-01-02` },
                ],
              })
            }
          >
            Add term {nextTerm}
          </button>

          <h3>Student-free and other school days</h3>
          {cal.schoolDays.length === 0 && <p>None.</p>}
          {cal.schoolDays.map((d, i) => (
            <div key={i} className="item-card__row term-row">
              <div className="field">
                <label htmlFor={`dd-${cal.id}-${i}`}>Date</label>
                <input
                  id={`dd-${cal.id}-${i}`}
                  type="date"
                  className="needs-edit"
                  value={d.date}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v) setDay(i, { date: v });
                  }}
                />
              </div>
              <div className="field" style={{ gridColumn: 'span 2' }}>
                <label htmlFor={`dn-${cal.id}-${i}`}>What it is</label>
                <input
                  id={`dn-${cal.id}-${i}`}
                  type="text"
                  className="needs-edit"
                  value={d.name}
                  onChange={(e) => {
                    const v = e.target.value;
                    setDay(i, { name: v });
                  }}
                />
              </div>
              <button
                type="button"
                className="btn btn--quiet needs-edit"
                aria-label={`Remove ${d.name || 'this day'}`}
                onClick={() =>
                  onChange({ ...cal, schoolDays: cal.schoolDays.filter((_, k) => k !== i) })
                }
              >
                Remove
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn needs-edit"
            onClick={() =>
              onChange({
                ...cal,
                schoolDays: [
                  ...cal.schoolDays,
                  { date: `${cal.year}-01-01`, name: 'Student-free day' },
                ],
              })
            }
          >
            Add a school day
          </button>

          {warnings.length > 0 && (
            <div className="notice" role="status">
              <div>
                <p>
                  <strong>Worth a look:</strong>
                </p>
                <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                  {warnings.map((w, i) => (
                    <li key={i}>{w.message}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
          {cal.importedFromAct && (
            <div>
              <h3>Compared with the ACT public school dates</h3>
              {differs.length === 0 ? (
                <p>These are the same as the ACT public school dates.</p>
              ) : (
                <ul style={{ paddingLeft: '1.25rem' }}>
                  {differs.map((d, i) => (
                    <li key={i}>{d}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="row">
            {cal.importedFromAct && differs.length > 0 && confirm !== 'reset' && (
              <button type="button" className="btn needs-edit" onClick={() => setConfirm('reset')}>
                Reset to the ACT dates
              </button>
            )}
            {confirm === 'reset' && (
              <>
                <button
                  type="button"
                  className="btn btn--danger needs-edit"
                  onClick={() => {
                    const back = resetToAct(cal);
                    if (back) onChange(back);
                    setConfirm(undefined);
                  }}
                >
                  Yes, replace my changes with the ACT dates
                </button>
                <button type="button" className="btn" onClick={() => setConfirm(undefined)}>
                  Keep my dates
                </button>
              </>
            )}
            {confirm !== 'delete' && (
              <button
                type="button"
                className="btn btn--quiet needs-edit"
                onClick={() => setConfirm('delete')}
              >
                Delete this calendar
              </button>
            )}
            {confirm === 'delete' && (
              <>
                <button
                  type="button"
                  className="btn btn--danger needs-edit"
                  onClick={() => {
                    onDelete();
                    setConfirm(undefined);
                  }}
                >
                  Yes, delete {cal.name}
                </button>
                <button type="button" className="btn" onClick={() => setConfirm(undefined)}>
                  Keep it
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
