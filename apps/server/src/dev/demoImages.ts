import { createCanvas } from '@napi-rs/canvas';
import { DEMO_PHOTO_IDS, DEMO_STICKER_ID } from '@photo-diary/renderer';

/**
 * Generated pictures for the demo diary: soft landscapes in a mix of portrait and landscape
 * shapes, plus a star sticker with a transparent background. No real photos are involved.
 */
// Big enough that a full page is well over 200 dpi, so the demo shows no resolution warnings.
const SHAPES: [number, number][] = [
  [3600, 2400],
  [2400, 3600],
  [3600, 2400],
  [2700, 3600],
  [3600, 2700],
  [3000, 3000],
];
const SKIES = [
  ['#8fc1e3', '#f6e7c8'],
  ['#f0b27a', '#fbe8d0'],
  ['#9bb5d6', '#e9eef7'],
  ['#c9a0dc', '#f9e4f0'],
  ['#7fc8a9', '#eaf6e5'],
  ['#e8a0a0', '#fdf0e0'],
];

function scene(i: number): Buffer {
  const [w, h] = SHAPES[i % SHAPES.length]!;
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  const [top, bottom] = SKIES[i % SKIES.length]!;
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, top!);
  g.addColorStop(0.62, bottom!);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath();
  ctx.arc(w * (0.2 + 0.12 * (i % 4)), h * 0.2, h * 0.07, 0, Math.PI * 2);
  ctx.fill();
  const hills = ['#6f9a72', '#4f7a58', '#365f46'];
  hills.forEach((col, k) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += w / 40) {
      ctx.lineTo(x, h * (0.62 + k * 0.1) + Math.sin((x / w) * (3 + k + i)) * h * 0.05);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
  });
  // A simple "F" shaped flag so rotation and cropping are easy to judge by eye.
  ctx.fillStyle = '#222';
  ctx.fillRect(w * 0.7, h * 0.4, w * 0.012, h * 0.22);
  ctx.fillStyle = '#d94a38';
  ctx.fillRect(w * 0.712, h * 0.4, w * 0.07, h * 0.05);
  return c.toBuffer('image/jpeg', 88);
}

function sticker(): Buffer {
  const c = createCanvas(400, 400);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f2b632';
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 190 : 85;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    ctx.lineTo(200 + Math.cos(a) * r, 205 + Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#b8801b';
  ctx.stroke();
  return c.toBuffer('image/png');
}

const cache = new Map<string, Buffer>();

/** Bytes for a demo image id (the same bytes every time, and stand-ins for print/preview alike). */
export async function demoImageBytes(id: string): Promise<Buffer> {
  let b = cache.get(id);
  if (!b) {
    if (id === DEMO_STICKER_ID) b = sticker();
    else {
      const i = DEMO_PHOTO_IDS.indexOf(id);
      if (i < 0) throw new Error(`There is no demo image called "${id}".`);
      b = scene(i);
    }
    cache.set(id, b);
  }
  return b;
}
