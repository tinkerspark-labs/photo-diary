import { useState } from 'react';
import {
  CALENDAR_NOTES_CHOICES,
  CLASSIC,
  OFFICEWORKS_BOUND,
  cropInfo,
  defaultSettings,
  getPreset,
  pageBoxes,
  printedShareOf,
  type DiarySettings,
  type Orientation,
} from '@photo-diary/renderer';
import { photoStore } from '../api/assets.js';
import { api } from '../api/client.js';
import { docs } from '../api/docs.js';
import { LookPicker, WeekendPicker } from './LookPicker.js';
import { ListTicks } from './ListTicks.js';
import { useDiary } from './useDiary.js';
import { useVanilla } from './useStore.js';
import { FontsPanel } from './FontsPanel.js';
import { HistoryButton, HistoryPanel } from './HistoryPanel.js';
import { hrefOf } from './useRoute.js';

/** A diary's own choices: its look, how the weekend is laid out, and how day names are written. */
export function SettingsScreen({ id }: { id: string }) {
  const { diary, doc, status } = useDiary(id);
  const photos = useVanilla(photoStore, (s) => s.photos);
  const [error, setError] = useState('');
  // Shows the new look straight away, while the change is on its way to the server.
  const [picked, setPicked] = useState<string>();
  // The same for the other choices: they show at once, and settle to what the server holds.
  const [pendingShape, setPendingShape] = useState<Orientation>();
  const [pendingCover, setPendingCover] = useState<'combined' | 'separate'>();
  const [notesDraft, setNotesDraft] = useState<string>();
  const [pendingPaper, setPendingPaper] = useState<'A5' | 'A4'>();
  const [pendingNotes, setPendingNotes] = useState<number>();
  // Saved when she finishes typing (leaves the box or presses Enter), so the number never jumps mid-typing.
  const commitNotes = () => {
    const text = notesDraft;
    if (text === undefined) return;
    const n = Math.round(Number(text));
    if (n >= 2 && n <= 8 && n !== diary?.notesPages)
      void patch({ notesPages: n }).finally(() => setNotesDraft(undefined));
    else setNotesDraft(undefined);
  };
  if (status === 'missing')
    return (
      <p className="error">
        That diary isn’t there. <a href={hrefOf({ name: 'diaries' })}>Back to My diaries</a>
      </p>
    );
  if (!diary || !doc) return <p>Loading the diary…</p>;

  const calendar = !!doc.calendar;
  const key = `diary:${id}:settings`;
  const set = (patch: Partial<DiarySettings>) =>
    docs.edit(key, (cur) => ({
      ...((cur as DiarySettings | null) ?? defaultSettings(diary.title)),
      ...patch,
    }));

  async function patch(body: Record<string, unknown>, after?: () => void): Promise<void> {
    setError('');
    try {
      const res = await api(`/api/diaries/${id}`, { method: 'PATCH', body });
      if (!res.ok) {
        const b = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(b.error ?? 'That couldn’t be changed. Try again.');
      }
      await docs.loadDiary(id);
      after?.();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function setLook(themeId: string) {
    setPicked(themeId);
    try {
      await patch({ themeId });
    } finally {
      setPicked(undefined);
    }
  }

  // Weeks whose photo is a different shape from the page (a wide photo on a tall page, or the other way round).
  const edge = pageBoxes(OFFICEWORKS_BOUND, diary.orientation, 'verso');
  const share = printedShareOf(edge.edge, edge.printable);
  const mismatched = Object.entries(doc.weeks)
    .map(([n, w]) => ({ n: Number(n), meta: w.photo ? photos[w.photo.imageId] : undefined }))
    .filter((x) => x.meta && cropInfo(x.meta, edge.edge, share).orientationMismatch)
    .map((x) => x.n)
    .sort((a, b) => a - b);

  const theme = getPreset(picked ?? diary.themeId) ?? CLASSIC;
  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>{calendar ? 'Calendar settings' : 'Diary settings'}</h1>
        <HistoryButton docKey={key} />
      </div>
      <HistoryPanel docKey={key} title="History of the diary’s settings" />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="settings-grid">
        <section className="panel">
          <h2>Look</h2>
          <p>
            Changes the colours, fonts and style of every page. Your photos and writing stay as they
            are.
          </p>
          <div className="needs-edit">
            <LookPicker
              value={picked ?? diary.themeId}
              onChange={(t) => void setLook(t)}
              orientation={diary.orientation}
              name="look"
            />
          </div>
        </section>

        <FontsPanel doc={doc} onChange={(fontOverrides) => set({ fontOverrides })} />

        {diary.orientation === 'portrait' && !calendar && (
          <section className="panel">
            <h2>Weekend</h2>
            <p>How Saturday and Sunday sit on each week’s planner page.</p>
            <div className="needs-edit">
              <WeekendPicker
                theme={theme}
                value={!!doc.settings.weekendTogether}
                onChange={(together) => set({ weekendTogether: together })}
              />
            </div>
          </section>
        )}

        {!calendar && (
          <section className="panel">
            <h2>Shape of the pages</h2>
            <div className="choice needs-edit" role="radiogroup" aria-label="Shape of the pages">
              {(['portrait', 'landscape'] as Orientation[]).map((o) => (
                <label key={o}>
                  <input
                    type="radio"
                    name="orientation"
                    checked={(pendingShape ?? diary.orientation) === o}
                    onChange={() => {
                      setPendingShape(o);
                      void patch({ orientation: o }).finally(() => setPendingShape(undefined));
                    }}
                  />
                  {o === 'portrait' ? 'Tall' : 'Wide'}
                </label>
              ))}
            </div>
            <p className="hint" style={{ marginTop: '0.5rem' }}>
              Your photos and writing stay. Each photo keeps the part you chose to show.
            </p>
            {mismatched.length > 0 && (
              <div className="notice" role="status">
                <div>
                  <p>
                    {mismatched.length === 1 ? 'This week has' : 'These weeks have'} a photo that is
                    a different shape from the page, so a lot of it is cut off. Open{' '}
                    {mismatched.length === 1 ? 'it' : 'each one'} to choose what shows, or fit the
                    whole photo.
                  </p>
                  <p className="row" style={{ margin: 0 }}>
                    {mismatched.map((n) => (
                      <a
                        key={n}
                        className="btn btn--small"
                        href={hrefOf({ name: 'week', id, week: n })}
                      >
                        Week {n}
                      </a>
                    ))}
                  </p>
                </div>
              </div>
            )}
          </section>
        )}

        {!calendar && (
          <section className="panel">
            <h2>Cover when printing</h2>
            <div className="choice needs-edit" role="radiogroup" aria-label="Cover when printing">
              {(
                [
                  ['combined', 'Cover inside the diary'],
                  ['separate', 'Cover printed on its own'],
                ] as const
              ).map(([value, text]) => (
                <label key={value}>
                  <input
                    type="radio"
                    name="cover-mode"
                    checked={(pendingCover ?? diary.coverMode) === value}
                    onChange={() => {
                      setPendingCover(value);
                      void patch({ coverMode: value }).finally(() => setPendingCover(undefined));
                    }}
                  />
                  {text}
                </label>
              ))}
            </div>
            <p className="hint" style={{ marginTop: '0.5rem' }}>
              {(pendingCover ?? diary.coverMode) === 'combined'
                ? 'One file with the cover as its first page and the back cover as its last.'
                : 'A two-page cover file to print on card, and a separate file for the inside pages.'}
            </p>
          </section>
        )}

        {calendar && (
          <>
            <section className="panel">
              <h2>Sheets</h2>
              <div className="choice needs-edit" role="radiogroup" aria-label="Sheets">
                {(['A5', 'A4'] as const).map((p) => (
                  <label key={p}>
                    <input
                      type="radio"
                      name="paper"
                      checked={(pendingPaper ?? diary.paper ?? 'A5') === p}
                      onChange={() => {
                        setPendingPaper(p);
                        void patch({ paper: p }).finally(() => setPendingPaper(undefined));
                      }}
                    />
                    {p === 'A5' ? 'A4 sheets' : 'A3 sheets'}
                  </label>
                ))}
              </div>
              <p className="hint" style={{ marginTop: '0.5rem' }}>
                The sheets are folded in half and stapled in the middle, so each month is two pages.
                A4 sheets give pages the size of A5; A3 sheets give pages the size of A4, with
                bigger boxes for each day. Your photos and writing stay.
              </p>
            </section>

            <section className="panel">
              <h2>First day of the week</h2>
              <div
                className="choice needs-edit"
                role="radiogroup"
                aria-label="First day of the week"
              >
                {(
                  [
                    [0, 'Sunday'],
                    [1, 'Monday'],
                  ] as const
                ).map(([value, text]) => (
                  <label key={value}>
                    <input
                      type="radio"
                      name="week-start"
                      checked={(doc.settings.calendarWeekStart ?? 0) === value}
                      onChange={() => set({ calendarWeekStart: value })}
                    />
                    {text}
                  </label>
                ))}
              </div>
            </section>
          </>
        )}

        {!calendar && (
          <section className="panel">
            <h2>Notes pages at the end</h2>
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="notes-pages">How many (2 to 8)</label>
              <input
                id="notes-pages"
                type="number"
                min={2}
                max={8}
                className="needs-edit"
                value={notesDraft ?? diary.notesPages}
                onChange={(e) => setNotesDraft(e.target.value)}
                onBlur={commitNotes}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitNotes();
                }}
              />
              <span className="hint">
                An extra blank page is added when the page count needs it to come out even.
              </span>
            </div>
          </section>
        )}

        {calendar && (
          <section className="panel">
            <h2>Notes pages at the end</h2>
            <div
              className="choice needs-edit"
              role="radiogroup"
              aria-label="Notes pages at the end"
            >
              {(
                [
                  [2, '2 notes pages (7 sheets in all)'],
                  [6, '6 notes pages (8 sheets in all)'],
                ] as const
              ).map(([n, text]) => (
                <label key={n}>
                  <input
                    type="radio"
                    name="notes-cal"
                    checked={
                      (pendingNotes ??
                        CALENDAR_NOTES_CHOICES.find((c) => c >= diary.notesPages) ??
                        2) === n
                    }
                    onChange={() => {
                      setPendingNotes(n);
                      void patch({ notesPages: n }).finally(() => setPendingNotes(undefined));
                    }}
                  />
                  {text}
                </label>
              ))}
            </div>
            <p className="hint" style={{ marginTop: '0.5rem' }}>
              A folded sheet holds four pages, so the notes come in steps of one whole sheet.
            </p>
          </section>
        )}

        <ListTicks diaryId={id} title={diary.title} />

        {!calendar && (
          <section className="panel">
            <h2>Day names</h2>
            <div className="choice needs-edit" role="radiogroup" aria-label="Day names">
              {(['short', 'full'] as const).map((d) => (
                <label key={d}>
                  <input
                    type="radio"
                    name="day-names"
                    checked={doc.settings.dayNames === d}
                    onChange={() => set({ dayNames: d })}
                  />
                  {d === 'short' ? 'Mon, Tue, Wed' : 'Monday, Tuesday, Wednesday'}
                </label>
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
