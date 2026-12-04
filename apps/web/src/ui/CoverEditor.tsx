import { useMemo, useState } from 'react';
import {
  defaultSettings,
  newPhotoPlacement,
  type CoverLayout,
  type DiarySettings,
  type LayoutWarning,
} from '@photo-diary/renderer';
import { photoStore, type LibraryPhoto } from '../api/assets.js';
import { api } from '../api/client.js';
import { docs } from '../api/docs.js';
import { panels } from '../api/panelsInstance.js';
import { bookOf, findPage } from '../api/spreads.js';
import { GuidesToggle } from './GuidesToggle.js';
import { Library, LIBRARY_SHEET } from './Library.js';
import { PhotoPanel } from './PhotoPanel.js';
import { SpreadPreview } from './SpreadPreview.js';
import { sameWarnings } from '../api/warnings.js';
import { useDiary } from './useDiary.js';
import { HistoryButton, HistoryPanel } from './HistoryPanel.js';
import { useVanilla } from './useStore.js';
import { hrefOf } from './useRoute.js';

const LAYOUTS: { value: CoverLayout; name: string; hint: string }[] = [
  {
    value: 'full-photo',
    name: 'Full photo',
    hint: 'The photo fills the cover, with the title on top.',
  },
  { value: 'framed', name: 'Photo in a frame', hint: 'A framed photo with the title beneath it.' },
  { value: 'title-only', name: 'Title only', hint: 'Just the title, no photo.' },
];

/** The front cover: its layout, title, subtitle and photo, with the cover drawn beside the controls. */
export function CoverEditor({ id }: { id: string }) {
  const { diary, doc, status } = useDiary(id);
  const photos = useVanilla(photoStore, (s) => s.photos);
  const [warnings, setWarnings] = useState<LayoutWarning[]>([]);
  const cover = useMemo(() => {
    if (!doc) return undefined;
    // A wall calendar's cover is the first page of its booklet (DD-33).
    if (doc.calendar) return findPage(doc, 'cover');
    const book = bookOf(doc);
    return book.cover[0] ?? book.inside.find((p) => p.page.kind === 'cover');
  }, [doc]);

  if (status === 'missing')
    return (
      <p className="error">
        That diary isn’t there. <a href={hrefOf({ name: 'diaries' })}>Back to My diaries</a>
      </p>
    );
  if (!diary || !doc || !cover) return <p>Loading the diary…</p>;

  const key = `diary:${id}:settings`;
  const set = (fn: (s: DiarySettings) => DiarySettings) =>
    docs.edit(key, (cur) => fn((cur as DiarySettings | null) ?? defaultSettings(diary.title)));
  const layout = doc.settings.cover.layout;
  const photo = doc.settings.cover.photo;
  const meta = photo ? photos[photo.imageId] : undefined;
  const cropNotice = warnings.find(
    (w) => w.kind === 'orientation-mismatch' || w.kind === 'photo-cropped',
  )?.message;
  const others = warnings.filter(
    (w) => !['orientation-mismatch', 'photo-cropped', 'missing-photo'].includes(w.kind),
  );

  async function saveTitleToDiary(title: string) {
    // The diary's name on My diaries follows the cover title, once she has finished typing it.
    if (!title.trim() || title === diary?.title) return;
    try {
      await api(`/api/diaries/${id}`, { method: 'PATCH', body: { title } });
      await docs.loadDiary(id);
    } catch {
      // The cover itself is saved separately; the name on My diaries can catch up next time.
    }
  }

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>Front cover</h1>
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
              spread={{ right: cover }}
              onReport={(_side, r) =>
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
            <h2>Cover layout</h2>
            <div className="choice needs-edit" role="radiogroup" aria-label="Cover layout">
              {LAYOUTS.map((l) => (
                <label key={l.value}>
                  <input
                    type="radio"
                    name="cover-layout"
                    checked={layout === l.value}
                    onChange={() => set((s) => ({ ...s, cover: { ...s.cover, layout: l.value } }))}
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
            <h2>Words</h2>
            <div className="field">
              <label htmlFor="cover-title">Title</label>
              <input
                id="cover-title"
                type="text"
                className="needs-edit"
                value={doc.settings.title}
                onChange={(e) => {
                  // Read the value now: Reapply runs this edit again later, after the box may have changed.
                  const title = e.target.value;
                  set((s) => ({ ...s, title }));
                }}
                onBlur={(e) => void saveTitleToDiary(e.target.value)}
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="cover-subtitle">Under the title</label>
              <input
                id="cover-subtitle"
                type="text"
                className="needs-edit"
                value={doc.settings.subtitle ?? ''}
                placeholder="Optional, for example the year or your names"
                onChange={(e) => {
                  const subtitle = e.target.value || undefined;
                  set((s) => ({ ...s, subtitle }));
                }}
              />
            </div>
          </section>

          {layout !== 'title-only' && (
            <section className="panel">
              <h2>Cover photo</h2>
              <PhotoPanel
                photo={photo}
                loaded={!!meta}
                alt="The cover photo"
                what="the cover"
                compact
                notice={cropNotice}
                onChange={(next) => set((s) => ({ ...s, cover: { ...s.cover, photo: next } }))}
                onChoose={() => panels.open(LIBRARY_SHEET)}
                onRemove={() => set((s) => ({ ...s, cover: { ...s.cover, photo: undefined } }))}
              />
            </section>
          )}
        </div>
      </div>
      <Library
        pickFor="the cover"
        currentId={photo?.imageId}
        onPick={(p: LibraryPhoto) => {
          set((s) => ({ ...s, cover: { ...s.cover, photo: newPhotoPlacement(p.id) } }));
          panels.close(LIBRARY_SHEET);
        }}
      />
    </>
  );
}
