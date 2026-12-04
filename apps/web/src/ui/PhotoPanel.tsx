import type { ReactNode } from 'react';
import type { PhotoPlacement } from '@photo-diary/renderer';
import { FocusCrop } from './FocusCrop.js';

/**
 * A big photo on a page (a week's photo, the cover, the back cover): see it, drag the circle to choose what stays
 * in view, fit the whole photo instead, choose another, or take it off. `notice` is the plain-English warning
 * about cropping the caller worked out (the week editor from the photo's shape, the cover from the page itself).
 */
export function PhotoPanel({
  photo,
  loaded,
  alt,
  what,
  compact,
  notice,
  onChange,
  onChoose,
  onRemove,
  children,
}: {
  photo: PhotoPlacement | undefined;
  /** The photo's size is known (the library has been read), so it can be shown and checked. */
  loaded: boolean;
  alt: string;
  /** "the week", "the cover": for the words under the picture. */
  what: string;
  compact?: boolean;
  notice?: string;
  onChange: (next: PhotoPlacement) => void;
  onChoose: () => void;
  onRemove: () => void;
  /** More controls under the buttons (a caption). */
  children?: ReactNode;
}) {
  return (
    <div className={compact ? 'photo-row' : undefined}>
      {photo && loaded ? (
        <FocusCrop
          imageId={photo.imageId}
          focus={photo.focus}
          alt={alt}
          compact={compact}
          onChange={(focus) => onChange({ ...photo, focus })}
        />
      ) : photo ? (
        <p>Loading the photo…</p>
      ) : (
        <p>No photo for {what} yet.</p>
      )}
      <div>
        {photo && loaded && photo.fit === 'fill' && notice && (
          <div className="notice" role="status">
            <div>
              <p>
                {notice} Drag the circle to choose what stays in view, or fit the whole photo with
                white around it.
              </p>
              <button
                type="button"
                className="btn needs-edit"
                onClick={() => onChange({ ...photo, fit: 'fit' })}
              >
                Fit the whole photo
              </button>
            </div>
          </div>
        )}
        {photo && loaded && (
          <div
            className="choice needs-edit"
            role="radiogroup"
            aria-label="How the photo fills the page"
          >
            {(['fill', 'fit'] as const).map((f) => (
              <label key={f}>
                <input
                  type="radio"
                  name={`fit-${what}`}
                  checked={photo.fit === f}
                  onChange={() => onChange({ ...photo, fit: f })}
                />
                {f === 'fill' ? 'Fill the page' : 'Fit the whole photo'}
              </label>
            ))}
          </div>
        )}
        <div className="row needs-edit" style={{ margin: '0.75rem 0' }}>
          <button type="button" className="btn btn--primary" onClick={onChoose}>
            {photo ? 'Change photo' : 'Choose a photo'}
          </button>
          {photo && (
            <button type="button" className="btn btn--quiet" onClick={onRemove}>
              Take the photo off
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}
