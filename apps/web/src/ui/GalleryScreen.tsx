import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { photoUrl } from '../api/assets.js';
import {
  addToAlbum,
  binPhotos,
  bytesWords,
  dayWords,
  deleteAlbum,
  downloadUrl,
  loadAlbums,
  loadGallery,
  loadPhotoShares,
  loadStorage,
  makeAlbum,
  MAX_AT_ONCE,
  removeFromAlbum,
  renameAlbum,
  restorePhoto,
  sharePhoto,
  unsharePhoto,
  whereUsed,
  type AlbumRow,
  type GalleryPhoto,
  type PersonRow,
  type Place,
  type ShareKind,
} from '../api/galleryApi.js';
import { people as loadPeople, type Person } from '../api/sharingApi.js';
import { createUploadItems, runUpload, summary, type UploadItem } from '../api/upload.js';
import { panels } from '../api/panelsInstance.js';
import { ConfirmButton } from './ConfirmButton.js';
import { Sheet } from './Sheet.js';
import { hrefOf, navigate } from './useRoute.js';

type Tab = 'mine' | 'shared' | 'albums' | 'bin';
const TABS: [Tab, string][] = [
  ['mine', 'My photos'],
  ['shared', 'Shared with me'],
  ['albums', 'Albums'],
  ['bin', 'Recently deleted'],
];
const PHOTO_SHEET = 'gallery-photo';
const ALBUM_PICK_SHEET = 'gallery-album-pick';

/**
 * My gallery (accounts phase 3): the photos this person added, in albums if they like, with search, sorting by the
 * day taken, adding many at once, choosing several to delete or download, where each is used, and sharing a photo or an
 * album with someone.
 */
export function GalleryScreen({ album }: { album?: string }) {
  const [tab, setTab] = useState<Tab>('mine');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'uploaded' | 'taken'>('uploaded');
  const [unused, setUnused] = useState(false);
  const [photos, setPhotos] = useState<GalleryPhoto[]>();
  const [total, setTotal] = useState(0);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [open, setOpen] = useState<GalleryPhoto>();
  const [albums, setAlbums] = useState<AlbumRow[]>([]);
  const [storage, setStorage] = useState<{ usedBytes: number; limitBytes: number | null }>();
  const [items, setItems] = useState<UploadItem[]>([]);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLParagraphElement>(null);
  // Only the newest request may change the list, so a slow answer for an earlier tab or search can't overwrite it.
  const latest = useRef(0);
  const itemsRef = useRef<UploadItem[]>([]);
  const looking = tab === 'mine' || tab === 'shared' || tab === 'bin' || !!album;
  const thisAlbum = albums.find((a) => a.id === album);

  const refreshAlbums = useCallback(async () => {
    const r = await loadAlbums();
    if (r.ok) setAlbums(r.albums);
  }, []);
  const refreshStorage = useCallback(async () => {
    const r = await loadStorage();
    if (r.ok) setStorage({ usedBytes: r.usedBytes, limitBytes: r.limitBytes });
  }, []);

  const load = useCallback(
    async (offset = 0) => {
      if (!looking) return;
      const mine = ++latest.current;
      const r = await loadGallery({
        scope: tab === 'shared' ? 'shared' : 'mine',
        q,
        sort,
        unused: unused && tab === 'mine',
        album,
        bin: tab === 'bin' && !album,
        offset,
      });
      if (mine !== latest.current) return;
      if (!r.ok) return setError(r.message);
      setError('');
      setPhotos((old) => (offset ? [...(old ?? []), ...r.items] : r.items));
      setTotal(r.total);
      setNext(r.next);
    },
    [looking, tab, q, sort, unused, album],
  );

  // Search waits a moment after the last key, so it doesn't ask the server for every letter.
  useEffect(() => {
    const t = setTimeout(() => void load(0), q ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, q]);
  useEffect(() => {
    void refreshAlbums();
    void refreshStorage();
  }, [refreshAlbums, refreshStorage]);
  useEffect(() => setPicked([]), [tab, album, q, unused]);
  useEffect(() => {
    setPhotos(undefined);
  }, [tab, album]);
  // The buttons that did the work disappear, so keyboard focus moves to what happened.
  useEffect(() => {
    if (note) noteRef.current?.focus();
  }, [note]);

  // Leaving while photos are still going up asks first.
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

  async function start(list: UploadItem[]) {
    setBusy(true);
    itemsRef.current = list;
    const done = await runUpload(list, { onChange: setItems });
    // Photos added while looking at an album go into it.
    const ids = done.filter((i) => i.state === 'done' && i.photo).map((i) => i.photo!.id);
    if (album && ids.length) await addToAlbum(album, ids);
    itemsRef.current = done;
    setBusy(false);
    await Promise.all([load(0), refreshStorage(), refreshAlbums()]);
  }

  const toggle = (id: string) =>
    setPicked((p) =>
      p.includes(id) ? p.filter((x) => x !== id) : p.length >= MAX_AT_ONCE ? p : [...p, id],
    );

  async function binPicked() {
    setNote('');
    const r = await binPhotos(picked);
    if (!r.ok) return setError(r.message);
    const kept = r.results.filter((x) => !x.ok).length;
    const gone = r.results.length - kept;
    setNote(
      kept
        ? `${gone} moved to Recently deleted. ${kept} ${kept === 1 ? 'is' : 'are'} on a diary page, so ${kept === 1 ? 'it was' : 'they were'} left. Open a photo to see where it is used.`
        : `${gone} moved to Recently deleted. They can be brought back for 30 days.`,
    );
    setPicked([]);
    await Promise.all([load(0), refreshAlbums()]);
  }

  async function bringBack(ids: string[]) {
    for (const id of ids) await restorePhoto(id);
    setPicked([]);
    await Promise.all([load(0), refreshStorage()]);
  }

  async function createAlbumFrom(name: string, ids: string[]) {
    const r = await makeAlbum(name, ids);
    if (!r.ok) return setError(r.message);
    panels.close(ALBUM_PICK_SHEET);
    setPicked([]);
    setNote(
      `Made the album “${r.name}”${r.added ? ` with ${r.added} ${r.added === 1 ? 'photo' : 'photos'}` : ''}.`,
    );
    await refreshAlbums();
  }
  async function putInAlbum(id: string, ids: string[]) {
    const r = await addToAlbum(id, ids);
    if (!r.ok) return setError(r.message);
    panels.close(ALBUM_PICK_SHEET);
    setPicked([]);
    setNote(`Added ${r.added} to the album.`);
    await Promise.all([load(0), refreshAlbums()]);
  }
  async function takeOutOfAlbum() {
    if (!album) return;
    const r = await removeFromAlbum(album, picked);
    if (!r.ok) return setError(r.message);
    setPicked([]);
    setNote('Taken out of the album. The photos are still in My photos.');
    await Promise.all([load(0), refreshAlbums()]);
  }

  const s = summary(items);
  const failed = items.filter((i) => i.state === 'failed');
  const ownPhotos = tab === 'mine' || (!!album && !!thisAlbum?.mine);
  const title = album ? (thisAlbum?.name ?? 'Album') : 'My gallery';

  return (
    <div className="gallery">
      <h1>{title}</h1>
      {album && (
        <p>
          <a href={hrefOf({ name: 'gallery' })} onClick={() => setTab('albums')}>
            ← All albums
          </a>
          {thisAlbum && !thisAlbum.mine && <> · Shared by {thisAlbum.ownerName}</>}
        </p>
      )}
      {storage && (
        <p className="hint" role="status">
          {storage.limitBytes
            ? `Using ${bytesWords(storage.usedBytes)} of your ${bytesWords(storage.limitBytes)}.`
            : `Using ${bytesWords(storage.usedBytes)}.`}
        </p>
      )}

      {!album && (
        <div className="g-tabs" role="group" aria-label="Gallery">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              className="g-tab"
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {ownPhotos && (
        <div className="row" style={{ margin: '1rem 0' }}>
          <input
            ref={input}
            type="file"
            accept="image/*"
            multiple
            className="visually-hidden"
            aria-label="Choose photos to add"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = '';
              if (files.length) void start(createUploadItems(files));
            }}
          />
          <button
            type="button"
            className="btn btn--primary needs-edit"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            Add photos
          </button>
        </div>
      )}

      {items.length > 0 && (
        <div className="notice notice--info" role="status">
          <div style={{ width: '100%' }}>
            <p>
              {busy
                ? `Adding photo ${s.position} of ${s.total}…`
                : `${s.done} of ${s.total} added${s.failed ? `, ${s.failed} didn’t work` : ''}.`}
            </p>
            {s.total > 0 && (
              <progress
                max={s.total}
                value={s.done + s.failed}
                aria-label="Photos added so far"
                style={{ width: '100%' }}
              />
            )}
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
      {note && (
        <p className="notice notice--info" role="status" tabIndex={-1} ref={noteRef}>
          {note}
        </p>
      )}

      {tab === 'albums' && !album ? (
        <Albums albums={albums} onMake={(name) => createAlbumFrom(name, [])} />
      ) : (
        <>
          <div className="gallery__tools">
            <div className="field">
              <label htmlFor="g-search">Search</label>
              <input
                id="g-search"
                type="search"
                value={q}
                placeholder="A name, or a date such as 2026-11"
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="g-sort">Order</label>
              <select
                id="g-sort"
                value={sort}
                onChange={(e) => setSort(e.target.value as 'uploaded' | 'taken')}
              >
                <option value="uploaded">Newest added first</option>
                <option value="taken">Newest taken first</option>
              </select>
            </div>
            {tab === 'mine' && !album && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={unused}
                  onChange={(e) => setUnused(e.target.checked)}
                />{' '}
                Not on a page yet
              </label>
            )}
          </div>

          {picked.length > 0 && (
            <div className="gallery__bar" role="region" aria-label="Chosen photos">
              <strong role="status">{picked.length} chosen</strong>
              {tab === 'bin' ? (
                <button type="button" className="btn" onClick={() => void bringBack(picked)}>
                  Bring back
                </button>
              ) : (
                <>
                  <ConfirmButton
                    className="btn btn--danger needs-edit"
                    confirm="Tap again to delete"
                    onConfirm={() => void binPicked()}
                  >
                    Delete
                  </ConfirmButton>
                  <a className="btn" href={downloadUrl(picked)} download>
                    Download
                  </a>
                  <button
                    type="button"
                    className="btn needs-edit"
                    onClick={() => panels.open(ALBUM_PICK_SHEET)}
                  >
                    Put in an album
                  </button>
                  {album && ownPhotos && (
                    <button
                      type="button"
                      className="btn needs-edit"
                      onClick={() => void takeOutOfAlbum()}
                    >
                      Take out of this album
                    </button>
                  )}
                </>
              )}
              <button type="button" className="btn btn--quiet" onClick={() => setPicked([])}>
                Clear
              </button>
            </div>
          )}
          {picked.length >= MAX_AT_ONCE && (
            <p className="hint">That’s the most you can choose at once ({MAX_AT_ONCE}).</p>
          )}

          {photos === undefined && !error && <p>Loading your photos…</p>}
          {photos && photos.length === 0 && (
            <p>
              {tab === 'shared'
                ? 'Nobody has shared a photo or album with you yet.'
                : tab === 'bin'
                  ? 'Nothing has been deleted lately.'
                  : q || unused
                    ? 'No photos match.'
                    : album
                      ? 'This album has no photos yet. Choose photos in My photos, then tap Put in an album.'
                      : 'No photos yet. Tap Add photos to choose some from this device.'}
            </p>
          )}
          {photos && photos.length > 0 && (
            <p className="hint" role="status">
              {total} {total === 1 ? 'photo' : 'photos'}
            </p>
          )}
          <ul className="photos photos--gallery">
            {(photos ?? []).map((p) => {
              const on = picked.includes(p.id);
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    className="photo"
                    aria-label={`${p.originalName || 'Photo'}${p.usedBy ? ', on a page' : ''}. Open`}
                    style={{ backgroundImage: `url(${photoUrl(p.id, 'thumb')})` }}
                    onClick={() => {
                      setOpen(p);
                      panels.open(PHOTO_SHEET);
                    }}
                  >
                    {p.usedBy > 0 && <span className="photo__used">On a page</span>}
                  </button>
                  {tab !== 'shared' && (
                    <button
                      type="button"
                      className="photo__pick"
                      aria-pressed={on}
                      aria-label={`Choose ${p.originalName || 'photo'}`}
                      onClick={() => toggle(p.id)}
                    >
                      {on ? '✓' : ''}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {next !== null && (
            <button type="button" className="btn" onClick={() => void load(next)}>
              Show more
            </button>
          )}
          {album && thisAlbum?.mine && (
            <AlbumTools
              album={thisAlbum}
              onChanged={refreshAlbums}
              onDeleted={() => navigate({ name: 'gallery' })}
            />
          )}
        </>
      )}

      <PhotoSheet photo={open} mine={tab !== 'shared' && !(album && !thisAlbum?.mine)} />
      <AlbumPicker
        albums={albums.filter((a) => a.mine)}
        count={picked.length}
        onPick={(id) => void putInAlbum(id, picked)}
        onMake={(name) => void createAlbumFrom(name, picked)}
      />
    </div>
  );
}

function Albums({ albums, onMake }: { albums: AlbumRow[]; onMake: (name: string) => void }) {
  const [name, setName] = useState('');
  const mine = albums.filter((a) => a.mine);
  const theirs = albums.filter((a) => !a.mine);
  const tile = (a: AlbumRow) => (
    <li key={a.id}>
      <a className="album" href={hrefOf({ name: 'gallery', album: a.id })}>
        <span
          className="album__cover"
          style={
            a.coverId ? { backgroundImage: `url(${photoUrl(a.coverId, 'thumb')})` } : undefined
          }
        />
        <strong>{a.name}</strong>
        <span className="hint">
          {a.count} {a.count === 1 ? 'photo' : 'photos'}
          {!a.mine && ` · ${a.ownerName}’s`}
        </span>
      </a>
    </li>
  );
  return (
    <>
      <form
        className="row"
        style={{ margin: '1rem 0' }}
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) {
            onMake(name.trim());
            setName('');
          }
        }}
      >
        <div className="field">
          <label htmlFor="new-album">New album</label>
          <input
            id="new-album"
            value={name}
            maxLength={60}
            placeholder="For example, Summer 2026"
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn--primary needs-edit" disabled={!name.trim()}>
          Make album
        </button>
      </form>
      {albums.length === 0 && (
        <p>No albums yet. An album is a way to group photos. A photo can be in several.</p>
      )}
      {mine.length > 0 && <ul className="albums">{mine.map(tile)}</ul>}
      {theirs.length > 0 && (
        <>
          <h2>Shared with me</h2>
          <ul className="albums">{theirs.map(tile)}</ul>
        </>
      )}
    </>
  );
}

function AlbumPicker({
  albums,
  count,
  onPick,
  onMake,
}: {
  albums: AlbumRow[];
  count: number;
  onPick: (id: string) => void;
  onMake: (name: string) => void;
}) {
  const [name, setName] = useState('');
  return (
    <Sheet
      id={ALBUM_PICK_SHEET}
      title={`Put ${count} ${count === 1 ? 'photo' : 'photos'} in an album`}
    >
      {albums.length > 0 && (
        <ul className="rows">
          {albums.map((a) => (
            <li key={a.id} className="rows__item">
              <span>
                <strong>{a.name}</strong> <span className="hint">{a.count} photos</span>
              </span>
              <button type="button" className="btn" onClick={() => onPick(a.id)}>
                Put them here
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onMake(name.trim());
        }}
      >
        <div className="field">
          <label htmlFor="pick-new-album">Or make a new album</label>
          <input
            id="pick-new-album"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn--primary" disabled={!name.trim()}>
          Make it and put them in
        </button>
      </form>
    </Sheet>
  );
}

function AlbumTools({
  album,
  onChanged,
  onDeleted,
}: {
  album: AlbumRow;
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const [name, setName] = useState(album.name);
  const [error, setError] = useState('');
  useEffect(() => setName(album.name), [album.name]);
  return (
    <section aria-labelledby="album-tools" style={{ marginTop: '2rem' }}>
      <h2 id="album-tools">This album</h2>
      <form
        className="row"
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await renameAlbum(album.id, name);
          if (r.ok) {
            setError('');
            onChanged();
          } else setError(r.message);
        }}
      >
        <div className="field">
          <label htmlFor="album-name">Album name</label>
          <input
            id="album-name"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <button type="submit" className="btn" disabled={!name.trim() || name === album.name}>
          Rename
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <ShareWith kind="albums" id={album.id} what="this album" />
      <p>
        <ConfirmButton
          className="btn btn--danger"
          confirm="Tap again to delete the album"
          onConfirm={async () => {
            const r = await deleteAlbum(album.id);
            if (r.ok) onDeleted();
            else setError(r.message);
          }}
        >
          Delete this album
        </ConfirmButton>{' '}
        <span className="hint">The photos in it stay in My photos.</span>
      </p>
    </section>
  );
}

/** Who a photo or album is shared with, and adding or stopping. */
function ShareWith({ kind, id, what }: { kind: ShareKind; id: string; what: string }) {
  const [rows, setRows] = useState<PersonRow[]>([]);
  const [everyone, setEveryone] = useState<Person[]>([]);
  const [who, setWho] = useState('');
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    const [s, p] = await Promise.all([loadPhotoShares(kind, id), loadPeople()]);
    if (s.ok) setRows(s.shares);
    else setError(s.message);
    if (p.ok) setEveryone(p.people);
  }, [kind, id]);
  useEffect(() => void reload(), [reload]);
  const free = everyone.filter((p) => !rows.some((r) => r.accountId === p.id));
  return (
    <section aria-label={`Sharing ${what}`}>
      <h3>Share {what}</h3>
      <p className="hint">
        Someone you share with can look at it and use it in their own diary. It stays yours.
      </p>
      {rows.length === 0 && <p>Not shared with anyone.</p>}
      <ul className="rows">
        {rows.map((r) => (
          <li key={r.accountId} className="rows__item">
            <strong>{r.name}</strong>
            <button
              type="button"
              className="btn btn--quiet"
              onClick={async () => {
                const x = await unsharePhoto(kind, id, r.accountId);
                if (x.ok) void reload();
                else setError(x.message);
              }}
            >
              Stop sharing
            </button>
          </li>
        ))}
      </ul>
      {free.length > 0 && (
        <div className="row">
          <div className="field">
            <label htmlFor={`share-${kind}-${id}`}>Share with</label>
            <select id={`share-${kind}-${id}`} value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">Choose a person…</option>
              {free.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="btn"
            disabled={!who}
            onClick={async () => {
              const x = await sharePhoto(kind, id, who);
              if (x.ok) {
                setWho('');
                void reload();
              } else setError(x.message);
            }}
          >
            Share
          </button>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function PhotoSheet({ photo, mine }: { photo?: GalleryPhoto; mine: boolean }) {
  const [where, setWhere] = useState<{ places: Place[]; hidden: number }>();
  useEffect(() => {
    setWhere(undefined);
    if (!photo) return;
    void whereUsed(photo.id).then((r) => r.ok && setWhere({ places: r.places, hidden: r.hidden }));
  }, [photo]);
  const links = useMemo(
    () =>
      (where?.places ?? []).map((p) => {
        const week = /^Week (\d+)$/.exec(p.what);
        return {
          ...p,
          href: p.diaryId
            ? week
              ? hrefOf({ name: 'week', id: p.diaryId, week: Number(week[1]) })
              : hrefOf({ name: 'diary', id: p.diaryId })
            : undefined,
        };
      }),
    [where],
  );
  return (
    <Sheet id={PHOTO_SHEET} title={photo?.originalName || 'Photo'}>
      {photo && (
        <>
          <img
            className="gallery__big"
            src={photoUrl(photo.id, 'preview')}
            alt={photo.originalName || 'The photo'}
          />
          <dl className="facts">
            <dt>{photo.takenAt ? 'Taken' : 'Added'}</dt>
            <dd>{dayWords(photo.takenAt ?? photo.createdAt)}</dd>
            <dt>Size</dt>
            <dd>
              {photo.width} × {photo.height} pixels
            </dd>
            {photo.ownerName && !mine && (
              <>
                <dt>Shared by</dt>
                <dd>{photo.ownerName}</dd>
              </>
            )}
            {photo.albums.length > 0 && (
              <>
                <dt>In albums</dt>
                <dd>{photo.albums.join(', ')}</dd>
              </>
            )}
          </dl>
          <h3>Where it is used</h3>
          {!where && <p>Checking…</p>}
          {where && links.length === 0 && where.hidden === 0 && <p>It isn’t on any page yet.</p>}
          <ul>
            {links.map((l, i) => (
              <li key={i}>
                {l.href ? (
                  <a href={l.href} onClick={() => panels.close(PHOTO_SHEET)}>
                    {l.title || 'Diary'} {l.year}: {l.what}
                  </a>
                ) : (
                  l.what
                )}
              </li>
            ))}
            {where && where.hidden > 0 && (
              <li>
                {where.hidden} {where.hidden === 1 ? 'page' : 'pages'} in other people’s diaries
              </li>
            )}
          </ul>
          {mine && <ShareWith kind="images" id={photo.id} what="this photo" />}
          {mine && (
            <p>
              <a className="btn" href={`/api/gallery/download?ids=${photo.id}`} download>
                Download the original
              </a>
            </p>
          )}
        </>
      )}
    </Sheet>
  );
}
