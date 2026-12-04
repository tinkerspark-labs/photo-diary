import { createStore } from 'zustand/vanilla';
import { api, ServerUnreachableError } from './client.js';
import { reachability } from './reachability.js';
import { session } from './sessionStore.js';
import type { DiaryRowForDoc } from '@photo-diary/renderer';

/**
 * The document store: every saved document (a week, the events, the settings, the birthdays...) lives here
 * with the revision it was read at (DD-03, DD-06).
 *
 * - An edit is a small function applied to the document. The document changes on screen straight away and is
 *   saved about 800 ms later with `If-Match: <rev>`.
 * - A stale save gets a 409. The copy is replaced with the server's, "Updated on another device" shows, and the
 *   edits that didn't go through are kept so **Reapply my change** can put them on the new copy. Nothing merges
 *   silently (G-08).
 * - Nothing is queued while the server is away: edits stay in memory and are sent again when it answers; nothing
 *   is kept on the device (DD-05).
 * - Pending edits are sent when the page is hidden or she moves on, so typing is never lost.
 */
export const SAVE_DELAY_MS = 800;
/** Browsers refuse a keepalive request with a body over 64 KB, so a bigger one is sent the ordinary way. */
export const KEEPALIVE_LIMIT = 60_000;
export const REFRESH_MS = 60_000;

export interface Edit {
  /** Pure: returns the new document and leaves the old one alone. `current` is null for a document never saved. */
  apply(current: unknown): unknown;
}

export type DocStatus = 'clean' | 'dirty' | 'saving' | 'error';

export interface DocEntry {
  key: string;
  rev: number;
  data: unknown;
  status: DocStatus;
  /** Edits made and not yet saved, in order. */
  edits: Edit[];
  /** A plain-English reason the last save failed. */
  error?: string;
  /** Set after a 409: the server's copy replaced ours, and these are the edits that didn't go through. */
  conflict?: { mine: Edit[]; theirsRev: number };
}

export interface DiaryRow extends DiaryRowForDoc {
  status: 'active' | 'archived' | 'deleted';
  /** What the signed-in person may do with this diary: "view" means look and export only. */
  role?: 'owner' | 'edit' | 'view';
  ownerName?: string | null;
}

export interface DocsState {
  docs: Record<string, DocEntry>;
  diaries: Record<string, DiaryRow>;
  /** Per diary: how far its documents have been read (the server's change counter). */
  seqs: Record<string, number>;
  /** Goes up whenever any document's data changes, so a preview knows to redraw. */
  version: number;
  /** Per diary: which birthday and school-calendar lists it shows, and what each is called. */
  diaryLists: Record<string, DiaryLists>;
}

export interface ListInfo {
  id: string;
  kind: 'birthdays' | 'schools';
  name: string;
  ownerName: string | null;
  /** Whether this person may change what is in the list. */
  canEdit: boolean;
}
export interface DiaryLists {
  birthdays: string[];
  schools: string[];
  info: ListInfo[];
}

export interface DocStoreDeps {
  fetchFn?: typeof fetch;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

interface Waiting {
  /** Delay before this document is saved. */
  timer?: unknown;
}

/** The rows the server sends with a diary's documents. */
interface DocsResponse {
  diary: DiaryRow;
  docs: { key: string; rev: number; data: unknown; seq: number }[];
  seq: number;
  lists?: { birthdays: string[]; schools: string[] };
  listInfo?: ListInfo[];
}

const sameRow = (a: DiaryRow | undefined, b: DiaryRow) =>
  !!a && JSON.stringify(a) === JSON.stringify(b);

export function createDocStore(deps: DocStoreDeps = {}) {
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  const store = createStore<DocsState>(() => ({
    docs: {},
    diaries: {},
    seqs: {},
    version: 0,
    diaryLists: {},
  }));
  const waiting = new Map<string, Waiting>();
  /** The save that is in flight for each document, so a flush can wait for it. */
  const inflight = new Map<string, Promise<void>>();

  const entryOf = (key: string): DocEntry =>
    store.getState().docs[key] ?? { key, rev: 0, data: null, status: 'clean', edits: [] };

  function put(entry: DocEntry, dataChanged: boolean) {
    store.setState((s) => ({
      docs: { ...s.docs, [entry.key]: entry },
      version: dataChanged ? s.version + 1 : s.version,
    }));
  }

  function schedule(key: string, ms: number) {
    const w = waiting.get(key) ?? {};
    if (w.timer !== undefined) clearTimer(w.timer);
    w.timer = setTimer(() => {
      w.timer = undefined;
      void save(key);
    }, ms);
    waiting.set(key, w);
  }

  function cancelTimer(key: string) {
    const w = waiting.get(key);
    if (w?.timer !== undefined) clearTimer(w.timer);
    if (w) w.timer = undefined;
  }

  /** Makes a change to a document. It shows at once and is saved shortly after. */
  function edit(key: string, apply: Edit['apply']) {
    // Read-only while the server can't be reached (DD-05, G-08): a change made now would only be held back and
    // sent later. What she typed before it went away is kept and sent when it is back.
    if (!reachability.getState().reachable) return;
    const e = entryOf(key);
    const next: DocEntry = {
      ...e,
      data: apply(e.data),
      edits: [...e.edits, { apply }],
      // A save in flight keeps going; this edit goes in the next one.
      status: e.status === 'saving' ? 'saving' : 'dirty',
      error: undefined,
    };
    put(next, true);
    if (e.status !== 'saving') schedule(key, SAVE_DELAY_MS);
  }

  /** Saves one document now. Returns when the server has answered (or it failed). */
  function save(key: string, o: { keepalive?: boolean } = {}): Promise<void> {
    const running = inflight.get(key);
    if (running) return running;
    const p = doSave(key, o).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  async function doSave(key: string, o: { keepalive?: boolean } = {}): Promise<void> {
    cancelTimer(key);
    const start = entryOf(key);
    if (start.status === 'saving' || start.edits.length === 0) return;
    const sent = start.edits.length;
    put({ ...start, status: 'saving', error: undefined }, false);
    const body = JSON.stringify({ data: start.data });
    const headers: Record<string, string> = { 'If-Match': String(start.rev) };
    let res: Response;
    try {
      res = await api(`/api/docs/${encodeURIComponent(key)}`, {
        method: 'PUT',
        body: { data: start.data },
        headers,
        fetchFn: deps.fetchFn,
        keepalive: !!o.keepalive && new TextEncoder().encode(body).length <= KEEPALIVE_LIMIT,
      });
    } catch (e) {
      // The server can't be reached: keep the edits and try again when it answers.
      const now = entryOf(key);
      put(
        {
          ...now,
          status: 'error',
          error:
            e instanceof ServerUnreachableError
              ? 'Not saved yet. Your changes are kept until the diary can be reached.'
              : 'Not saved. Try again.',
        },
        false,
      );
      return;
    }
    try {
      // Read the answer first, and only then look at the document: anything she typed while the answer was being
      // read must still be there when it is put back (a copy taken earlier would lose it).
      const answer = (await res.json().catch(() => ({}))) as {
        rev?: number;
        error?: string;
        current?: { rev: number; data: unknown };
      };
      const now = entryOf(key);
      if (res.ok) {
        const rev = answer.rev ?? now.rev;
        const left = now.edits.slice(sent);
        put(
          { ...now, rev, edits: left, status: left.length ? 'dirty' : 'clean', error: undefined },
          false,
        );
        if (left.length) schedule(key, 0);
        return;
      }
      if (res.status === 409) {
        // The server's copy can be missing altogether (another device restored an older backup): revision 0.
        const body409 = { current: answer.current ?? { rev: 0, data: null } };
        // The server's copy wins on screen; the edits that didn't go through wait for "Reapply my change".
        put(
          {
            ...now,
            rev: body409.current.rev,
            data: body409.current.data,
            edits: [],
            status: 'clean',
            error: undefined,
            conflict: { mine: now.edits, theirsRev: body409.current.rev },
          },
          true,
        );
        return;
      }
      if (res.status === 401) {
        // The login shows over the top; the edits are kept and sent after she logs in (see below).
        put({ ...now, status: 'error', error: 'Log in again to save your changes.' }, false);
        return;
      }
      put({ ...now, status: 'error', error: answer.error ?? 'Not saved. Try again.' }, false);
    } catch {
      // Whatever went wrong reading the answer, the document must not stay "saving" for ever.
      put({ ...entryOf(key), status: 'error', error: 'Not saved. Try again.' }, false);
    }
  }

  /**
   * Sends every document that has unsaved edits, waiting for saves that are already on their way and for
   * edits made meanwhile, and says whether everything is now saved. Used when the page is hidden (`keepalive`,
   * where waiting isn't possible) and before she moves on, and before an export, which must not be made from
   * an older copy of the diary.
   */
  async function flush(o: { keepalive?: boolean } = {}): Promise<boolean> {
    for (let round = 0; round < 6; round++) {
      const all = Object.values(store.getState().docs);
      const pending = all.filter((d) => d.edits.length > 0 || d.status === 'saving');
      if (pending.length === 0) return true;
      await Promise.all(pending.map((d) => save(d.key, o)));
      if (o.keepalive) return true; // the page is going away: send once and leave
    }
    return Object.values(store.getState().docs).every(
      (d) => d.edits.length === 0 && d.status !== 'saving',
    );
  }

  /** Puts her edits back on the server's newer copy after a 409. */
  function reapply(key: string) {
    const e = entryOf(key);
    if (!e.conflict) return;
    let data = e.data;
    for (const m of e.conflict.mine) data = m.apply(data);
    put({ ...e, data, edits: e.conflict.mine, status: 'dirty', conflict: undefined }, true);
    schedule(key, 0);
  }

  function dismissConflict(key: string) {
    const e = entryOf(key);
    if (e.conflict) put({ ...e, conflict: undefined }, false);
  }

  /** Tries again after a failed save. */
  function retry(key: string) {
    const e = entryOf(key);
    if (e.edits.length) void save(key);
  }

  /**
   * Reads a diary's documents. The first call reads them all; later calls read what changed (`since`). A
   * document with edits that haven't gone through isn't overwritten: its 409 comes when it saves.
   */
  async function loadDiary(diaryId: string, again = false): Promise<DiaryRow | undefined> {
    const since = store.getState().seqs[diaryId] ?? 0;
    const res = await api(`/api/diaries/${diaryId}/docs?since=${since}`, { fetchFn: deps.fetchFn });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`The diary couldn't be loaded (${res.status}).`);
    const body = (await res.json()) as DocsResponse;
    // The server's counter went down (a backup was restored, or a restore was undone, on another device): what
    // this device has read up to means nothing now, so read everything again.
    if (since > 0 && body.seq < since && !again) {
      store.setState((s) => ({ seqs: { ...s.seqs, [diaryId]: 0 } }));
      return loadDiary(diaryId, true);
    }
    // A list newly ticked on this diary has a document older than what this device has read, so the changes since
    // then don't include it: read everything again once.
    const nowLists = body.lists
      ? { birthdays: body.lists.birthdays, schools: body.lists.schools, info: body.listInfo ?? [] }
      : undefined;
    const before = store.getState().diaryLists[diaryId];
    const listsChanged =
      !!nowLists &&
      !!before &&
      JSON.stringify([before.birthdays, before.schools]) !==
        JSON.stringify([nowLists.birthdays, nowLists.schools]);
    store.setState((s) => {
      const docs = { ...s.docs };
      let changed = false;
      for (const d of body.docs) {
        const mine = docs[d.key];
        if (mine && (mine.edits.length > 0 || mine.status === 'saving' || mine.conflict)) continue;
        if (mine && mine.rev === d.rev) continue;
        docs[d.key] = { key: d.key, rev: d.rev, data: d.data, status: 'clean', edits: [] };
        changed = true;
      }
      return {
        docs,
        diaries: {
          ...s.diaries,
          [diaryId]: sameRow(s.diaries[diaryId], body.diary) ? s.diaries[diaryId]! : body.diary,
        },
        seqs: { ...s.seqs, [diaryId]: Math.max(body.seq, s.seqs[diaryId] ?? 0) },
        // The same object when nothing changed, so previews don't redraw on every refresh.
        diaryLists: nowLists
          ? {
              ...s.diaryLists,
              [diaryId]:
                s.diaryLists[diaryId] &&
                JSON.stringify(s.diaryLists[diaryId]) === JSON.stringify(nowLists)
                  ? s.diaryLists[diaryId]!
                  : nowLists,
            }
          : s.diaryLists,
        version: changed || listsChanged ? s.version + 1 : s.version,
      };
    });
    if (listsChanged && !again) {
      store.setState((s) => ({ seqs: { ...s.seqs, [diaryId]: 0 } }));
      return loadDiary(diaryId, true);
    }
    return body.diary;
  }

  /**
   * Brings an earlier version of one document back as a NEW revision (DD-23, G-11), so the restore can itself be
   * undone. What she typed is saved first, so it is in the history too. Says what happened in plain terms.
   */
  async function restore(
    key: string,
    rev: number,
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    // Send what she has typed first (and anything typed while that goes), so it is in the history too.
    for (let i = 0; i < 4 && entryOf(key).edits.length > 0; i++) await save(key);
    const e = entryOf(key);
    if (e.edits.length > 0 || e.status === 'error')
      return {
        ok: false,
        message: 'Your latest changes haven’t saved yet, so nothing was changed.',
      };
    let res: Response;
    try {
      res = await api(`/api/docs/${encodeURIComponent(key)}/restore`, {
        method: 'POST',
        body: { rev, baseRev: e.rev },
        fetchFn: deps.fetchFn,
      });
    } catch (err) {
      return {
        ok: false,
        message:
          err instanceof ServerUnreachableError
            ? err.message
            : 'That version couldn’t be brought back. Try again.',
      };
    }
    const answer = (await res.json().catch(() => ({}))) as {
      rev?: number;
      error?: string;
      current?: { rev: number; data: unknown };
    };
    if (res.status === 409) {
      const cur = answer.current ?? { rev: 0, data: null };
      put({ key, rev: cur.rev, data: cur.data, status: 'clean', edits: [] }, true);
      return {
        ok: false,
        message:
          'This was changed on another device a moment ago. Look at it again, then try once more.',
      };
    }
    if (!res.ok || answer.rev === undefined)
      return { ok: false, message: answer.error ?? 'That version couldn’t be brought back.' };
    const v = await api(`/api/docs/${encodeURIComponent(key)}/history/${answer.rev}`, {
      fetchFn: deps.fetchFn,
    });
    if (!v.ok) return { ok: false, message: 'It was brought back; reload the page to see it.' };
    const body = (await v.json()) as { data: unknown };
    // She may have kept typing while the answers came back: those edits go on top of the restored version and are
    // saved, rather than being dropped.
    const now = entryOf(key);
    let data = body.data;
    for (const e of now.edits) data = e.apply(data);
    put(
      {
        key,
        rev: answer.rev,
        data,
        status: now.edits.length ? 'dirty' : 'clean',
        edits: now.edits,
      },
      true,
    );
    if (now.edits.length) schedule(key, SAVE_DELAY_MS);
    return { ok: true };
  }

  /** Forgets a diary's read position and documents (for example after a restore replaced everything). */
  function reset() {
    for (const w of waiting.values()) if (w.timer !== undefined) clearTimer(w.timer);
    waiting.clear();
    store.setState({ docs: {}, diaries: {}, seqs: {}, version: 0, diaryLists: {} });
  }

  /**
   * Wires the store to the page: save on hide and on leaving, and send what is waiting again after the login
   * or the connection comes back. Returns a function that undoes it.
   */
  function attach(
    win: Pick<Window, 'addEventListener' | 'removeEventListener'> & {
      document?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
    } = window,
  ): () => void {
    const onHide = () => {
      void flush({ keepalive: true });
    };
    const onVisibility = () => {
      if (win.document?.visibilityState === 'hidden') onHide();
    };
    win.addEventListener('pagehide', onHide);
    win.document?.addEventListener('visibilitychange', onVisibility);
    const unsubSession = session.subscribe((s, prev) => {
      if (s.phase === 'in' && prev.phase !== 'in') void flush();
    });
    const unsubReach = reachability.subscribe((s, prev) => {
      if (s.reachable && !prev.reachable) void flush();
    });
    return () => {
      win.removeEventListener('pagehide', onHide);
      win.document?.removeEventListener('visibilitychange', onVisibility);
      unsubSession();
      unsubReach();
    };
  }

  return {
    store,
    edit,
    save,
    flush,
    reapply,
    dismissConflict,
    retry,
    restore,
    loadDiary,
    reset,
    attach,
  };
}

/** The one store the app uses. */
export const docs = createDocStore();

/** How the save indicator reads, across everything that is open. */
export type SaveSummary = 'saved' | 'saving' | 'failed';
export function summarise(s: DocsState): SaveSummary {
  const all = Object.values(s.docs);
  if (all.some((d) => d.status === 'error')) return 'failed';
  if (all.some((d) => d.status === 'dirty' || d.status === 'saving')) return 'saving';
  return 'saved';
}
