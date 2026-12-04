import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  HEIC_MESSAGE,
  HeicNotSupportedError,
  MAX_INPUT_PIXELS,
  UnreadableImageError,
  ingestImage,
  ingestQueued,
  looksLikeHeic,
} from '../src/images/ingest.js';
import { makeOrientation6Jpeg, makeP3Jpeg, PATCHES } from '../src/images/fixtures.js';
import { ingestLimiter } from '../src/images/queue.js';

let tmp: string;
beforeAll(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'pd-ingest-'));
});

const exists = (p: string) =>
  fsp.access(p).then(
    () => true,
    () => false,
  );
const meta = (p: string) => sharp(p).metadata();

/** Pixel of a patch in the (1600×1200) fixtures, as 0–255 RGB. */
async function patchPixel(file: string, index: number, height: number): Promise<number[]> {
  const size = Math.round(height / 5);
  const x = 40 + index * (size + 20) + Math.round(size / 2);
  const y = height - size - 40 + Math.round(size / 2);
  const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [data[i]!, data[i + 1]!, data[i + 2]!];
}

/** A flat-colour photo with a profile and orientation tag: 50 MP of pixels, but cheap to make. */
async function bigJpeg(width: number, height: number, orientation?: number): Promise<Buffer> {
  let img = sharp({
    create: { width, height, channels: 3, background: { r: 120, g: 150, b: 90 } },
  }).withIccProfile('p3');
  if (orientation) img = img.withMetadata({ orientation });
  return img.jpeg({ quality: 80 }).toBuffer();
}

async function expectAllSizes(dir: string, width: number, height: number): Promise<void> {
  const print = await meta(path.join(dir, 'print.jpg'));
  expect({ w: print.width, h: print.height }).toEqual({ w: width, h: height });
  expect(Math.max(print.width!, print.height!)).toBeLessThanOrEqual(3000);
  expect(print.icc).toBeUndefined(); // sRGB, no embedded profile
  expect(print.orientation).toBeUndefined(); // baked in, not a tag
  expect(
    Math.max(
      (await meta(path.join(dir, 'preview.webp'))).width!,
      (await meta(path.join(dir, 'preview.webp'))).height!,
    ),
  ).toBeLessThanOrEqual(1200);
  expect(
    Math.max(
      (await meta(path.join(dir, 'thumb.webp'))).width!,
      (await meta(path.join(dir, 'thumb.webp'))).height!,
    ),
  ).toBeLessThanOrEqual(300);
  expect(await exists(path.join(dir, 'original.jpg'))).toBe(true);
}

describe('Display P3 → sRGB (DD-20)', () => {
  it('stores P3 pixel values that differ from sRGB, then converts them back', async () => {
    const p3 = await makeP3Jpeg();
    expect((await sharp(p3).metadata()).icc).toBeDefined();
    // keepIccProfile skips the conversion, so this reads the stored (P3) numbers.
    const { data, info } = await sharp(p3)
      .keepIccProfile()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const size = Math.round(1200 / 5);
    const o =
      ((1200 - size - 40 + Math.round(size / 2)) * info.width + 40 + Math.round(size / 2)) *
      info.channels;
    expect(
      Math.abs(data[o]! - PATCHES.red[0]) + Math.abs(data[o + 1]! - PATCHES.red[1]),
    ).toBeGreaterThan(15);

    await ingestImage(p3, path.join(tmp, 'p3'), 'jpg');
    const printed = path.join(tmp, 'p3', 'print.jpg');
    expect((await meta(printed)).icc).toBeUndefined();
    for (const [i, rgb] of Object.values(PATCHES).entries()) {
      const px = await patchPixel(printed, i, 1200);
      px.forEach((v, c) => expect(Math.abs(v - rgb[c]!)).toBeLessThanOrEqual(6));
    }
  });
  it('writes the four sizes within their limits', async () => {
    const dir = path.join(tmp, 'sizes');
    await ingestImage(await makeP3Jpeg(4000, 3000), dir, 'jpg');
    await expectAllSizes(dir, 3000, 2250);
    expect((await meta(path.join(dir, 'preview.webp'))).width).toBe(1200);
    expect((await meta(path.join(dir, 'thumb.webp'))).width).toBe(300);
  });
});

describe('EXIF rotation (orientation 6)', () => {
  it('stores the photo upright and reports the rotated size', async () => {
    const src = await makeOrientation6Jpeg();
    expect((await sharp(src).metadata()).orientation).toBe(6);
    const dir = path.join(tmp, 'rot');
    const res = await ingestImage(src, dir, 'jpg');
    expect(res).toMatchObject({ width: 1200, height: 1600 });
    await expectAllSizes(dir, 1200, 1600);
  });
});

describe('50 MP photos (Samsung 50 MP mode)', () => {
  it('a generated 8192 × 6144 (50.3 MP) photo, rotated and in Display P3, ingests upright in all four sizes', async () => {
    expect(8192 * 6144).toBeGreaterThanOrEqual(50_000_000);
    const dir = path.join(tmp, 'gen50');
    const res = await ingestImage(await bigJpeg(8192, 6144, 6), dir, 'jpg');
    expect(res).toMatchObject({
      width: 6144,
      height: 8192,
      input: { orientation: 6, hasIcc: true },
    });
    await expectAllSizes(dir, 2250, 3000);
  }, 60_000);
  it('the pixel limit is set on purpose, above 50 MP and so is 200 MP mode', () => {
    expect(MAX_INPUT_PIXELS).toBeGreaterThan(200_000_000);
    expect(MAX_INPUT_PIXELS).toBeLessThan(268_000_000); // sharp's own default
  });
  it('refuses something past the limit in plain English, and leaves nothing behind', async () => {
    const dir = path.join(tmp, 'huge');
    await expect(ingestImage(await bigJpeg(15000, 15000), dir, 'jpg')).rejects.toBeInstanceOf(
      UnreadableImageError,
    );
    expect(await exists(dir)).toBe(false);
  }, 60_000);

  const REAL = path.resolve(import.meta.dirname, '../../../fixtures/local/samsung-50mp.jpg');
  const real = fs.existsSync(REAL);
  if (!real)
    console.warn(
      'Skipping the real Samsung 50 MP photo test: fixtures/local/samsung-50mp.jpg is not here.',
    );
  it.skipIf(!real)(
    'a real Samsung 50 MP photo comes out upright, in sRGB, in all four sizes',
    async () => {
      const original = await fsp.readFile(REAL);
      const m = await sharp(original).metadata();
      expect(m.width! * m.height!).toBeGreaterThanOrEqual(49_900_000);
      const dir = path.join(tmp, 'samsung');
      const res = await ingestImage(original, dir, 'jpg');
      const upright = (m.orientation ?? 1) >= 5;
      expect(res.width).toBe(upright ? m.height : m.width);
      expect(res.height).toBe(upright ? m.width : m.height);
      const scale = 3000 / Math.max(res.width, res.height);
      await expectAllSizes(dir, Math.round(res.width * scale), Math.round(res.height * scale));
      // Same picture as an independent upright, sRGB reference (so it isn't sideways or upside down).
      const ref = await sharp(original)
        .rotate()
        .toColourspace('srgb')
        .resize({ width: 64, height: 64, fit: 'fill' })
        .raw()
        .toBuffer();
      const got = await sharp(path.join(dir, 'print.jpg'))
        .resize({ width: 64, height: 64, fit: 'fill' })
        .raw()
        .toBuffer();
      let diff = 0;
      for (let i = 0; i < ref.length; i++) diff += Math.abs(ref[i]! - got[i]!);
      expect(diff / ref.length).toBeLessThan(6);
    },
    120_000,
  );
});

describe('queued ingest', () => {
  it('processes photos through the queue and never more than two at once', async () => {
    const src = await makeP3Jpeg(1600, 1200);
    const before = ingestLimiter.peakInFlight;
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => ingestQueued(src, path.join(tmp, `q${i}`), 'jpg')),
    );
    expect(results).toHaveLength(6);
    expect(ingestLimiter.peakInFlight).toBeLessThanOrEqual(2);
    expect(ingestLimiter.peakInFlight).toBeGreaterThanOrEqual(Math.min(2, before + 1));
    expect(ingestLimiter.inFlight).toBe(0);
  });
});

/** The first bytes of a HEIF/AVIF file: a box size, "ftyp", a major brand, a version, compatible brands. */
function ftyp(major: string, ...compatible: string[]): Buffer {
  const brands = [major, ...compatible];
  const b = Buffer.alloc(16 + compatible.length * 4 + 64);
  b.writeUInt32BE(16 + compatible.length * 4, 0);
  b.write('ftyp', 4, 'latin1');
  b.write(major, 8, 'latin1');
  compatible.forEach((c, i) => b.write(c, 16 + i * 4, 'latin1'));
  void brands;
  return b;
}

describe('HEIC from a phone (rejected in the MVP)', () => {
  it('sharp reads AVIF but its bundled libheif has no HEVC, so HEIC is not decodable', () => {
    expect(sharp.format.heif.input.fileSuffix).toEqual(['.avif']);
  });
  it('recognises HEIC brands, and never AVIF', () => {
    expect(looksLikeHeic(ftyp('heic', 'mif1', 'heic'))).toBe(true);
    expect(looksLikeHeic(ftyp('heix'))).toBe(true);
    expect(looksLikeHeic(ftyp('mif1', 'miaf', 'MiHE'))).toBe(true);
    expect(looksLikeHeic(ftyp('msf1', 'hevc'))).toBe(true);
    expect(looksLikeHeic(ftyp('avif', 'mif1', 'miaf'))).toBe(false);
    expect(looksLikeHeic(ftyp('mif1', 'avif'))).toBe(false);
    expect(looksLikeHeic(ftyp('isom', 'mp41'))).toBe(false);
    expect(looksLikeHeic(Buffer.from('not a picture at all, just words'))).toBe(false);
    expect(looksLikeHeic(Buffer.alloc(4))).toBe(false);
  });
  it('gives the Samsung message for a HEIC file and leaves nothing behind', async () => {
    const dir = path.join(tmp, 'heic');
    const err = await ingestImage(ftyp('heic', 'mif1', 'heic'), dir, 'heic').catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(HeicNotSupportedError);
    expect(err).toBeInstanceOf(UnreadableImageError);
    expect((err as Error).message).toBe(HEIC_MESSAGE);
    expect((err as Error).message).toContain('Samsung');
    expect((err as Error).message).toContain("'HEIF pictures'");
    expect(await exists(dir)).toBe(false);
  });
  it('accepts an AVIF photo (sharp decodes it, so it is not rejected as HEIC)', async () => {
    const avif = await sharp({
      create: { width: 64, height: 48, channels: 3, background: { r: 200, g: 60, b: 60 } },
    })
      .avif({ quality: 50 })
      .toBuffer();
    expect(looksLikeHeic(avif)).toBe(false);
    const dir = path.join(tmp, 'avif');
    await ingestImage(avif, dir, 'avif');
    expect((await meta(path.join(dir, 'print.jpg'))).width).toBe(64);
  });
  it('a broken AVIF gets the general message, not the HEIC one', async () => {
    const err = await ingestImage(
      ftyp('avif', 'mif1', 'miaf'),
      path.join(tmp, 'badavif'),
      'avif',
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnreadableImageError);
    expect(err).not.toBeInstanceOf(HeicNotSupportedError);
  });
});

describe('corrupt photos', () => {
  it('leave nothing behind and give the plain-English error', async () => {
    const good = await makeP3Jpeg(400, 300);
    const dir = path.join(tmp, 'corrupt');
    const err = await ingestImage(good.subarray(0, 300), dir, 'jpg').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnreadableImageError);
    expect(err).not.toBeInstanceOf(HeicNotSupportedError);
    expect((err as Error).message).toBe(
      'This photo could not be read. Try saving it as a JPEG and adding it again.',
    );
    expect(await exists(dir)).toBe(false);
  });
  it('ignores an unsafe extension', async () => {
    const dir = path.join(tmp, 'ext');
    await ingestImage(await makeP3Jpeg(400, 300), dir, 'jpg/../../x');
    expect(await exists(path.join(dir, 'original.bin'))).toBe(true);
  });
});

describe('review fixes', () => {
  it('flattens transparency onto white, not black', async () => {
    const png = await sharp({
      create: { width: 200, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .composite([
        {
          input: await sharp({
            create: { width: 60, height: 60, channels: 3, background: '#cc3333' },
          })
            .png()
            .toBuffer(),
          left: 10,
          top: 20,
        },
      ])
      .png()
      .toBuffer();
    const dir = path.join(tmp, 'alpha');
    await ingestImage(png, dir, 'png');
    const { data, info } = await sharp(path.join(dir, 'print.jpg'))
      .raw()
      .toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) =>
      [0, 1, 2].map((c) => data[(y * info.width + x) * info.channels + c]!);
    expect(at(150, 50).every((v) => v >= 250)).toBe(true); // was transparent: now white
    expect(at(40, 50)[0]).toBeGreaterThan(150); // the red square is still red
    expect(at(40, 50)[1]).toBeLessThan(90);
    for (const f of ['preview.webp', 'thumb.webp']) {
      const px = await sharp(path.join(dir, f)).raw().toBuffer({ resolveWithObject: true });
      expect(
        px.data[
          (Math.floor(px.info.height / 2) * px.info.width + px.info.width - 3) * px.info.channels
        ],
      ).toBeGreaterThanOrEqual(245);
    }
  });
  it('a disk problem is not reported as an unreadable photo', async () => {
    const blocker = path.join(tmp, 'a-file-not-a-folder');
    await fsp.writeFile(blocker, 'x');
    const err = await ingestImage(
      await makeP3Jpeg(200, 150),
      path.join(blocker, 'photo'),
      'jpg',
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(UnreadableImageError);
    expect((err as NodeJS.ErrnoException).code).toBe('ENOTDIR');
  });
});
