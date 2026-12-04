import { useState } from 'react';
import type { DiaryDoc, RenderReport } from '@photo-diary/renderer';
import type { Spread } from '../api/spreads.js';
import { PagePreview } from './PagePreview.js';
import { usePrintGuides } from './GuidesToggle.js';
import { useWide } from './useWide.js';

/**
 * The open diary. On the laptop both pages sit side by side; on the phone one page shows at a time, with the
 * pager under it (a spread is too small to read at 360 px). `collapsed` shrinks it to a strip while typing.
 */
export function SpreadPreview({
  doc,
  spread,
  guides,
  onReport,
  collapsed,
  startOn = 'right',
  labels = ['Left page', 'Right page'],
  stacked,
}: {
  doc: DiaryDoc;
  spread: Spread;
  guides?: boolean;
  onReport?: (side: 'left' | 'right', r: RenderReport) => void;
  collapsed?: boolean;
  /** Which page the phone shows first. */
  startOn?: 'left' | 'right';
  labels?: [string, string];
  /** A wall calendar: the two pages sit one above the other (the spine runs across the middle), on every screen size. */
  stacked?: boolean;
}) {
  const wide = useWide();
  const showGuides = usePrintGuides();
  const [side, setSide] = useState<'left' | 'right'>(startOn);
  // A spread with one page (the first or the last) just shows that page.
  const only = !spread.left ? 'right' : !spread.right ? 'left' : undefined;
  const shown = wide || stacked ? undefined : (only ?? side);
  const label = (p?: { number: number }) => (p ? `Page ${p.number}` : '');

  if (collapsed && !wide)
    return (
      <p className="notice notice--info" aria-live="polite">
        The page is tucked away while you type. Tap Done to see it.
      </p>
    );

  return (
    <div>
      <div
        className={`spread ${stacked ? 'spread--stacked' : wide && spread.left && spread.right ? 'spread--two' : ''}`}
      >
        {spread.left && (!shown || shown === 'left') && (
          <PagePreview
            doc={doc}
            page={spread.left}
            guides={guides ?? showGuides}
            label={stacked ? `${label(spread.left)}, the top page` : label(spread.left)}
            onReport={onReport && ((r) => onReport('left', r))}
          />
        )}
        {spread.right && (!shown || shown === 'right') && (
          <PagePreview
            doc={doc}
            page={spread.right}
            guides={guides ?? showGuides}
            label={stacked ? `${label(spread.right)}, the bottom page` : label(spread.right)}
            onReport={onReport && ((r) => onReport('right', r))}
          />
        )}
      </div>
      {!wide && !only && !stacked && (
        <div className="pager">
          <button
            type="button"
            className="btn"
            disabled={side === 'left'}
            onClick={() => setSide('left')}
          >
            {labels[0]}
          </button>
          <button
            type="button"
            className="btn"
            disabled={side === 'right'}
            onClick={() => setSide('right')}
          >
            {labels[1]}
          </button>
        </div>
      )}
    </div>
  );
}
