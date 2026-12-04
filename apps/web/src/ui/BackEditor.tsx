import { useMemo, useState } from 'react';
import {
  defaultSettings,
  newPhotoPlacement,
  type BackLayout,
  type DiarySettings,
  type LayoutWarning,
} from '@photo-diary/renderer';
import { photoStore, type LibraryPhoto } from '../api/assets.js';
import { docs } from '../api/docs.js';
import { panels } from '../api/panelsInstance.js';
import { findPage } from '../api/spreads.js';
import { GuidesToggle } from './GuidesToggle.js';
import { Library, LIBRARY_SHEET } from './Library.js';
import { PhotoPanel } from './PhotoPanel.js';
import { SpreadPreview } from './SpreadPreview.js';
import { sameWarnings } from '../api/warnings.js';
import { useDiary } from './useDiary.js';
import { hrefOf } from './useRoute.js';
import { HistoryButton, HistoryPanel } from './HistoryPanel.js';
import { useVanilla } from './useStore.js';

const LAYOUTS: { value: BackLayout; name: string; hint: string }[] = [
  { value: 'text', name: 'Words only', hint: 'A short message, centred on the page.' },
  { value: 'photo-text', name: 'Photo and words', hint: 'A photo with the message on it.' },
];

/** The back cover: a message, with or without a photo. */
export function BackEditor({ id }: { id: string }) {
  const { diary, doc, status } = useDiary(id);
  const photos = useVanilla(photoStore, (s) => s.photos);
  const [warnings, setWarnings] = useState<LayoutWarning[]>([]);
  const back = useMemo(() => (doc ? findPage(doc, 'back') : undefined), [doc]);

  if (status === 'missing')
    return (
      <p className="error">
        That diary isn’t there. <a href={hrefOf({ name: 'diaries' })}>Back to My diaries</a>
      </p>
    );
  if (!diary || !doc || !back) return <p>Loading the diary…</p>;

  const set = (fn: (s: DiarySettings) => DiarySettings) =>
    docs.edit(`diary:${id}:settings`, (cur) =>
      fn((cur as DiarySettings | null) ?? defaultSettings(diary.title)),
    );
  const layout = doc.settings.back.layout;
  const photo = doc.settings.back.photo;
  const meta = photo ? photos[photo.imageId] : undefined;
  const cropNotice = warnings.find(
    (w) => w.kind === 'orientation-mismatch' || w.kind === 'photo-cropped',
  )?.message;
  const others = warnings.filter(
    (w) => !['orientation-mismatch', 'photo-cropped', 'missing-photo'].includes(w.kind),
  );

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>Back cover</h1>
        <div className="row">
          <HistoryButton docKey={`diary:${id}:settings`} />
          <a className="btn" href={hrefOf({ name: 'diary', id })}>
            All weeks
          </a>
        </div>
      </div>
      <HistoryPanel docKey={`diary:${id}:settings`} title="History of the diary’s settings" />
      <div className="editor-grid" style={{ marginTop: '1rem' }}>
        <div>
          <GuidesToggle stapled={!!doc?.calendar} />
          <div className="cover-preview">
            <SpreadPreview
              doc={doc}
              spread={{ left: back }}
              onReport={(_s, r) =>
                setWarnings((prev) => (sameWarnings(prev, r.warnings) ? prev : r.warnings))
              }
            />
          </div>
          {others.length > 0 && (
            <div className="notice" role="status">
              <div>
                <p>
                  <strong>Take a look</strong>
                </p>
                <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                  {others.map((w, i) => (
                    <li key={i}>{w.message}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
        <div className="editor-grid__side">
          <section className="panel">
            <h2>Back cover layout</h2>
            <div className="choice needs-edit" role="radiogroup" aria-label="Back cover layout">
              {LAYOUTS.map((l) => (
                <label key={l.value}>
                  <input
                    type="radio"
                    name="back-layout"
                    checked={layout === l.value}
                    onChange={() => set((s) => ({ ...s, back: { ...s.back, layout: l.value } }))}
                  />
                  {l.name}
                </label>
              ))}
            </div>
            <p className="hint" style={{ marginTop: '0.5rem' }}>
              {LAYOUTS.find((l) => l.value === layout)?.hint}
            </p>
          </section>
          <section className="panel">
            <h2>Message</h2>
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="back-text">What the back cover says</label>
              <textarea
                id="back-text"
                className="needs-edit"
                rows={3}
                value={doc.settings.back.text}
                placeholder="For example: Made with love, 2027"
                onChange={(e) => {
                  // Read the value now: Reapply runs this edit again later, after the box may have changed.
                  const text = e.target.value;
                  set((s) => ({ ...s, back: { ...s.back, text } }));
                }}
              />
            </div>
          </section>
          {layout === 'photo-text' && (
            <section className="panel">
              <h2>Back cover photo</h2>
              <PhotoPanel
                photo={photo}
                loaded={!!meta}
                alt="The back cover photo"
                what="the back cover"
                compact
                notice={cropNotice}
                onChange={(next) => set((s) => ({ ...s, back: { ...s.back, photo: next } }))}
                onChoose={() => panels.open(LIBRARY_SHEET)}
                onRemove={() => set((s) => ({ ...s, back: { ...s.back, photo: undefined } }))}
              />
            </section>
          )}
        </div>
      </div>
      <Library
        pickFor="the back cover"
        currentId={photo?.imageId}
        onPick={(p: LibraryPhoto) => {
          set((s) => ({ ...s, back: { ...s.back, photo: newPhotoPlacement(p.id) } }));
          panels.close(LIBRARY_SHEET);
        }}
      />
    </>
  );
}
