import { photoUrl } from '../api/assets.js';

export interface PageTileProps {
  href: string;
  /** The page's photo, when it has one. */
  photo?: { imageId: string; focus: { x: number; y: number } };
  /** The label written under the picture: "3" for week 3, "Mar" for March. */
  plate: string;
  /** Under the tile: "11 – 17 Jan". Empty when the plate says it all. */
  caption: string;
  /** Said by a screen reader instead of the picture: "Week 3 · 11 – 17 Jan". */
  name: string;
  hasPhoto: boolean;
  hasWriting: boolean;
  /** The one she is on: the next page with no photo. Marked with the highlighter, nothing else is. */
  here?: boolean;
  shape: 'tall' | 'wide';
}

/**
 * One page of the diary as a small picture: its photo (or a ruled page waiting for one), the number or month
 * handwritten under it like a polaroid's, and a dot when something is written in it. The same drawing for a
 * week and for a month, so the year can be seen at a glance.
 */
export function PageTile({
  href,
  photo,
  plate,
  caption,
  name,
  hasPhoto,
  hasWriting,
  here,
  shape,
}: PageTileProps) {
  return (
    <a
      className={`page-tile page-tile--${shape}${here ? ' page-tile--here' : ''}`}
      href={href}
      aria-current={here ? 'step' : undefined}
    >
      <span className={`page-tile__photo${photo ? '' : ' page-tile__photo--empty'}`}>
        {photo && (
          <img
            src={photoUrl(photo.imageId, 'thumb')}
            alt=""
            loading="lazy"
            decoding="async"
            style={{ objectPosition: `${photo.focus.x}% ${photo.focus.y}%` }}
          />
        )}
        {hasWriting && <span className="page-tile__pen" aria-hidden="true" />}
      </span>
      <span className="page-tile__plate" aria-hidden="true">
        {plate}
      </span>
      {caption && (
        <span className="page-tile__caption" aria-hidden="true">
          {caption}
        </span>
      )}
      <span className="visually-hidden">
        {name}. {hasPhoto ? 'Has a photo.' : 'No photo yet.'}{' '}
        {hasWriting ? 'Has writing.' : 'No writing yet.'}
        {here ? ' This is the next one to do.' : ''}
      </span>
    </a>
  );
}
