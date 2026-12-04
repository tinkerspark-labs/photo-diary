import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { PRESETS, contrast, getPreset } from '@photo-diary/renderer';
import { LookPicker } from './LookPicker.js';
import { api } from '../api/client.js';
import { panels } from '../api/panelsInstance.js';
import { hrefOf, navigate } from './useRoute.js';
import { Sheet } from './Sheet.js';
import { Tour, shouldShowTour } from './Tour.js';
import { binWording } from '../api/bin.js';
import { session } from '../api/sessionStore.js';
import { useVanilla } from './useStore.js';
import { SharePanel } from './SharePanel.js';
import { removeShare } from '../api/sharingApi.js';

interface DiaryCard {
  id: string;
  year: number;
  startMonth: number;
  orientation: 'portrait' | 'landscape';
  /** A wall calendar (DD-33) or a diary. Older answers have no kind: a diary. */
  kind?: 'diary' | 'calendar';
  /** A calendar's page size: A5 pages on A4 sheets, A4 pages on A3 sheets. */
  paper?: 'A5' | 'A4';
  title: string;
  themeId: string;
  status: 'active' | 'archived';
  weeks: number;
  pages: number;
  progress: number;
  deletedAt?: string | null;
  role?: 'owner' | 'edit' | 'view';
  ownerName?: string | null;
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
const NEW_SHEET = 'new-diary';
const manageSheet = (id: string) => `manage-${id}`;

export function MyDiaries() {
  const isAdmin = !!useVanilla(session, (s) => s.account?.isAdmin);
  const [diaries, setDiaries] = useState<DiaryCard[]>();
  const [error, setError] = useState('');
  const [archived, setArchived] = useState(false);
  const [bin, setBin] = useState<DiaryCard[]>([]);
  const [binOpen, setBinOpen] = useState(false);
  const [binError, setBinError] = useState('');
  const [tour, setTour] = useState(shouldShowTour);
  const [newKind, setNewKind] = useState<'diary' | 'calendar'>('diary');

  const load = useCallback(async () => {
    try {
      const res = await api('/api/diaries?bin=1');
      if (!res.ok) throw new Error("Your diaries couldn't be loaded.");
      const body = (await res.json()) as { diaries: DiaryCard[]; bin?: DiaryCard[] };
      setDiaries(body.diaries);
      setBin(body.bin ?? []);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const mine = (diaries ?? []).filter((d) => d.role !== 'view' && d.role !== 'edit');
  const sharedWithMe = (diaries ?? []).filter((d) => d.role === 'view' || d.role === 'edit');
  const active = mine.filter((d) => d.status === 'active');
  const shelved = mine.filter((d) => d.status === 'archived');

  return (
    <>
      <div className="row between page-head">
        <h1 className="display m-0">My diaries</h1>
        <NewMenu
          onChoose={(kind) => {
            setNewKind(kind);
            panels.open(NEW_SHEET);
          }}
        />
      </div>
      <Tour open={tour} onClose={() => setTour(false)} />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {diaries === undefined && !error && <p>Loading your diaries…</p>}
      {diaries && active.length === 0 && sharedWithMe.length === 0 && (
        <div className="panel">
          <h2>No diaries yet</h2>
          <p>
            Start with New. A weekly diary has a photo and a planner for each week. A wall calendar
            has a photo and a month on each page.
          </p>
        </div>
      )}
      <ul className="shelf reveal">
        {active.map((d, i) => (
          <DiaryCover key={d.id} d={d} index={i} />
        ))}
      </ul>
      {sharedWithMe.length > 0 && (
        <section className="mt-3" aria-labelledby="shared-h">
          <h2 id="shared-h">Shared with me</h2>
          <ul className="shelf">
            {sharedWithMe.map((d, i) => (
              <DiaryCover key={d.id} d={d} index={i} />
            ))}
          </ul>
        </section>
      )}
      {shelved.length > 0 && (
        <section className="mt-3">
          <button
            type="button"
            className="btn btn--quiet"
            aria-expanded={archived}
            onClick={() => setArchived(!archived)}
          >
            {archived ? 'Hide' : 'Show'} archived diaries ({shelved.length})
          </button>
          {archived && (
            <ul className="shelf mt-1">
              {shelved.map((d, i) => (
                <DiaryCover key={d.id} d={d} index={i} />
              ))}
            </ul>
          )}
        </section>
      )}
      {bin.length > 0 && (
        <section className="mt-3">
          <button
            type="button"
            className="btn btn--quiet"
            aria-expanded={binOpen}
            aria-controls="recently-deleted"
            onClick={() => setBinOpen(!binOpen)}
          >
            {binOpen ? 'Hide' : 'Show'} recently deleted diaries ({bin.length})
          </button>
          {binOpen && (
            <ul id="recently-deleted" className="stack plain-list mt-1">
              {bin.map((d) => (
                <li key={d.id} className="panel">
                  <h2 className="mt-0">{d.title || `${d.year} diary`}</h2>
                  <p>
                    {d.year} · {d.orientation === 'portrait' ? 'Tall' : 'Wide'}.{' '}
                    {binWording(d.deletedAt ?? null)}
                  </p>
                  <button
                    type="button"
                    className="btn needs-edit"
                    onClick={() =>
                      void (async () => {
                        setBinError('');
                        try {
                          const res = await api(`/api/diaries/${d.id}/restore`, { method: 'POST' });
                          if (!res.ok)
                            throw new Error("That diary couldn't be brought back. Try again.");
                          await load();
                        } catch (e) {
                          setBinError((e as Error).message);
                        }
                      })()
                    }
                  >
                    Bring back {d.title || `the ${d.year} diary`}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {binError && (
            <p className="error" role="alert">
              {binError}
            </p>
          )}
        </section>
      )}
      <nav className="footer-links" aria-label="Help and backup">
        <a className="btn btn--quiet" href={hrefOf({ name: 'help' })}>
          How to print at Officeworks
        </a>
        <button type="button" className="btn btn--quiet" onClick={() => setTour(true)}>
          Show me around
        </button>
        {isAdmin && (
          <a className="btn btn--quiet" href={hrefOf({ name: 'backup' })}>
            Backup and restore
          </a>
        )}
      </nav>
      <NewDiary kind={newKind} onCreated={load} />
      {(diaries ?? []).map((d) => (
        <Manage key={d.id} d={d} onChanged={load} />
      ))}
    </>
  );
}

/**
 * The New button: one button that opens a short list, "New weekly diary" or "New wall calendar". Closes on a choice, on
 * Escape (focus goes back to the button) and when something else is tapped.
 */
function NewMenu({ onChoose }: { onChoose: (kind: 'diary' | 'calendar') => void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('focusin', away);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('focusin', away);
    };
  }, [open]);
  const choose = (kind: 'diary' | 'calendar') => {
    setOpen(false);
    onChoose(kind);
  };
  return (
    <span
      ref={wrap}
      className="new-menu"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          setOpen(false);
          button.current?.focus();
        }
      }}
    >
      <button
        ref={button}
        type="button"
        className="btn btn--primary needs-edit"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls="new-menu-list"
        onClick={() => setOpen(!open)}
      >
        New <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div id="new-menu-list" className="new-menu__list">
          <button type="button" onClick={() => choose('diary')}>
            New weekly diary
          </button>
          <button type="button" onClick={() => choose('calendar')}>
            New wall calendar
          </button>
        </div>
      )}
    </span>
  );
}

/** The look's ink or white, whichever reads better on a cover colour. */
function readableOn(bg: string, ink: string): string {
  return contrast(ink, bg) >= contrast('#ffffff', bg) ? ink : '#ffffff';
}

/** One diary standing on the shelf: its own look's cover colour, a coil (or staples) down its spine, and how far along it is. */
function DiaryCover({ d, index }: { d: DiaryCard; index: number }) {
  const colours = getPreset(d.themeId)?.colours;
  const withPhoto = Math.round(d.progress * d.weeks);
  const hex = /^#[0-9a-f]{6}$/i;
  const bg = colours && hex.test(colours.coverBg) ? colours.coverBg : undefined;
  const vars = {
    '--i': index,
    ...(bg ? { '--cover-bg': bg, '--cover-ink': readableOn(bg, colours!.ink) } : {}),
    ...(colours ? { '--cover-spine': colours.accent } : {}),
  } as React.CSSProperties;
  const wall = d.kind === 'calendar';
  const wide = !wall && d.orientation === 'landscape';
  return (
    <li className="cover-slot" style={vars}>
      <a
        className={`cover${wall ? ' cover--wall' : ''}${wide ? ' cover--wide' : ''}`}
        href={hrefOf({ name: 'diary', id: d.id })}
      >
        <h2>{d.title || `${d.year} ${wall ? 'wall calendar' : 'diary'}`}</h2>
        <span className="cover__meta">
          {wall
            ? `${d.year} · Wall calendar · ${d.paper === 'A4' ? 'A3' : 'A4'} sheets`
            : `${d.year} · ${d.orientation === 'portrait' ? 'Tall' : 'Wide'}`}
          {!wall && d.startMonth !== 1 ? ` · starts ${MONTHS[d.startMonth - 1]}` : ''}
          {d.status === 'archived' ? ' · archived' : ''}
        </span>
        {d.role && d.role !== 'owner' && (
          <span className="cover__meta">
            {d.ownerName ? `${d.ownerName}’s diary` : 'Shared'} ·{' '}
            {d.role === 'view' ? 'Can look' : 'Can edit'}
          </span>
        )}
        <div className="meter" aria-hidden="true">
          <span style={{ width: `${Math.round(d.progress * 100)}%` }} />
        </div>
        <span className="cover__meta">
          {withPhoto} of {d.weeks} {wall ? 'months' : 'weeks'} have a photo
        </span>
      </a>
      <button
        type="button"
        className="btn btn--quiet cover-slot__more needs-edit"
        aria-label={`More for ${d.title || `${d.year} diary`}`}
        onClick={() => panels.open(manageSheet(d.id))}
      >
        More
      </button>
    </li>
  );
}

function NewDiary({ kind, onCreated }: { kind: 'diary' | 'calendar'; onCreated: () => void }) {
  const calendar = kind === 'calendar';
  const [sheet, setSheet] = useState<'A4' | 'A3'>('A4');
  const now = new Date();
  const [year, setYear] = useState(now.getMonth() >= 8 ? now.getFullYear() + 1 : now.getFullYear());
  const [startMonth, setStartMonth] = useState(1);
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait');
  const [title, setTitle] = useState('');
  const [themeId, setThemeId] = useState(PRESETS[0]!.id);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api('/api/diaries', {
        method: 'POST',
        body: calendar
          ? {
              kind: 'calendar',
              year,
              sheet,
              title: title.trim() || `${year} wall calendar`,
              themeId,
            }
          : { year, startMonth, orientation, title: title.trim() || `${year} diary`, themeId },
      });
      const body = (await res.json()) as { id?: string; error?: string };
      if (!res.ok || !body.id)
        throw new Error(
          body.error ??
            (calendar
              ? "The calendar couldn't be made. Try again."
              : "The diary couldn't be made. Try again."),
        );
      onCreated();
      // Going to the new screen closes the sheet by itself. Closing it first sent the browser back a step
      // after the new screen opened, which left her on My diaries.
      navigate({ name: 'diary', id: body.id });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet id={NEW_SHEET} title={calendar ? 'New wall calendar' : 'New weekly diary'}>
      <form onSubmit={create}>
        <div className="field">
          <label htmlFor="nd-title">Name</label>
          <input
            id="nd-title"
            type="text"
            value={title}
            placeholder={calendar ? `${year} wall calendar` : `${year} diary`}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="nd-year">Year</label>
          <input
            id="nd-year"
            type="number"
            min={2020}
            max={2100}
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
          />
        </div>
        {calendar ? (
          <fieldset className="field" style={{ border: 0, padding: 0 }}>
            <legend>Sheets</legend>
            <div className="choice">
              {(['A4', 'A3'] as const).map((o) => (
                <label key={o}>
                  <input
                    type="radio"
                    name="nd-sheet"
                    checked={sheet === o}
                    onChange={() => setSheet(o)}
                  />
                  {o}
                </label>
              ))}
            </div>
            <span className="hint">
              It is a small booklet: sheets folded in half and stapled in the middle. Each month is
              two pages, with the photo above the staples and the days below them.{' '}
              {sheet === 'A4'
                ? 'A4 sheets give pages the size of A5, which is the easiest to get printed.'
                : 'A3 sheets give pages the size of A4, with bigger boxes for each day.'}{' '}
              It runs from January to December.
            </span>
          </fieldset>
        ) : (
          <>
            <div className="field">
              <label htmlFor="nd-start">First month</label>
              <select
                id="nd-start"
                value={startMonth}
                onChange={(e) => setStartMonth(Number(e.target.value))}
              >
                {MONTHS.map((m, i) => (
                  <option key={m} value={i + 1}>
                    {m}
                  </option>
                ))}
              </select>
              <span className="hint">
                The year and first month can’t be changed once you start filling the diary in.
              </span>
            </div>
            <fieldset className="field" style={{ border: 0, padding: 0 }}>
              <legend>Shape</legend>
              <div className="choice">
                {(['portrait', 'landscape'] as const).map((o) => (
                  <label key={o}>
                    <input
                      type="radio"
                      name="nd-orientation"
                      checked={orientation === o}
                      onChange={() => setOrientation(o)}
                    />
                    {o === 'portrait' ? 'Tall' : 'Wide'}
                  </label>
                ))}
              </div>
            </fieldset>
          </>
        )}
        <fieldset className="field" style={{ border: 0, padding: 0 }}>
          <legend>Look</legend>
          <span className="hint">
            Each look is shown as its cover and a page from the diary. You can change it later.
          </span>
          <LookPicker
            value={themeId}
            onChange={setThemeId}
            orientation={orientation}
            name="nd-theme"
          />
        </fieldset>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn--primary btn--block" type="submit" disabled={busy}>
          {busy
            ? calendar
              ? 'Making your calendar…'
              : 'Making your diary…'
            : calendar
              ? 'Make the calendar'
              : 'Make the diary'}
        </button>
      </form>
    </Sheet>
  );
}

function Manage({ d, onChanged }: { d: DiaryCard; onChanged: () => void }) {
  const id = manageSheet(d.id);
  const [year, setYear] = useState(d.year + 1);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function act(
    path: string,
    init: { method: 'POST' | 'PATCH' | 'DELETE'; body?: unknown },
    done: () => void | Promise<void>,
  ) {
    setError('');
    try {
      const res = await api(path, init);
      if (!res.ok)
        throw new Error(
          ((await res.json().catch(() => ({}))) as { error?: string }).error ??
            'That didn’t work. Try again.',
        );
      await done();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const owner = d.role === undefined || d.role === 'owner';
  const myId = useVanilla(session, (s) => s.account?.id);
  return (
    <Sheet id={id} title={d.title || `${d.year} diary`}>
      <div className="stack">
        {owner && <SharePanel diaryId={d.id} />}
        {!owner && (
          <section>
            <h3>{d.ownerName ? `${d.ownerName} shared this with you` : 'Shared with you'}</h3>
            <p>
              {d.role === 'view'
                ? 'You can look at it and make a PDF, but not change it.'
                : 'You can change it and make a PDF.'}{' '}
              A copy you make below is yours alone.
            </p>
            <button
              type="button"
              className="btn"
              onClick={() =>
                void (async () => {
                  const r = myId ? await removeShare(d.id, myId) : undefined;
                  if (r?.ok) {
                    onChanged();
                    panels.close(id);
                  } else setError(r && !r.ok ? r.message : 'That didn’t work. Try again.');
                })()
              }
            >
              Stop seeing this diary
            </button>
          </section>
        )}
        <section>
          <h3>Make a copy for another year</h3>
          <p>
            Copies the settings, events and birthdays. The weeks start empty, so no photo is copied.
          </p>
          <div className="field">
            <label htmlFor={`dup-${d.id}`}>Year for the copy</label>
            <input
              id={`dup-${d.id}`}
              type="number"
              min={2020}
              max={2100}
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
            />
          </div>
          <button
            type="button"
            className="btn"
            onClick={() =>
              void (async () => {
                setError('');
                try {
                  const res = await api(`/api/diaries/${d.id}/duplicate`, {
                    method: 'POST',
                    body: { year },
                  });
                  const b = (await res.json()) as {
                    id?: string;
                    droppedEvents?: number;
                    error?: string;
                  };
                  if (!res.ok || !b.id) throw new Error(b.error ?? "The copy couldn't be made.");
                  setMessage(
                    b.droppedEvents
                      ? `Copied. ${b.droppedEvents} event${b.droppedEvents === 1 ? ' was' : 's were'} on 29 February, which ${year} doesn’t have, so ${b.droppedEvents === 1 ? 'it was' : 'they were'} left out.`
                      : `Your ${year} diary is ready.`,
                  );
                  onChanged();
                } catch (e) {
                  setError((e as Error).message);
                }
              })()
            }
          >
            Make the {year} diary
          </button>
          {message && (
            <p role="status" className="notice notice--info" style={{ marginTop: '0.75rem' }}>
              {message}
            </p>
          )}
        </section>
        {owner && (
          <>
            <section>
              <h3>{d.status === 'archived' ? 'Bring it back' : 'Put it away'}</h3>
              <p>An archived diary keeps everything and moves out of the way.</p>
              <button
                type="button"
                className="btn"
                onClick={() =>
                  void act(
                    `/api/diaries/${d.id}`,
                    {
                      method: 'PATCH',
                      body: { status: d.status === 'archived' ? 'active' : 'archived' },
                    },
                    () => {
                      onChanged();
                      panels.close(id);
                    },
                  )
                }
              >
                {d.status === 'archived' ? 'Unarchive' : 'Archive'}
              </button>
            </section>
            <section>
              <h3>Delete</h3>
              <p>
                A deleted diary stays in the bin for 30 days, so it can be brought back. Photos used
                by another diary are never deleted.
              </p>
              {!confirmDelete ? (
                <button
                  type="button"
                  className="btn btn--danger"
                  onClick={() => setConfirmDelete(true)}
                >
                  Delete this diary
                </button>
              ) : (
                <div className="row">
                  <button
                    type="button"
                    className="btn btn--danger"
                    onClick={() =>
                      void act(`/api/diaries/${d.id}`, { method: 'DELETE' }, () => {
                        setConfirmDelete(false);
                        onChanged();
                        panels.close(id);
                      })
                    }
                  >
                    Yes, delete it
                  </button>
                  <button type="button" className="btn" onClick={() => setConfirmDelete(false)}>
                    Keep it
                  </button>
                </div>
              )}
            </section>
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  );
}
