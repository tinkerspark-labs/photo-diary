import type { DayPhotoShape, Sticker } from '@photo-diary/renderer';
import { photoUrl } from '../api/assets.js';
import { FocusCrop } from './FocusCrop.js';

/** How many small photos one day can hold in the editor (a day only shows as many as fit; the page says if not). */
export const MAX_DAY_PHOTOS = 2;

type ShapeChoice = DayPhotoShape | 'whole';
const shapeOf = (s: Sticker): ShapeChoice => s.shape ?? 'whole';

/**
 * The small photos in one day: add one, choose round (for a face), square, or the whole picture (for a sticker
 * with a clear background), and choose which part stays in view by dragging the circle on the photo.
 */
export function DayPhotos({
  label,
  photos,
  busy,
  onAdd,
  onChange,
  floatAdd,
  max = MAX_DAY_PHOTOS,
  allowWhole = true,
}: {
  /** "Monday 4": used in the button and picture names. */
  label: string;
  photos: Sticker[];
  busy?: boolean;
  onAdd: () => void;
  onChange: (next: Sticker[]) => void;
  /** On the laptop the add button sits up beside the day's name, so a day stays short. */
  floatAdd?: boolean;
  /** How many can be added (a birthday has one). */
  max?: number;
  /** A sticker can be shown whole; a birthday photo is always cropped round or square. */
  allowWhole?: boolean;
}) {
  const update = (id: string, patch: Partial<Sticker>) =>
    onChange(photos.map((p) => (p.id === id ? { ...p, ...patch } : p)));

  return (
    <div className="day-photos">
      {photos.map((p, n) => {
        const shape = shapeOf(p);
        const name = `small photo ${n + 1} on ${label}`;
        return (
          <div key={p.id} className="day-photo">
            <div className="day-photo__head">
              <span
                className={`day-photo__thumb day-photo__thumb--${shape}`}
                role="img"
                aria-label={`The ${name}`}
                style={{
                  backgroundImage: `url(${photoUrl(p.imageId, 'thumb')})`,
                  backgroundPosition: `${p.focus?.x ?? 50}% ${p.focus?.y ?? 50}%`,
                }}
              />
              <div
                className="choice needs-edit"
                role="radiogroup"
                aria-label={`Shape of the ${name}`}
              >
                {(
                  [
                    ['round', 'Round'],
                    ['square', 'Square'],
                    ['whole', 'Whole picture'],
                  ] as const
                )
                  .filter(([value]) => allowWhole || value !== 'whole')
                  .map(([value, text]) => (
                    <label key={value}>
                      <input
                        type="radio"
                        name={`shape-${p.id}`}
                        checked={shape === value}
                        onChange={() =>
                          update(p.id, {
                            shape: value === 'whole' ? undefined : value,
                            focus: p.focus ?? { x: 50, y: 50 },
                          })
                        }
                      />
                      {text}
                    </label>
                  ))}
              </div>
              <button
                type="button"
                className="btn btn--quiet needs-edit"
                onClick={() => onChange(photos.filter((x) => x.id !== p.id))}
              >
                Remove
              </button>
            </div>
            {shape !== 'whole' && (
              <details className="day-photo__part">
                <summary>Choose which part shows</summary>
                <FocusCrop
                  imageId={p.imageId}
                  focus={p.focus ?? { x: 50, y: 50 }}
                  alt={`The ${name}, with the part that shows marked`}
                  compact
                  onChange={(focus) => update(p.id, { focus })}
                />
              </details>
            )}
          </div>
        );
      })}
      {photos.length < max && (
        <button
          type="button"
          className={`btn needs-edit ${floatAdd ? 'btn--small day-photos__add' : ''}`}
          disabled={busy}
          onClick={onAdd}
          aria-label={
            floatAdd
              ? photos.length === 0
                ? `Add a small photo to ${label}`
                : `Add another small photo to ${label}`
              : undefined
          }
        >
          {floatAdd
            ? '+ Photo'
            : photos.length === 0
              ? `Add a small photo to ${label}`
              : 'Add another small photo'}
        </button>
      )}
    </div>
  );
}
