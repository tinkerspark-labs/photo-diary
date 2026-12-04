import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { readTakenAt } from './exif.js';
import { ingestLimiter } from './queue.js';

export interface IngestResult {
  width: number; // after EXIF rotation
  height: number;
  /** What the input claimed, for reporting (orientation tag and ICC description). */
  /** When the photo was taken (the camera's own clock), or null. */
  takenAt: string | null;
  /** Everything stored for it: the original and the three sizes. */
  diskBytes: number;
  input: { format?: string; orientation?: number; space?: string; hasIcc: boolean };
}

export class UnreadableImageError extends Error {}

export const HEIC_MESSAGE =
  "This photo is in HEIC format, which the diary can't use yet. On a Samsung phone, turn off 'HEIF pictures' in the camera settings (or share the photo from Gallery as a JPEG), then add it again.";

/** A photo in a format sharp can't decode but we recognise: a plain-English message with what to do. */
export class HeicNotSupportedError extends UnreadableImageError {
  constructor() {
    super(HEIC_MESSAGE);
  }
}

/**
 * Photos up to 210 MP are accepted (Samsung's 200 MP mode included; the 50 MP mode is the one
 * tested). sharp's own default is 268 MP; setting it here makes the limit a decision.
 */
export const MAX_INPUT_PIXELS = 210_000_000;

const HEVC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs']);
const GENERIC_HEIF_BRANDS = new Set(['mif1', 'msf1']);
const AVIF_BRANDS = new Set(['avif', 'avis']);

/**
 * True when the bytes are a HEIF file that uses HEVC (what iPhones and some Samsung phones write).
 * Only asked after sharp has failed, so AVIF, which sharp reads, is never rejected.
 */
export function looksLikeHeic(buf: Buffer): boolean {
  if (buf.length < 16 || buf.toString('latin1', 4, 8) !== 'ftyp') return false;
  const size = Math.min(buf.readUInt32BE(0) || buf.length, buf.length, 256);
  const brands = [buf.toString('latin1', 8, 12)];
  for (let i = 16; i + 4 <= size; i += 4) brands.push(buf.toString('latin1', i, i + 4));
  if (brands.some((b) => AVIF_BRANDS.has(b))) return false;
  return brands.some((b) => HEVC_BRANDS.has(b) || GENERIC_HEIF_BRANDS.has(b));
}

const UNREADABLE_MESSAGE =
  'This photo could not be read. Try saving it as a JPEG and adding it again.';

/**
 * Stores the original plus print (≤3000 px, sRGB JPEG), preview (1200 px) and thumb (300 px)
 * (DD-20). sharp applies EXIF rotation with `.rotate()` and converts any embedded profile
 * (such as Display P3) to sRGB, then drops the profile because sRGB is the default.
 * The big original is decoded once; the smaller sizes come from the print size.
 * Prefer `ingestQueued`, which limits how many photos are processed at once.
 */
export async function ingestImage(
  buf: Buffer,
  dir: string,
  originalExt = 'bin',
): Promise<IngestResult> {
  if (!/^[a-z0-9]{1,5}$/i.test(originalExt)) originalExt = 'bin';
  const open = (input: Buffer) => sharp(input, { limitInputPixels: MAX_INPUT_PIXELS });
  const fail = () =>
    looksLikeHeic(buf) ? new HeicNotSupportedError() : new UnreadableImageError(UNREADABLE_MESSAGE);

  let meta: sharp.Metadata;
  try {
    meta = await open(buf).metadata();
  } catch {
    throw fail();
  }

  const fit = (n: number) =>
    ({ width: n, height: n, fit: 'inside', withoutEnlargement: true }) as const;
  let print: { data: Buffer; info: sharp.OutputInfo };
  let preview: Buffer;
  let thumb: Buffer;
  try {
    // Transparent areas (a PNG screenshot, say) become white, not sharp's default black.
    print = await open(buf)
      .rotate()
      .toColourspace('srgb')
      .flatten({ background: '#ffffff' })
      .resize(fit(3000))
      .jpeg({ quality: 90 })
      .toBuffer({ resolveWithObject: true });
    preview = await sharp(print.data).resize(fit(1200)).webp({ quality: 82 }).toBuffer();
    thumb = await sharp(print.data).resize(fit(300)).webp({ quality: 75 }).toBuffer();
  } catch {
    throw fail(); // the picture can't be decoded: the message is about the photo
  }
  try {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'print.jpg'), print.data);
    await fs.writeFile(path.join(dir, 'preview.webp'), preview);
    await fs.writeFile(path.join(dir, 'thumb.webp'), thumb);
    // The original is kept only once the photo is known to decode.
    await fs.writeFile(path.join(dir, `original.${originalExt}`), buf);
  } catch (e) {
    // A disk problem (full, read-only) is the server's fault, not the photo's, so it isn't
    // reported as "could not be read". Clean up and let the caller treat it as a server error.
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    throw e;
  }
  const printInfo = print.info;

  const rotated = (meta.orientation ?? 1) >= 5;
  return {
    width: rotated ? (meta.height ?? printInfo.width) : (meta.width ?? printInfo.width),
    height: rotated ? (meta.width ?? printInfo.height) : (meta.height ?? printInfo.height),
    takenAt: readTakenAt(meta.exif),
    diskBytes: buf.length + print.data.length + preview.length + thumb.length,
    input: {
      format: meta.format,
      orientation: meta.orientation,
      space: meta.space,
      hasIcc: !!meta.icc,
    },
  };
}

/** Ingests through the queue: at most two photos are processed at once, the rest wait in order. */
export function ingestQueued(buf: Buffer, dir: string, originalExt = 'bin'): Promise<IngestResult> {
  return ingestLimiter.run(() => ingestImage(buf, dir, originalExt));
}
