import { useEffect, useRef, useState } from 'react';
import { fontOverridesOf, type DiaryDoc, type FontRole } from '@photo-diary/renderer';
import { fontFiles } from '../api/assets.js';
import {
  CATEGORY_NAMES,
  FONT_ROLES,
  fontFor,
  fontWarning,
  roleWeight,
  searchFonts,
  suggestedCategory,
  withOverride,
  type CatalogueEntry,
  type FontCategory,
} from '../api/fonts.js';
import { panels } from '../api/panelsInstance.js';
import { Sheet } from './Sheet.js';

const sheetId = (role: FontRole) => `font-${role}`;
const CATEGORIES = Object.keys(CATEGORY_NAMES) as (FontCategory | 'all')[];

/**
 * The fonts of a diary: the look's own, with a different font for any of four places. Choosing opens a list she
 * can search; the font shows in its own letters before she uses it. "Back to the look's font" undoes a choice.
 */
export function FontsPanel({
  doc,
  onChange,
}: {
  doc: DiaryDoc;
  onChange: (overrides: DiaryDoc['fontOverrides']) => void;
}) {
  const overrides = fontOverridesOf(doc);
  return (
    <section className="panel">
      <h2>Fonts</h2>
      <p>The look chooses the fonts. You can choose a different one for any of these.</p>
      <ul className="fonts-list">
        {FONT_ROLES.map(({ role, name, hint }) => {
          const current = fontFor(doc.theme, overrides, role);
          const changed = !!overrides?.[role];
          return (
            <li key={role} className="fonts-list__row">
              <div>
                <strong>{name}</strong>
                <span className="hint" style={{ display: 'block' }}>
                  {hint}
                </span>
                <span>
                  {current.family}
                  {changed ? '' : ' (from the look)'}
                </span>
              </div>
              <div className="row needs-edit">
                <button type="button" className="btn" onClick={() => panels.open(sheetId(role))}>
                  Change<span className="sr-only"> the font for {name.toLowerCase()}</span>
                </button>
                {changed && (
                  <button
                    type="button"
                    className="btn btn--quiet"
                    onClick={() => onChange(withOverride(overrides, role, undefined))}
                  >
                    Back to the look’s font
                    <span className="sr-only"> for {name.toLowerCase()}</span>
                  </button>
                )}
              </div>
              <FontSheet
                role={role}
                name={name}
                currentFamily={current.family}
                onPick={(family) =>
                  onChange(withOverride(overrides, role, { family, weight: roleWeight(role) }))
                }
              />
            </li>
          );
        })}
      </ul>
      <FontsReset doc={doc} onReset={() => onChange(undefined)} />
    </section>
  );
}

function FontsReset({ doc, onReset }: { doc: DiaryDoc; onReset: () => void }) {
  if (!fontOverridesOf(doc)) return null;
  return (
    <button type="button" className="btn btn--quiet needs-edit" onClick={onReset}>
      Put all the fonts back to the look’s
    </button>
  );
}

function FontSheet({
  role,
  name,
  currentFamily,
  onPick,
}: {
  role: FontRole;
  name: string;
  currentFamily: string;
  onPick: (family: string) => void;
}) {
  return (
    <Sheet id={sheetId(role)} title={`Font for ${name.toLowerCase()}`}>
      <FontChooser role={role} currentFamily={currentFamily} onPick={onPick} />
    </Sheet>
  );
}

function FontChooser({
  role,
  currentFamily,
  onPick,
}: {
  role: FontRole;
  currentFamily: string;
  onPick: (family: string) => void;
}) {
  const [q, setQ] = useState('');
  const [category, setCategory] = useState<FontCategory | 'all'>(suggestedCategory(role));
  const [fonts, setFonts] = useState<CatalogueEntry[]>();
  const [error, setError] = useState('');
  const [chosen, setChosen] = useState<CatalogueEntry>();
  const [thin, setThin] = useState(false);

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      searchFonts(q, category)
        .then((r) => live && (setFonts(r.fonts), setError('')))
        .catch((e: Error) => live && setError(e.message));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, category]);

  const warning = chosen ? fontWarning(role, chosen.category) : undefined;
  return (
    <div className="font-chooser">
      <div className="field">
        <label htmlFor={`font-q-${role}`}>Search for a font</label>
        <input
          id={`font-q-${role}`}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoComplete="off"
        />
      </div>
      <div className="chips" role="group" aria-label="Kind of font">
        {CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            className="chip"
            aria-pressed={category === c}
            onClick={() => setCategory(c)}
          >
            {CATEGORY_NAMES[c]}
          </button>
        ))}
      </div>
      {role === 'entry' && category === 'handwriting' && (
        <p className="hint">Handwriting fonts look best for the words you type.</p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {chosen && (
        <div className="font-chooser__try" role="region" aria-label={`Trying ${chosen.family}`}>
          <Sample family={chosen.family} onThin={setThin} />
          {warning && (
            <p className="notice" role="status">
              {warning}
            </p>
          )}
          {thin && role !== 'heading' && (
            <p className="notice" role="status">
              This font is very thin, so it may print faintly. A heavier font is easier to read in
              print.
            </p>
          )}
          <button
            type="button"
            className="btn btn--primary needs-edit"
            onClick={() => {
              onPick(chosen.family);
              panels.close(sheetId(role));
            }}
          >
            Use {chosen.family}
          </button>
        </div>
      )}
      {!fonts ? (
        <p>Looking for fonts…</p>
      ) : fonts.length === 0 ? (
        <p>No fonts match. Try fewer letters, or another kind.</p>
      ) : (
        <ul className="font-chooser__list">
          {fonts.map((f) => (
            <li key={f.family}>
              <button
                type="button"
                className="font-chooser__item"
                aria-pressed={chosen?.family === f.family}
                onClick={() => setChosen(f)}
              >
                <span>{f.family}</span>
                <span className="hint">
                  {f.family === currentFamily ? 'In use · ' : ''}
                  {CATEGORY_NAMES[f.category]}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const SAMPLE = 'Swimming lesson after school, then tea at Nan and Pop’s. 0123456789';

/**
 * The font in its own letters. This is the one place the browser draws text with a font of its own (a FontFace
 * loaded from our server, DD-19); the pages themselves are always drawn by the shared renderer.
 */
function Sample({ family, onThin }: { family: string; onThin: (thin: boolean) => void }) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [message, setMessage] = useState('');
  const name = useRef(`pd-sample-${Math.random().toString(36).slice(2)}`);
  useEffect(() => {
    let live = true;
    let added: FontFace | undefined;
    setState('loading');
    onThin(false);
    (async () => {
      const files = await fontFiles(family);
      const upright = files.filter((f) => !f.italic);
      const regular = upright.reduce((a, b) =>
        Math.abs(b.weight - 400) < Math.abs(a.weight - 400) ? b : a,
      );
      const face = new FontFace(name.current, `url(${regular.url})`);
      await face.load();
      if (!live) return;
      document.fonts.add(face);
      added = face;
      // A font whose nearest-to-regular face is very light may print faintly.
      onThin(regular.weight < 300);
      setState('ready');
    })().catch((e: Error) => {
      if (live) {
        setState('failed');
        setMessage(e.message);
      }
    });
    return () => {
      live = false;
      if (added) document.fonts.delete(added);
    };
  }, [family]);
  if (state === 'failed')
    return (
      <p className="error" role="alert">
        {message}
      </p>
    );
  if (state === 'loading') return <p>Getting {family}…</p>;
  return (
    <p className="font-chooser__sample" style={{ fontFamily: `"${name.current}", sans-serif` }}>
      {SAMPLE}
    </p>
  );
}
