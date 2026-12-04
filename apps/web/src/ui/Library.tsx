import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadLibrary, photoUrl, rememberPhotos, type LibraryPhoto } from '../api/assets.js';
import { api } from '../api/client.js';
import { loadGallery } from '../api/galleryApi.js';
import { createUploadItems, runUpload, summary, type UploadItem } from '../api/upload.js';
import { panels } from '../api/panelsInstance.js';
import { Sheet } from './Sheet.js';
import { useVanilla } from './useStore.js';

export const LIBRARY_SHEET = 'library';

/**
 * The photo library: every photo she has added, newest first. Adding photos sends them a few at a time with
 * progress for each, and a photo that failed can be sent again on its own. "Unused" shows photos no page uses.
 */
export function Library({
  pickFor,
  onPick,
  currentId,
}: {
  /** What the photo is for ("Week 12"); when set the sheet is choosing a photo. */
  pickFor?: string;
  onPick?: (photo: LibraryPhoto) => void;
  currentId?: string;
}) {
  const [photos, setPhotos] = useState<LibraryPhoto[]>();
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'all' | 'unused'>('all');
  // Photos other people have shared with her can be used in her own diary; they can't be removed from here.
  const [whose, setWhose] = useState<'mine' | 'shared'>('mine');
  const [sharedCount, setSharedCount] = useState(0);
  const [selected, setSelected] = useState<string>();
  const [items, setItems] = useState<UploadItem[]>([]);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const itemsRef = useRef<UploadItem[]>([]);

  const refresh = useCallback(async () => {
    try {
      if (whose === 'shared') {
        const all: LibraryPhoto[] = [];
        for (let offset: number | null = 0, guard = 0; offset !== null && guard < 50; guard++) {
          const r = await loadGallery({ scope: 'shared', offset });
          if (!r.ok) throw new Error(r.message);
          all.push(...r.items.map((i) => ({ ...i, megapixels: (i.width * i.height) / 1e6 })));
          offset = r.next;
        }
        rememberPhotos(all);
        setPhotos(all);
      } else {
        setPhotos(await loadLibrary());
      }
      // Only offer the "Shared with me" choice when there is something in it.
      const sh = await loadGallery({ scope: 'shared' });
      if (sh.ok) setSharedCount(sh.total);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [whose]);
  // Read the list again whenever the panel is opened, so "used" and "unused" are up to date.
  const open = useVanilla(panels.store, (s) => s.open.includes(LIBRARY_SHEET));
  useEffect(() => {
    if (open) void refresh();
  }, [refresh, open]);

  // Leaving mid-upload asks first.
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

  async function start(list: UploadItem[]) {
    setBusy(true);
    itemsRef.current = list;
    const done = await runUpload(list, {
      onChange: (l) => {
        setItems(l);
        const fresh = l
          .filter((i) => i.state === 'done' && i.photo)
          .map((i) => i.photo!)
          .map((p): LibraryPhoto => ({
            id: p.id,
            originalName: '',
            width: p.width,
            height: p.height,
            megapixels: (p.width * p.height) / 1e6,
            bytes: 0,
            createdAt: new Date().toISOString(),
            usedBy: 0,
          }));
        if (fresh.length) rememberPhotos(fresh);
      },
    });
    itemsRef.current = done;
    setBusy(false);
    await refresh();
  }

  const shown = useMemo(
    () => (photos ?? []).filter((p) => filter === 'all' || p.usedBy === 0),
    [photos, filter],
  );
  const sel = photos?.find((p) => p.id === selected);
  const failed = items.filter((i) => i.state === 'failed');
  const s = summary(items);

  async function removeSelected() {
    if (!sel) return;
    const res = await api(`/api/images/${sel.id}`, { method: 'DELETE' }).catch(() => undefined);
    if (res?.ok) {
      setSelected(undefined);
      await refresh();
    } else if (res?.status === 409) {
      const b = (await res.json()) as { error?: string };
      setError(b.error ?? 'This photo is used on a page, so it can’t be removed.');
    } else setError("The photo couldn't be removed. Try again.");
  }

  const footer = pickFor ? (
    <>
      <button
        type="button"
        className="btn btn--primary"
        disabled={!sel}
        onClick={() => sel && onPick?.(sel)}
      >
        {sel ? `Use for ${pickFor}` : 'Choose a photo'}
      </button>
      {sel && sel.usedBy === 0 && whose === 'mine' && (
        <button type="button" className="btn btn--danger" onClick={() => void removeSelected()}>
          Remove
        </button>
      )}
    </>
  ) : sel && sel.usedBy === 0 && whose === 'mine' ? (
    <button type="button" className="btn btn--danger" onClick={() => void removeSelected()}>
      Remove this photo
    </button>
  ) : undefined;

  return (
    <Sheet id={LIBRARY_SHEET} title={pickFor ? `Photo for ${pickFor}` : 'Photos'} footer={footer}>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        className="visually-hidden"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) void start(createUploadItems(files));
        }}
        aria-label="Choose photos to add"
      />
      <div className="row" style={{ marginBottom: '1rem' }}>
        {whose === 'mine' && (
          <button
            type="button"
            className="btn btn--primary needs-edit"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            Add photos
          </button>
        )}
        {(sharedCount > 0 || whose === 'shared') && (
          <div className="choice" role="radiogroup" aria-label="Whose photos">
            {(['mine', 'shared'] as const).map((w) => (
              <label key={w}>
                <input
                  type="radio"
                  name="photo-whose"
                  checked={whose === w}
                  onChange={() => {
                    setSelected(undefined);
                    setPhotos(undefined);
                    setWhose(w);
                  }}
                />
                {w === 'mine' ? 'Mine' : 'Shared with me'}
              </label>
            ))}
          </div>
        )}
        <div className="choice" role="radiogroup" aria-label="Which photos to show">
          {(['all', 'unused'] as const).map((f) => (
            <label key={f}>
              <input
                type="radio"
                name="photo-filter"
                checked={filter === f}
                onChange={() => setFilter(f)}
              />
              {f === 'all' ? 'All' : 'Unused'}
            </label>
          ))}
        </div>
      </div>

      {items.length > 0 && (
        <div className="notice notice--info" role="status">
          <div style={{ width: '100%' }}>
            <p>
              {busy
                ? `Adding photo ${s.position} of ${s.total}…`
                : `${s.done} of ${s.total} added${s.failed ? `, ${s.failed} didn’t work` : ''}.`}
            </p>
            {failed.length > 0 && (
              <>
                <ul className="progress-list">
                  {failed.map((i) => (
                    <li key={i.index} data-state="failed">
                      {i.file.name}: {i.error}
                    </li>
                  ))}
                </ul>
                {!busy && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void start(itemsRef.current)}
                  >
                    Try the {failed.length === 1 ? 'one' : failed.length} that didn’t work again
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {photos === undefined && !error && <p>Loading your photos…</p>}
      {photos && shown.length === 0 && (
        <p>
          {filter === 'unused'
            ? 'Every photo is on a page.'
            : whose === 'shared'
              ? 'Nobody has shared a photo with you yet.'
              : 'No photos yet. Tap Add photos to choose some from this device.'}
        </p>
      )}
      <ul className="photos">
        {shown.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              className="photo"
              aria-pressed={selected === p.id || (!selected && currentId === p.id)}
              aria-label={`${p.originalName || 'Photo'}${p.usedBy ? `, used on ${p.usedBy} ${p.usedBy === 1 ? 'page' : 'pages'}` : ', not used yet'}`}
              style={{ backgroundImage: `url(${photoUrl(p.id, 'thumb')})` }}
              onClick={() => setSelected(p.id)}
            >
              {p.usedBy > 0 && <span className="photo__used">Used</span>}
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
