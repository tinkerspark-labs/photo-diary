import { useEffect, useMemo, useRef, useState } from 'react';
import {
  OFFICEWORKS_BOUND,
  buildWeeks,
  cropInfo,
  dayName,
  newPhotoPlacement,
  pageBoxes,
  printedShareOf,
  weekRangeLabel,
  newDayPhoto,
  type BuiltinSticker,
  type DayContent,
  type DayMark,
  type StickerTint,
  type DiaryDoc,
  type Sticker,
  type LayoutWarning,
  type WeekContent,
} from '@photo-diary/renderer';
import { photoStore, type LibraryPhoto } from '../api/assets.js';
import { docs } from '../api/docs.js';
import { panels } from '../api/panelsInstance.js';
import { weekSpread } from '../api/spreads.js';
import { DayPhotos } from './DayPhotos.js';
import { DayStickers } from './DayStickers.js';
import { STICKER_SHEET, StickerPicker } from './StickerPicker.js';
import { PhotoPanel } from './PhotoPanel.js';
import { ids } from '../api/ids.js';
import { GuidesToggle } from './GuidesToggle.js';
import { Library, LIBRARY_SHEET } from './Library.js';
import { listVersions, previousVersion } from '../api/history.js';
import { HistoryPanel } from './HistoryPanel.js';
import { EditorHead } from './EditorHead.js';
import { Sheet } from './Sheet.js';
import { SpreadPreview } from './SpreadPreview.js';
import { navigate, hrefOf } from './useRoute.js';
import { sameWarnings } from '../api/warnings.js';
import { useDiary } from './useDiary.js';
import { useWide } from './useWide.js';
import { useVanilla } from './useStore.js';

const DAY_SHEET = 'day-edit';
/** Set when "Next week" is tapped from the day box, so the box opens again on Monday of the new week. */
let reopenDay: number | undefined;

export function WeekEditor({ id, week }: { id: string; week: number }) {
  const { doc, status } = useDiary(id);
  if (status === 'missing')
    return (
      <p className="error">
        That diary isn’t there. <a href={hrefOf({ name: 'diaries' })}>Back to My diaries</a>
      </p>
    );
  if (status === 'failed')
    return (
      <p className="error" role="alert">
        The diary couldn’t be loaded. Check you’re on home Wi-Fi, then reload the page.
      </p>
    );
  if (!doc) return <p>Loading the diary…</p>;
  return <Editor id={id} week={week} doc={doc} />;
}

function Editor({ id, week, doc }: { id: string; week: number; doc: DiaryDoc }) {
  const weeks = useMemo(() => buildWeeks(doc.year, doc.startMonth), [doc.year, doc.startMonth]);
  const w = weeks[week - 1];
  const key = `diary:${id}:week:${week}`;
  // Built once per change, not once per render: a new page object every render would redraw the preview in a loop.
  const spread = useMemo(() => weekSpread(doc, week), [doc, week]);
  const content: WeekContent = doc.weeks[week] ?? {};
  const [day, setDay] = useState<number>();
  // What the photo library is choosing for: the week's big photo, or a small photo in one day.
  const [pickDay, setPickDay] = useState<number | null>(null);
  // The day the sticker picker is choosing for.
  const [stickerDay, setStickerDay] = useState<number | null>(null);
  const [idError, setIdError] = useState('');
  const [warnings, setWarnings] = useState<Record<'left' | 'right', LayoutWarning[]>>({
    left: [],
    right: [],
  });
  const photos = useVanilla(photoStore, (s) => s.photos);
  const opened = useVanilla(panels.store, (s) => s.open);
  const wide = useWide();
  const typing = opened.includes(DAY_SHEET) && !wide;
  const libraryOpen = opened.includes(LIBRARY_SHEET);
  // Once the library is closed it isn't choosing for any particular day any more.
  useEffect(() => {
    if (!libraryOpen) setPickDay(null);
  }, [libraryOpen]);

  // Undo goes back to the version before the newest one (a restore is itself a new version, DD-23, G-11).
  const rev = useVanilla(docs.store, (s) => s.docs[key]?.rev ?? 0);
  const [undoing, setUndoing] = useState(false);
  const [undoNote, setUndoNote] = useState('');
  const undo = async () => {
    setUndoing(true);
    setUndoNote('');
    try {
      await docs.save(key);
      const now = docs.store.getState().docs[key]?.rev ?? 0;
      const before = previousVersion(await listVersions(key), now);
      if (!before) return setUndoNote('There is nothing earlier to go back to.');
      const r = await docs.restore(key, before.rev);
      setUndoNote(r.ok ? 'Went back one step. Undo again to go forward.' : r.message);
    } catch (e) {
      setUndoNote((e as Error).message);
    } finally {
      setUndoing(false);
    }
  };

  const edit = (fn: (c: WeekContent) => WeekContent) =>
    docs.edit(key, (cur) => fn((cur as WeekContent | null) ?? {}));

  useEffect(() => {
    if (reopenDay !== undefined) {
      setDay(reopenDay);
      reopenDay = undefined;
      panels.open(DAY_SHEET);
    } else setDay(undefined);
  }, [week]);

  if (!w)
    return (
      <p>
        That diary doesn’t have a week {week}.{' '}
        <a href={hrefOf({ name: 'diary', id })}>See all weeks</a>
      </p>
    );
  const photo = content.photo;
  const meta = photo ? photos[photo.imageId] : undefined;
  const boxes = pageBoxes(OFFICEWORKS_BOUND, doc.orientation, 'verso');
  const info = meta
    ? cropInfo(
        { width: meta.width, height: meta.height },
        boxes.edge,
        printedShareOf(boxes.edge, boxes.printable),
      )
    : undefined;
  // The photo panel already explains a missing photo, a heavy crop and a wide-on-tall photo, with the buttons to fix them.
  const problems = [...warnings.left, ...warnings.right].filter(
    (x) => !['missing-photo', 'orientation-mismatch', 'photo-cropped'].includes(x.kind),
  );

  const editDay = (i: number, fn: (d: DayContent) => DayContent) =>
    edit((c) => ({
      ...c,
      days: { ...c.days, [i]: fn(c.days?.[i] ?? { text: '', stickers: [] }) },
    }));
  const setStickers = (i: number, stickers: Sticker[]) => editDay(i, (d) => ({ ...d, stickers }));
  const setMarks = (i: number, marks: DayMark[]) => editDay(i, (d) => ({ ...d, marks }));
  const addStickerForDay = (i: number) => {
    setStickerDay(i);
    panels.open(STICKER_SHEET);
  };
  // A built-in sticker is added to the day she opened the picker for; its id comes from the server (G-16).
  const chooseSticker = async (sticker: BuiltinSticker, tint: StickerTint) => {
    const target = stickerDay ?? day ?? 0;
    try {
      const id = await ids.next('sticker');
      setIdError('');
      editDay(target, (d) => ({
        ...d,
        marks: [...(d.marks ?? []), { id, sticker: sticker.id, tint }],
      }));
    } catch (e) {
      setIdError((e as Error).message);
    }
  };

  const pick = async (p: LibraryPhoto) => {
    if (pickDay === null) {
      edit((c) => ({ ...c, photo: newPhotoPlacement(p.id) }));
      panels.close(LIBRARY_SHEET);
      return;
    }
    const target = pickDay;
    try {
      // The id for a new small photo comes from the server (G-16).
      const id = await ids.next('sticker');
      setIdError('');
      editDay(target, (d) => ({ ...d, stickers: [...d.stickers, newDayPhoto(id, p.id, 'round')] }));
      panels.close(LIBRARY_SHEET);
    } catch (e) {
      setIdError((e as Error).message);
    }
  };
  const addForDay = (i: number) => {
    setPickDay(i);
    panels.open(LIBRARY_SHEET);
  };
  const dayLabel = (i: number) => `${dayName(i, 'short')} ${Number(w.days[i]!.slice(8))}`;

  return (
    <>
      <EditorHead
        title={`Week ${week}`}
        subtitle={weekRangeLabel(w)}
        docKey={key}
        undo={{ disabled: undoing || rev <= 1, onClick: () => void undo() }}
        prev={{
          label: 'Previous week',
          disabled: week <= 1,
          onClick: () => navigate({ name: 'week', id, week: week - 1 }),
        }}
        next={{
          label: 'Next week',
          disabled: week >= weeks.length,
          onClick: () => navigate({ name: 'week', id, week: week + 1 }),
        }}
      />

      {undoNote && (
        <p className="notice notice--info mt-1" role="status">
          {undoNote}
        </p>
      )}
      <HistoryPanel docKey={key} title={`History of week ${week}`} doc={doc} week={week} />
      <div className="editor-grid" style={{ marginTop: '1rem' }}>
        <div>
          <GuidesToggle />
          {spread && (
            <SpreadPreview
              doc={doc}
              spread={spread}
              collapsed={typing}
              labels={['Photo page', 'Planner page']}
              startOn="left"
              onReport={(side, r) =>
                setWarnings((prev) =>
                  sameWarnings(prev[side], r.warnings) ? prev : { ...prev, [side]: r.warnings },
                )
              }
            />
          )}
          {problems.length > 0 && (
            <div className="notice" role="status">
              <div>
                <p>
                  <strong>Take a look</strong>
                </p>
                <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                  {problems.map((p, i) => (
                    <li key={i}>{p.message}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>

        <div className="editor-grid__side">
          <section className="panel">
            <h2>Photo and caption</h2>
            <PhotoPanel
              photo={photo}
              loaded={!!meta}
              alt={`The photo for week ${week}`}
              what="this week"
              compact={wide}
              notice={
                info?.orientationMismatch
                  ? `This is a ${info.imageShape === 'landscape' ? 'wide' : 'tall'} photo on a ${info.frameShape === 'landscape' ? 'wide' : 'tall'} page, so about ${info.hiddenPercent}% of it is cut off.`
                  : info?.heavilyCropped
                    ? `About ${info.hiddenPercent}% of the photo is cut off.`
                    : undefined
              }
              onChange={(next) => edit((c) => ({ ...c, photo: next }))}
              onChoose={() => {
                // The library can be choosing for a day or for the week: this is the week.
                setPickDay(null);
                panels.open(LIBRARY_SHEET);
              }}
              onRemove={() => edit((c) => ({ ...c, photo: undefined }))}
            >
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="caption">Caption under the photo</label>
                <input
                  id="caption"
                  type="text"
                  className="needs-edit"
                  value={content.caption ?? ''}
                  placeholder="A few words"
                  onChange={(e) => {
                    // Read the value now: Reapply runs this edit again later, after the box may have changed.
                    const caption = e.target.value || undefined;
                    edit((c) => ({ ...c, caption }));
                  }}
                />
              </div>
            </PhotoPanel>
          </section>

          <section className="panel">
            <h2>Days</h2>
            {wide ? (
              <ul className="days days--inline">
                {Array.from({ length: 7 }, (_, i) => (
                  <li key={i} className="day-field">
                    <label htmlFor={`day-${i}`}>
                      {dayName(i, 'short')} {Number(w.days[i]!.slice(8))}
                    </label>
                    <textarea
                      id={`day-${i}`}
                      className="needs-edit"
                      rows={2}
                      value={content.days?.[i]?.text ?? ''}
                      placeholder="Write here"
                      onChange={(e) => {
                        // Read the value now: Reapply runs this edit again later, after the box may have changed.
                        const text = e.target.value;
                        edit((c) => ({
                          ...c,
                          days: {
                            ...c.days,
                            [i]: { ...c.days?.[i], text, stickers: c.days?.[i]?.stickers ?? [] },
                          },
                        }));
                      }}
                    />
                    <DayPhotos
                      label={dayLabel(i)}
                      floatAdd
                      photos={content.days?.[i]?.stickers ?? []}
                      onAdd={() => addForDay(i)}
                      onChange={(next) => setStickers(i, next)}
                    />
                    <DayStickers
                      label={dayLabel(i)}
                      floatAdd
                      marks={content.days?.[i]?.marks ?? []}
                      accent={doc.theme.colours.accent}
                      ink={doc.theme.colours.ink}
                      onAdd={() => addStickerForDay(i)}
                      onChange={(next) => setMarks(i, next)}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <ul className="days">
                {Array.from({ length: 7 }, (_, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      className="day-row needs-edit"
                      aria-current={day === i}
                      onClick={() => {
                        setDay(i);
                        panels.open(DAY_SHEET);
                      }}
                    >
                      <span className="day-row__name">
                        {dayName(i, 'short')} {Number(w.days[i]!.slice(8))}
                      </span>
                      <span className="day-row__text">
                        {content.days?.[i]?.text || 'Tap to write'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      <Library
        pickFor={pickDay === null ? `week ${week}` : dayLabel(pickDay)}
        onPick={(p) => void pick(p)}
        currentId={pickDay === null ? photo?.imageId : undefined}
      />
      {idError && (
        <p className="error" role="alert">
          {idError}
        </p>
      )}
      <StickerPicker
        label={dayLabel(stickerDay ?? day ?? 0)}
        accent={doc.theme.colours.accent}
        ink={doc.theme.colours.ink}
        onPick={(sticker, tint) => void chooseSticker(sticker, tint)}
      />
      <DayBox
        week={week}
        weekCount={weeks.length}
        day={day ?? 0}
        label={`${dayName(day ?? 0, 'full')} ${Number(w.days[day ?? 0]!.slice(8))}`}
        text={content.days?.[day ?? 0]?.text ?? ''}
        onText={(text) =>
          edit((c) => ({
            ...c,
            days: {
              ...c.days,
              [day ?? 0]: {
                ...c.days?.[day ?? 0],
                text,
                stickers: c.days?.[day ?? 0]?.stickers ?? [],
              },
            },
          }))
        }
        photos={content.days?.[day ?? 0]?.stickers ?? []}
        onAddPhoto={() => addForDay(day ?? 0)}
        onPhotos={(next) => setStickers(day ?? 0, next)}
        marks={content.days?.[day ?? 0]?.marks ?? []}
        accent={doc.theme.colours.accent}
        ink={doc.theme.colours.ink}
        onAddSticker={() => addStickerForDay(day ?? 0)}
        onMarks={(next) => setMarks(day ?? 0, next)}
        onNext={() => {
          if ((day ?? 0) < 6) setDay((day ?? 0) + 1);
          else {
            reopenDay = 0;
            navigate({ name: 'week', id, week: week + 1 });
          }
        }}
      />
    </>
  );
}

/**
 * The box for one day's writing. It stays above the phone keyboard: the sheet is lifted by however much the
 * keyboard covers (the visual viewport), and the page preview tucks away while it is open.
 */
function DayBox({
  week,
  weekCount,
  day,
  label,
  text,
  onText,
  photos,
  onAddPhoto,
  onPhotos,
  marks,
  accent,
  ink,
  onAddSticker,
  onMarks,
  onNext,
}: {
  week: number;
  weekCount: number;
  day: number;
  label: string;
  text: string;
  onText: (t: string) => void;
  photos: Sticker[];
  onAddPhoto: () => void;
  onPhotos: (next: Sticker[]) => void;
  marks: DayMark[];
  accent: string;
  ink: string;
  onAddSticker: () => void;
  onMarks: (next: DayMark[]) => void;
  onNext: () => void;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  const open = useVanilla(panels.store, (s) => s.open.includes(DAY_SHEET));
  useEffect(() => {
    if (open) area.current?.focus();
  }, [open, day]);
  const last = day === 6;
  return (
    <Sheet
      id={DAY_SHEET}
      title={label}
      footer={
        <>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => panels.close(DAY_SHEET)}
          >
            Done
          </button>
          <button
            type="button"
            className="btn"
            disabled={last && week >= weekCount}
            onClick={onNext}
          >
            {last ? 'Next week' : 'Next day'}
          </button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="day-text">What’s happening on {label}?</label>
        <textarea
          id="day-text"
          className="needs-edit"
          ref={area}
          value={text}
          onChange={(e) => onText(e.target.value)}
          enterKeyHint="done"
          autoCapitalize="sentences"
        />
        <span className="hint">
          Words that don’t fit on the page are cut off with “…” in the printed diary.
        </span>
      </div>
      <DayPhotos label={label} photos={photos} onAdd={onAddPhoto} onChange={onPhotos} />
      <DayStickers
        label={label}
        marks={marks}
        accent={accent}
        ink={ink}
        onAdd={onAddSticker}
        onChange={onMarks}
      />
    </Sheet>
  );
}
