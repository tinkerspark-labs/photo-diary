import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CALENDAR_STAPLED,
  MONTHS,
  calendarPageBoxes,
  cropInfo,
  dayName,
  daysInMonth,
  formatDate,
  newDayPhoto,
  newPhotoPlacement,
  printedShareOf,
  weekdayIndex,
  type BuiltinSticker,
  type DayContent,
  type DayMark,
  type DiaryDoc,
  type LayoutWarning,
  type MonthContent,
  type Sticker,
  type StickerTint,
} from '@photo-diary/renderer';
import { photoStore, type LibraryPhoto } from '../api/assets.js';
import { docs } from '../api/docs.js';
import { ids } from '../api/ids.js';
import { listVersions, previousVersion } from '../api/history.js';
import { panels } from '../api/panelsInstance.js';
import { monthSpread } from '../api/spreads.js';
import { sameWarnings } from '../api/warnings.js';
import { DayPhotos } from './DayPhotos.js';
import { DayStickers } from './DayStickers.js';
import { GuidesToggle } from './GuidesToggle.js';
import { HistoryPanel } from './HistoryPanel.js';
import { EditorHead } from './EditorHead.js';
import { LIBRARY_SHEET, Library } from './Library.js';
import { PhotoPanel } from './PhotoPanel.js';
import { Sheet } from './Sheet.js';
import { SpreadPreview } from './SpreadPreview.js';
import { STICKER_SHEET, StickerPicker } from './StickerPicker.js';
import { hrefOf, navigate } from './useRoute.js';
import { useDiary } from './useDiary.js';
import { useVanilla } from './useStore.js';
import { useWide } from './useWide.js';

const DAY_SHEET = 'month-day-edit';

/**
 * A wall calendar's month (DD-33): the photo page above the staples and the grid page below, as it hangs, with the
 * month's photo and caption, and each day's writing and small pictures.
 */
export function MonthEditor({ id, month }: { id: string; month: number }) {
  const { doc, status } = useDiary(id);
  if (status === 'missing')
    return (
      <p className="error">
        That calendar isn’t there. <a href={hrefOf({ name: 'diaries' })}>Back to My diaries</a>
      </p>
    );
  if (status === 'failed')
    return (
      <p className="error" role="alert">
        The calendar couldn’t be loaded. Check you’re on home Wi-Fi, then reload the page.
      </p>
    );
  if (!doc) return <p>Loading the calendar…</p>;
  if (!doc.calendar)
    return (
      <p className="error">
        This is a diary, not a wall calendar.{' '}
        <a href={hrefOf({ name: 'diary', id })}>See its weeks</a>
      </p>
    );
  return <Editor id={id} month={month} doc={doc} />;
}

function Editor({ id, month, doc }: { id: string; month: number; doc: DiaryDoc }) {
  const name = MONTHS[month - 1]!;
  const key = `diary:${id}:month:${month}`;
  const spread = useMemo(() => monthSpread(doc, month), [doc, month]);
  const content: MonthContent = doc.calendar?.months[month] ?? {};
  const days = daysInMonth(doc.year, month);
  const [day, setDay] = useState<number>();
  // What the photo library is choosing for: the month's big photo, or a small photo in one day.
  const [pickDay, setPickDay] = useState<number | null>(null);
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
  useEffect(() => {
    if (!libraryOpen) setPickDay(null);
  }, [libraryOpen]);
  useEffect(() => setDay(undefined), [month]);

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

  const edit = (fn: (c: MonthContent) => MonthContent) =>
    docs.edit(key, (cur) => fn((cur as MonthContent | null) ?? {}));
  const editDay = (d: number, fn: (c: DayContent) => DayContent) =>
    edit((c) => ({
      ...c,
      days: { ...c.days, [d]: fn(c.days?.[d] ?? { text: '', stickers: [] }) },
    }));
  const setStickers = (d: number, stickers: Sticker[]) => editDay(d, (c) => ({ ...c, stickers }));
  const setMarks = (d: number, marks: DayMark[]) => editDay(d, (c) => ({ ...c, marks }));
  const setText = (d: number, text: string) =>
    // The text is read now: Reapply runs this edit again later, after the box may have changed.
    editDay(d, (c) => ({ ...c, text }));

  const photo = content.photo;
  const meta = photo ? photos[photo.imageId] : undefined;
  const boxes = calendarPageBoxes(CALENDAR_STAPLED, doc, 'verso');
  const info = meta
    ? cropInfo(
        { width: meta.width, height: meta.height },
        boxes.edge,
        printedShareOf(boxes.edge, boxes.printable),
      )
    : undefined;
  const problems = [...warnings.left, ...warnings.right].filter(
    (x) => !['missing-photo', 'orientation-mismatch', 'photo-cropped'].includes(x.kind),
  );

  const label = (d: number) =>
    `${dayName(weekdayIndex(formatDate({ y: doc.year, m: month, d })), 'short')} ${d}`;
  const fullLabel = (d: number) =>
    `${dayName(weekdayIndex(formatDate({ y: doc.year, m: month, d })), 'full')} ${d} ${name}`;

  const pick = async (p: LibraryPhoto) => {
    if (pickDay === null) {
      edit((c) => ({ ...c, photo: newPhotoPlacement(p.id) }));
      panels.close(LIBRARY_SHEET);
      return;
    }
    const target = pickDay;
    try {
      // The id for a new small photo comes from the server (G-16).
      const sid = await ids.next('sticker');
      setIdError('');
      editDay(target, (c) => ({
        ...c,
        stickers: [...c.stickers, newDayPhoto(sid, p.id, 'round')],
      }));
      panels.close(LIBRARY_SHEET);
    } catch (e) {
      setIdError((e as Error).message);
    }
  };
  const addForDay = (d: number) => {
    setPickDay(d);
    panels.open(LIBRARY_SHEET);
  };
  const addStickerForDay = (d: number) => {
    setStickerDay(d);
    panels.open(STICKER_SHEET);
  };
  const chooseSticker = async (sticker: BuiltinSticker, tint: StickerTint) => {
    const target = stickerDay ?? day ?? 1;
    try {
      const sid = await ids.next('sticker');
      setIdError('');
      editDay(target, (c) => ({
        ...c,
        marks: [...(c.marks ?? []), { id: sid, sticker: sticker.id, tint }],
      }));
    } catch (e) {
      setIdError((e as Error).message);
    }
  };

  return (
    <>
      <EditorHead
        title={name}
        subtitle={String(doc.year)}
        docKey={key}
        undo={{ disabled: undoing || rev <= 1, onClick: () => void undo() }}
        prev={{
          label: 'Previous month',
          disabled: month <= 1,
          onClick: () => navigate({ name: 'month', id, month: month - 1 }),
        }}
        next={{
          label: 'Next month',
          disabled: month >= 12,
          onClick: () => navigate({ name: 'month', id, month: month + 1 }),
        }}
      />
      {undoNote && (
        <p className="notice notice--info mt-1" role="status">
          {undoNote}
        </p>
      )}
      <HistoryPanel docKey={key} title={`History of ${name}`} doc={doc} month={month} />
      <div className="editor-grid" style={{ marginTop: '1rem' }}>
        <div>
          <GuidesToggle stapled />
          {spread && (
            <SpreadPreview
              doc={doc}
              spread={spread}
              stacked
              collapsed={typing}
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
              alt={`The photo for ${name}`}
              what="this month"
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
                setPickDay(null);
                panels.open(LIBRARY_SHEET);
              }}
              onRemove={() => edit((c) => ({ ...c, photo: undefined }))}
            >
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="caption">Caption on the photo</label>
                <input
                  id="caption"
                  type="text"
                  className="needs-edit"
                  value={content.caption ?? ''}
                  placeholder="A few words"
                  onChange={(e) => {
                    const caption = e.target.value || undefined;
                    edit((c) => ({ ...c, caption }));
                  }}
                />
              </div>
            </PhotoPanel>
          </section>

          <section className="panel">
            <h2>Days</h2>
            <p className="hint">
              Birthdays and holidays are put in for you. Tap a day to write on it or add a small
              photo.
            </p>
            <ul className="days">
              {Array.from({ length: days }, (_, i) => i + 1).map((d) => (
                <li key={d}>
                  <button
                    type="button"
                    className="day-row needs-edit"
                    aria-current={day === d}
                    onClick={() => {
                      setDay(d);
                      panels.open(DAY_SHEET);
                    }}
                  >
                    <span className="day-row__name">{label(d)}</span>
                    <span className="day-row__text">
                      {content.days?.[d]?.text || 'Tap to write'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      <Library
        pickFor={pickDay === null ? name : fullLabel(pickDay)}
        onPick={(p) => void pick(p)}
        currentId={pickDay === null ? photo?.imageId : undefined}
      />
      {idError && (
        <p className="error" role="alert">
          {idError}
        </p>
      )}
      <StickerPicker
        label={fullLabel(stickerDay ?? day ?? 1)}
        accent={doc.theme.colours.accent}
        ink={doc.theme.colours.ink}
        onPick={(sticker, tint) => void chooseSticker(sticker, tint)}
      />
      <DayBox
        month={month}
        days={days}
        day={day ?? 1}
        label={fullLabel(day ?? 1)}
        content={content.days?.[day ?? 1]}
        onText={(text) => setText(day ?? 1, text)}
        onAddPhoto={() => addForDay(day ?? 1)}
        onPhotos={(next) => setStickers(day ?? 1, next)}
        accent={doc.theme.colours.accent}
        ink={doc.theme.colours.ink}
        onAddSticker={() => addStickerForDay(day ?? 1)}
        onMarks={(next) => setMarks(day ?? 1, next)}
        onNext={() => {
          if ((day ?? 1) < days) setDay((day ?? 1) + 1);
          else navigate({ name: 'month', id, month: month + 1 });
        }}
      />
    </>
  );
}

/** The box for one day's writing: stays above the phone keyboard, with the day's small photos and stickers. */
function DayBox({
  month,
  days,
  day,
  label,
  content,
  onText,
  onAddPhoto,
  onPhotos,
  accent,
  ink,
  onAddSticker,
  onMarks,
  onNext,
}: {
  month: number;
  days: number;
  day: number;
  label: string;
  content?: DayContent;
  onText: (t: string) => void;
  onAddPhoto: () => void;
  onPhotos: (next: Sticker[]) => void;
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
  const last = day === days;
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
          <button type="button" className="btn" disabled={last && month >= 12} onClick={onNext}>
            {last ? 'Next month' : 'Next day'}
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
          value={content?.text ?? ''}
          onChange={(e) => onText(e.target.value)}
          enterKeyHint="done"
          autoCapitalize="sentences"
        />
        <span className="hint">
          A day on the calendar is small. Words that don’t fit are cut off with “…” when it prints.
        </span>
      </div>
      <DayPhotos
        label={label}
        photos={content?.stickers ?? []}
        onAdd={onAddPhoto}
        onChange={onPhotos}
      />
      <DayStickers
        label={label}
        marks={content?.marks ?? []}
        accent={accent}
        ink={ink}
        onAdd={onAddSticker}
        onChange={onMarks}
      />
    </Sheet>
  );
}
