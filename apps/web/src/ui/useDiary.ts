import { useEffect, useMemo, useState } from 'react';
import { assembleDiaryDoc, type DiaryDoc } from '@photo-diary/renderer';
import { loadLibrary, photoStore } from '../api/assets.js';
import { session } from '../api/sessionStore.js';
import { docs, REFRESH_MS, type DiaryRow } from '../api/docs.js';
import { useVanilla } from './useStore.js';

export interface DiaryState {
  diary?: DiaryRow;
  doc?: DiaryDoc;
  status: 'loading' | 'ready' | 'missing' | 'failed';
}

/**
 * Opens a diary: reads its documents and the photo library's sizes, and keeps them fresh. Refreshes when the
 * window gets focus and every 60 s (DD-07); a page being typed into is never overwritten (see docs.ts).
 */
export function useDiary(id: string): DiaryState {
  const [status, setStatus] = useState<DiaryState['status']>('loading');
  const diary = useVanilla(docs.store, (s) => s.diaries[id]);
  const version = useVanilla(docs.store, (s) => s.version);
  const lists = useVanilla(docs.store, (s) => s.diaryLists[id]);
  const loggedIn = useVanilla(session, (s) => s.phase === 'in');

  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const d = await docs.loadDiary(id);
        if (!live) return;
        if (d) setStatus('ready');
        else setStatus((prev) => (prev === 'ready' ? prev : 'missing'));
      } catch {
        if (live) setStatus((prev) => (prev === 'ready' ? prev : 'failed'));
      }
    };
    void load();
    void loadLibrary().catch(() => undefined);
    const onFocus = () => void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    window.addEventListener('focus', onFocus);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [id, loggedIn]);

  const doc = useMemo(() => {
    if (!diary) return undefined;
    const map = new Map<string, unknown>();
    for (const e of Object.values(docs.store.getState().docs))
      if (e.data !== null) map.set(e.key, e.data);
    return assembleDiaryDoc(diary, map, lists);
    // `version` changes whenever any document's data does.
  }, [diary, version, lists]);

  // A photo another device added is not in this device's library list yet: read the list again so its size is known
  // (the crop and sharpness checks need it).
  useEffect(() => {
    if (!doc) return;
    const known = photoStore.getState().photos;
    if (referencedImageIds(doc).some((i) => !known[i])) void loadLibrary().catch(() => undefined);
  }, [doc]);

  return { diary, doc, status };
}

/** Every photo a diary points at: week photos, small photos in days, the cover and back, and birthday photos. */
export function referencedImageIds(doc: DiaryDoc): string[] {
  const out = new Set<string>();
  for (const w of Object.values(doc.weeks)) {
    if (w.photo) out.add(w.photo.imageId);
    for (const d of Object.values(w.days ?? {}))
      for (const s of d?.stickers ?? []) out.add(s.imageId);
  }
  for (const m of Object.values(doc.calendar?.months ?? {})) {
    if (m.photo) out.add(m.photo.imageId);
    for (const d of Object.values(m.days ?? {}))
      for (const s of d?.stickers ?? []) out.add(s.imageId);
  }
  if (doc.settings.cover.photo) out.add(doc.settings.cover.photo.imageId);
  if (doc.settings.back.photo) out.add(doc.settings.back.photo.imageId);
  for (const b of doc.birthdays) if (b.photo) out.add(b.photo.imageId);
  return [...out];
}
