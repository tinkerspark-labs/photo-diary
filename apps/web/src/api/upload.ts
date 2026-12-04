import { api } from './client.js';

/**
 * Photos go up a few at a time, in order, each with its own progress, so any number stays under the server's
 * limit of 50 per request, and a failed photo can be sent again on its own (owner's change 1).
 */
export const BATCH_SIZE = 5;

export interface UploadedPhoto {
  id: string;
  width: number;
  height: number;
  lowRes?: boolean;
}

export type UploadItem = {
  /** Stable within one upload run. */
  index: number;
  file: File;
  state: 'waiting' | 'sending' | 'done' | 'failed';
  photo?: UploadedPhoto;
  error?: string;
};

/** What the server answers for each file in a request. */
export type ServerResult = { name: string; error?: string } & Partial<UploadedPhoto>;
export type SendBatch = (files: File[]) => Promise<ServerResult[]>;

export const HEIC_MESSAGE =
  "This photo is in HEIC format, which the diary can't use yet. On a Samsung phone, turn off 'HEIF pictures' in the camera settings (or share the photo from Gallery as a JPEG), then add it again.";

/** Spots a HEIC/HEIF photo before it is sent: by its name or type, then by the brand in its first bytes. */
export async function looksHeic(file: File): Promise<boolean> {
  if (/\.(heic|heif)$/i.test(file.name) || /image\/(heic|heif)/i.test(file.type)) return true;
  try {
    const head = new Uint8Array(await file.slice(0, 32).arrayBuffer());
    const text = String.fromCharCode(...head.slice(4, 32));
    // mif1 and msf1 can also be AVIF stills, which the diary accepts: the server decides those.
    return /^ftyp(heic|heix|hevc|hevx)/.test(text);
  } catch {
    return false;
  }
}

/** The real thing: one multipart request. */
export const sendBatch: SendBatch = async (files) => {
  const form = new FormData();
  for (const f of files) form.append('file', f, f.name);
  const res = await api('/api/images', { method: 'POST', body: form });
  const body = (await res.json().catch(() => ({}))) as { results?: ServerResult[]; error?: string };
  if (!res.ok || !body.results)
    throw new Error(body.error ?? "The photos couldn't be added. Try again.");
  return body.results;
};

export interface UploadOptions {
  send?: SendBatch;
  batchSize?: number;
  /** Called after every change, with the whole list, so a screen can show "Photo 12 of 53". */
  onChange?: (items: UploadItem[]) => void;
}

export function createUploadItems(files: File[]): UploadItem[] {
  return files.map((file, index) => ({ index, file, state: 'waiting' }));
}

/**
 * Sends the items that are waiting or failed, about five at a time in order. A photo that fails (a HEIC file, an
 * unreadable file, or a whole request that couldn't be sent) is marked with a plain reason and the rest carry on.
 * Call it again with the same list to retry only the failed ones.
 */
export async function runUpload(items: UploadItem[], o: UploadOptions = {}): Promise<UploadItem[]> {
  const send = o.send ?? sendBatch;
  const size = o.batchSize ?? BATCH_SIZE;
  const list = items.map((i) =>
    i.state === 'failed' ? { ...i, state: 'waiting' as const, error: undefined } : i,
  );
  const emit = () => o.onChange?.(list.map((i) => ({ ...i })));
  const set = (i: UploadItem, patch: Partial<UploadItem>) => {
    Object.assign(i, patch);
    emit();
  };
  emit();

  // HEIC is turned away here without being sent (the server checks again).
  for (const item of list) {
    if (item.state === 'waiting' && (await looksHeic(item.file)))
      set(item, { state: 'failed', error: HEIC_MESSAGE });
  }

  const todo = list.filter((i) => i.state === 'waiting');
  for (let at = 0; at < todo.length; at += size) {
    const batch = todo.slice(at, at + size);
    for (const i of batch) set(i, { state: 'sending' });
    try {
      const results = await send(batch.map((i) => i.file));
      batch.forEach((item, n) => {
        const r = results[n];
        if (r && !r.error && r.id)
          set(item, {
            state: 'done',
            photo: { id: r.id, width: r.width ?? 0, height: r.height ?? 0, lowRes: r.lowRes },
          });
        else set(item, { state: 'failed', error: r?.error ?? "That photo couldn't be added." });
      });
    } catch (e) {
      for (const i of batch) set(i, { state: 'failed', error: (e as Error).message });
    }
  }
  return list;
}

export const summary = (items: UploadItem[]) => ({
  total: items.length,
  done: items.filter((i) => i.state === 'done').length,
  failed: items.filter((i) => i.state === 'failed').length,
  /** "Photo 12 of 53": the one being sent now, or the count finished. */
  position: Math.min(
    items.length,
    items.filter((i) => i.state === 'done' || i.state === 'failed').length + 1,
  ),
});
