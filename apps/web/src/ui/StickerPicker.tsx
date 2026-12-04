import { useMemo, useState } from 'react';
import {
  BUILTIN_STICKERS,
  STICKER_CATEGORY_NAMES,
  searchStickers,
  type BuiltinSticker,
  type StickerCategory,
  type StickerTint,
} from '@photo-diary/renderer';
import { panels } from '../api/panelsInstance.js';
import { Sheet } from './Sheet.js';

export const STICKER_SHEET = 'stickers';

export const TINT_NAMES: Record<StickerTint, string> = {
  accent: 'In the diary’s colour',
  ink: 'In black',
  own: 'In its own colours',
};

const CATEGORIES = Object.keys(STICKER_CATEGORY_NAMES) as StickerCategory[];

/**
 * A little picture of a sticker for lists and the picker. It uses the same shapes the page is drawn from, as an
 * inline drawing; the pages themselves are always drawn by the shared renderer.
 */
export function StickerIcon({
  sticker,
  tint,
  accent,
  ink,
  size = 56,
}: {
  sticker: BuiltinSticker;
  tint: StickerTint;
  accent: string;
  ink: string;
  size?: number;
}) {
  const colour = tint === 'own' ? null : tint === 'ink' ? ink : accent;
  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      style={{ display: 'block' }}
    >
      <g
        transform={sticker.rotate ? `rotate(${sticker.rotate} 50 50)` : undefined}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {sticker.layers.map((l, i) => {
          const paint = (own: string) => (colour ? (l.tone === 'main' ? colour : '#ffffff') : own);
          if (l.own !== undefined)
            return (
              <path
                key={i}
                d={l.d}
                fill={paint(l.own)}
                stroke={!colour && l.edge ? l.edge : 'none'}
                strokeWidth={l.w ?? 2}
              />
            );
          return (
            <path
              key={i}
              d={l.d}
              fill="none"
              stroke={paint(l.edge ?? '#000000')}
              strokeWidth={l.w ?? 3}
            />
          );
        })}
      </g>
    </svg>
  );
}

/** Choose a sticker from the set: search, pick a kind, choose how it is coloured, then tap it. */
export function StickerPicker({
  label,
  accent,
  ink,
  onPick,
}: {
  /** "Monday 4", for the title. */
  label: string;
  accent: string;
  ink: string;
  onPick: (sticker: BuiltinSticker, tint: StickerTint) => void;
}) {
  return (
    <Sheet id={STICKER_SHEET} title={`Add a sticker to ${label}`}>
      <Chooser accent={accent} ink={ink} onPick={onPick} />
    </Sheet>
  );
}

function Chooser({
  accent,
  ink,
  onPick,
}: {
  accent: string;
  ink: string;
  onPick: (sticker: BuiltinSticker, tint: StickerTint) => void;
}) {
  const [q, setQ] = useState('');
  const [category, setCategory] = useState<StickerCategory | 'all'>('all');
  const [tint, setTint] = useState<StickerTint>('accent');
  const shown = useMemo(
    () =>
      category === 'all' && !q.trim()
        ? BUILTIN_STICKERS
        : searchStickers(q, category === 'all' ? undefined : category),
    [q, category],
  );
  return (
    <div className="sticker-chooser">
      <div className="field">
        <label htmlFor="sticker-q">Search the stickers</label>
        <input
          id="sticker-q"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoComplete="off"
        />
      </div>
      <div className="choice" role="radiogroup" aria-label="Colour of the sticker">
        {(Object.keys(TINT_NAMES) as StickerTint[]).map((t) => (
          <label key={t}>
            <input
              type="radio"
              name="sticker-tint"
              checked={tint === t}
              onChange={() => setTint(t)}
            />
            {TINT_NAMES[t]}
          </label>
        ))}
      </div>
      <div className="chips" role="group" aria-label="Kind of sticker">
        {(['all', ...CATEGORIES] as const).map((c) => (
          <button
            key={c}
            type="button"
            className="chip"
            aria-pressed={category === c}
            onClick={() => setCategory(c)}
          >
            {c === 'all' ? 'All' : STICKER_CATEGORY_NAMES[c]}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p>No stickers match. Try another word, or another kind.</p>
      ) : (
        <ul className="sticker-grid">
          {shown.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                className="sticker-grid__item needs-edit"
                onClick={() => {
                  onPick(s, tint);
                  panels.close(STICKER_SHEET);
                }}
              >
                <StickerIcon sticker={s} tint={tint} accent={accent} ink={ink} />
                <span>{s.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
