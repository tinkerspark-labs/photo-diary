import {
  MAX_DAY_PICTURES,
  getSticker,
  type DayMark,
  type StickerTint,
} from '@photo-diary/renderer';
import { StickerIcon, TINT_NAMES } from './StickerPicker.js';

/** The built-in stickers on one day: add one, choose how it is coloured, or take it off. */
export function DayStickers({
  label,
  marks,
  accent,
  ink,
  onAdd,
  onChange,
  floatAdd,
}: {
  /** "Monday 4". */
  label: string;
  marks: DayMark[];
  accent: string;
  ink: string;
  onAdd: () => void;
  onChange: (next: DayMark[]) => void;
  floatAdd?: boolean;
}) {
  return (
    <div className="day-stickers">
      {marks.map((m, n) => {
        const s = getSticker(m.sticker);
        const name = s ? s.name.toLowerCase() : 'sticker';
        return (
          <div key={m.id} className="day-sticker">
            <span className="day-sticker__icon">
              {s ? (
                <StickerIcon sticker={s} tint={m.tint} accent={accent} ink={ink} size={40} />
              ) : (
                '?'
              )}
            </span>
            <div
              className="choice needs-edit"
              role="radiogroup"
              aria-label={`Colour of the ${name} on ${label}`}
            >
              {(Object.keys(TINT_NAMES) as StickerTint[]).map((t) => (
                <label key={t}>
                  <input
                    type="radio"
                    name={`tint-${m.id}`}
                    checked={m.tint === t}
                    onChange={() =>
                      onChange(marks.map((x) => (x.id === m.id ? { ...x, tint: t } : x)))
                    }
                  />
                  {TINT_NAMES[t]}
                </label>
              ))}
            </div>
            <button
              type="button"
              className="btn btn--quiet needs-edit"
              onClick={() => onChange(marks.filter((x) => x.id !== m.id))}
            >
              Remove
              <span className="sr-only">
                {' '}
                the {name} sticker {n + 1} from {label}
              </span>
            </button>
          </div>
        );
      })}
      {marks.length < MAX_DAY_PICTURES && (
        <button
          type="button"
          className={`btn needs-edit ${floatAdd ? 'btn--small day-stickers__add' : ''}`}
          onClick={onAdd}
          aria-label={
            floatAdd
              ? marks.length === 0
                ? `Add a sticker to ${label}`
                : `Add another sticker to ${label}`
              : undefined
          }
        >
          {floatAdd
            ? '+ Sticker'
            : marks.length === 0
              ? `Add a sticker to ${label}`
              : 'Add another sticker'}
        </button>
      )}
    </div>
  );
}
