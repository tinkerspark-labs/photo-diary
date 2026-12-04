import { createCanvas } from '@napi-rs/canvas';
import sharp from 'sharp';

/** sRGB colours painted into the fixtures; tests check they survive the P3 → sRGB round trip. */
export const PATCHES = {
  red: [220, 30, 30],
  green: [30, 180, 60],
  blue: [30, 60, 220],
  skin: [224, 172, 140],
} as const;

function paint(width: number, height: number): Buffer {
  const c = createCanvas(width, height);
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, width, height);
  g.addColorStop(0, '#9bd0e8');
  g.addColorStop(1, '#f2e2b8');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);
  const size = Math.round(height / 5);
  Object.values(PATCHES).forEach((rgb, i) => {
    ctx.fillStyle = `rgb(${rgb.join(',')})`;
    ctx.fillRect(40 + i * (size + 20), height - size - 40, size, size);
  });
  // An asymmetric "F" so a wrong rotation is obvious by eye.
  ctx.fillStyle = '#222';
  ctx.font = `bold ${Math.round(height / 2)}px sans-serif`;
  ctx.fillText('F', width / 2 - height / 8, height / 2 + height / 6);
  return c.toBuffer('image/png');
}

/** A Display P3 JPEG, as an iPhone writes it: pixel values are P3 and an ICC profile is embedded. */
export async function makeP3Jpeg(width = 1600, height = 1200): Promise<Buffer> {
  // Painted as sRGB, converted into P3 numbers, tagged with the built-in P3 profile.
  return sharp(paint(width, height)).withIccProfile('p3').jpeg({ quality: 92 }).toBuffer();
}

/** Stored landscape, with EXIF orientation 6, so a viewer shows it portrait (rotated 90° clockwise). */
export async function makeOrientation6Jpeg(width = 1600, height = 1200): Promise<Buffer> {
  return sharp(paint(width, height))
    .withIccProfile('srgb')
    .withMetadata({ orientation: 6 })
    .jpeg({ quality: 90 })
    .toBuffer();
}
