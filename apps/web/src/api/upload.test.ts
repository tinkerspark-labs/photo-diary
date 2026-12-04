import { describe, expect, it } from 'vitest';
import {
  BATCH_SIZE,
  HEIC_MESSAGE,
  createUploadItems,
  runUpload,
  summary,
  type SendBatch,
} from './upload.js';

const photo = (n: number) =>
  new File([new Uint8Array([0xff, 0xd8, n])], `IMG_${String(n).padStart(3, '0')}.jpg`, {
    type: 'image/jpeg',
  });
const photos = (n: number) => Array.from({ length: n }, (_, i) => photo(i + 1));

describe('uploading in batches (owner change 1)', () => {
  it('sends 53 photos in order, five at a time, never more than 50 per request', async () => {
    const batches: string[][] = [];
    const send: SendBatch = async (files) => {
      batches.push(files.map((f) => f.name));
      return files.map((f) => ({ name: f.name, id: `i_${f.name}`, width: 100, height: 100 }));
    };
    const items = await runUpload(createUploadItems(photos(53)), { send });
    expect(batches.map((b) => b.length)).toEqual([...Array(10).fill(BATCH_SIZE), 3]);
    expect(Math.max(...batches.map((b) => b.length))).toBeLessThan(50);
    expect(batches.flat()).toEqual(photos(53).map((f) => f.name)); // in order
    expect(items.every((i) => i.state === 'done')).toBe(true);
  });

  it('reports progress after every change', async () => {
    const seen: string[] = [];
    const send: SendBatch = async (files) =>
      files.map((f) => ({ name: f.name, id: 'i_x', width: 1, height: 1 }));
    await runUpload(createUploadItems(photos(7)), {
      send,
      onChange: (l) => seen.push(summary(l).done + '/' + summary(l).total),
    });
    expect(seen.at(0)).toBe('0/7');
    expect(seen.at(-1)).toBe('7/7');
  });

  it('marks one bad photo with its reason, carries on, and retries only the failed one', async () => {
    let sent: string[] = [];
    let attempts = 0; // the third photo is unreadable the first time only
    const send: SendBatch = async (files) => {
      sent.push(...files.map((f) => f.name));
      if (files.some((f) => f.name === 'IMG_003.jpg')) attempts++;
      return files.map((f) =>
        f.name === 'IMG_003.jpg' && attempts === 1
          ? { name: f.name, error: "That photo couldn't be read." }
          : { name: f.name, id: 'i_' + f.name, width: 1, height: 1 },
      );
    };
    let items = await runUpload(createUploadItems(photos(6)), { send });
    expect(items.filter((i) => i.state === 'failed').map((i) => i.file.name)).toEqual([
      'IMG_003.jpg',
    ]);
    expect(items[2]!.error).toMatch(/couldn't be read/);
    expect(summary(items)).toMatchObject({ done: 5, failed: 1 });
    sent = [];
    items = await runUpload(items, { send });
    expect(sent).toEqual(['IMG_003.jpg']); // only the failed one was sent again
    expect(items.every((i) => i.state === 'done')).toBe(true);
  });

  it('turns a HEIC photo away without sending it, with the Samsung message', async () => {
    const heic = new File([new Uint8Array(40)], 'IMG_9.HEIC', { type: '' });
    const sent: string[] = [];
    const send: SendBatch = async (files) => {
      sent.push(...files.map((f) => f.name));
      return files.map((f) => ({ name: f.name, id: 'i_1', width: 1, height: 1 }));
    };
    const items = await runUpload(createUploadItems([photo(1), heic]), { send });
    expect(sent).toEqual(['IMG_001.jpg']);
    expect(items[1]).toMatchObject({ state: 'failed', error: HEIC_MESSAGE });
  });

  it('spots HEIC by the brand in the file when the name is wrong', async () => {
    const bytes = new Uint8Array(32);
    bytes.set(new TextEncoder().encode('ftypheic'), 4);
    const items = await runUpload(createUploadItems([new File([bytes], 'photo.jpg')]), {
      send: async () => [],
    });
    expect(items[0]!.state).toBe('failed');
  });

  it('does not turn away a photo whose container could be an AVIF still (the server decides those)', async () => {
    const bytes = new Uint8Array(32);
    bytes.set(new TextEncoder().encode('ftypmif1'), 4);
    const sent: string[] = [];
    const items = await runUpload(createUploadItems([new File([bytes], 'photo.avif')]), {
      send: async (files) => (
        sent.push(...files.map((f) => f.name)),
        files.map((f) => ({ name: f.name, id: 'i_1', width: 1, height: 1 }))
      ),
    });
    expect(sent).toEqual(['photo.avif']);
    expect(items[0]!.state).toBe('done');
  });

  it('marks a whole batch failed when the request itself fails, and the next batch still goes', async () => {
    let n = 0;
    const send: SendBatch = async (files) => {
      if (++n === 1)
        throw new Error('The diary can’t be reached right now, so nothing was changed.');
      return files.map((f) => ({ name: f.name, id: 'i_' + f.name, width: 1, height: 1 }));
    };
    const items = await runUpload(createUploadItems(photos(8)), { send });
    expect(items.slice(0, 5).every((i) => i.state === 'failed')).toBe(true);
    expect(items.slice(5).every((i) => i.state === 'done')).toBe(true);
  });
});
