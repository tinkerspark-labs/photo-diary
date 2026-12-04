import { useRef } from 'react';
import { photoUrl } from '../api/assets.js';

/**
 * Shows the whole photo with a dot for the part that matters. She drags the dot (finger or mouse) to choose what
 * stays in view when the photo has to be cropped; the four buttons do the same thing in small steps for anyone
 * who can't drag. Focus is 0–100 across and down the photo.
 */
export function FocusCrop({
  imageId,
  focus,
  onChange,
  alt,
  compact,
}: {
  imageId: string;
  focus: { x: number; y: number };
  onChange: (f: { x: number; y: number }) => void;
  alt: string;
  /** A small picture beside the other controls (laptop) instead of a big one above them. */
  compact?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

  function move(e: React.PointerEvent) {
    const r = box.current?.getBoundingClientRect();
    if (!r || r.width === 0) return;
    const next = {
      x: clamp(((e.clientX - r.left) / r.width) * 100),
      y: clamp(((e.clientY - r.top) / r.height) * 100),
    };
    // A drag fires many moves; only a real change is an edit.
    if (next.x !== focus.x || next.y !== focus.y) onChange(next);
  }
  const step = (dx: number, dy: number) => {
    const next = { x: clamp(focus.x + dx), y: clamp(focus.y + dy) };
    if (next.x !== focus.x || next.y !== focus.y) onChange(next);
  };

  return (
    <div>
      <div
        ref={box}
        className={`crop needs-edit ${compact ? 'crop--compact' : ''}`}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          move(e);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e);
        }}
      >
        <img src={photoUrl(imageId, 'preview')} alt={alt} draggable={false} />
        <span
          className="crop__dot"
          style={{ left: `${focus.x}%`, top: `${focus.y}%` }}
          aria-hidden="true"
        />
      </div>
      <div
        className={`nudge needs-edit ${compact ? 'nudge--compact' : ''}`}
        role="group"
        aria-label="Move the part of the photo that stays in view"
      >
        <button type="button" className="btn" onClick={() => step(-5, 0)}>
          Left
        </button>
        <button type="button" className="btn" onClick={() => step(5, 0)}>
          Right
        </button>
        <button type="button" className="btn" onClick={() => step(0, -5)}>
          Up
        </button>
        <button type="button" className="btn" onClick={() => step(0, 5)}>
          Down
        </button>
      </div>
    </div>
  );
}
