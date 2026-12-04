import { arch, circle, ellipse, line, petals, poly, rays, rect, regular, star } from './shapes.js';
import type { BuiltinSticker, StickerLayer as L } from './types.js';

/** Six arms, each with two small branches. */
function snowflake(): string {
  let d = rays(50, 50, 0, 44, 6);
  for (let i = 0; i < 6; i++) {
    const a = ((-90 + i * 60) * Math.PI) / 180;
    for (const r of [24, 34]) {
      const bx = 50 + r * Math.cos(a);
      const by = 50 + r * Math.sin(a);
      for (const s of [-1, 1]) {
        const t = a + (s * 50 * Math.PI) / 180;
        d += `M${bx.toFixed(1)} ${by.toFixed(1)}L${(bx + 9 * Math.cos(t)).toFixed(1)} ${(by + 9 * Math.sin(t)).toFixed(1)}`;
      }
    }
  }
  return d;
}

/**
 * The built-in stickers : original vector drawings, written here as shapes on a 100 x 100
 * grid. None copies a known character, brand or artwork (G-22). Colours are in `own`/`edge`; when a sticker is
 * tinted, only its tones matter (see types.ts).
 */
const RED = '#d9503f';
const ORANGE = '#ee8a2b';
const YELLOW = '#f4c13a';
const GREEN = '#4d9d5c';
const DKGREEN = '#2f7a49';
const BLUE = '#3f7fcf';
const SKY = '#9ccbf0';
const PURPLE = '#8a5fc4';
const PINK = '#f2a0b8';
const BROWN = '#8a5a3b';
const TAN = '#e8c58f';
const GREY = '#7d8995';
const CREAM = '#fbf3df';
const SKIN = '#f3c9a5';
const DARK = '#33393f';
const WHITE = '#ffffff';

const main = (d: string, own: string, extra: Partial<L> = {}): L => ({
  d,
  tone: 'main',
  own,
  ...extra,
});
const detail = (d: string, own: string, extra: Partial<L> = {}): L => ({
  d,
  tone: 'detail',
  own,
  ...extra,
});
const stroke = (d: string, edge: string, w: number, tone: L['tone'] = 'main'): L => ({
  d,
  tone,
  edge,
  w,
});

const S = (
  id: string,
  name: string,
  category: BuiltinSticker['category'],
  words: string,
  layers: L[],
  rotate?: number,
): BuiltinSticker => ({ id, name, category, words, layers, ...(rotate ? { rotate } : {}) });

export const BUILTIN_STICKERS: BuiltinSticker[] = [
  // ---- celebrations
  S('cake', 'Cake', 'celebrations', 'birthday party candles', [
    main(rect(8, 84, 84, 8, 4), GREY),
    main(rect(15, 56, 70, 30, 4), TAN),
    detail(rect(15, 72, 70, 4), WHITE),
    main(rect(15, 46, 70, 16, 7), PINK),
    main(rect(33, 26, 7, 22, 2), BLUE),
    main(rect(46, 26, 7, 22, 2), BLUE),
    main(rect(60, 26, 7, 22, 2), BLUE),
    main(ellipse(36.5, 20, 4, 6.5), YELLOW),
    main(ellipse(49.5, 20, 4, 6.5), YELLOW),
    main(ellipse(63.5, 20, 4, 6.5), YELLOW),
  ]),
  S('balloon', 'Balloon', 'celebrations', 'birthday party', [
    stroke('M50 80q-7 6 0 11q7 5 0 9', GREY, 2.2),
    main(ellipse(50, 40, 26, 33), RED),
    main(poly(50, 72, 43, 82, 57, 82), RED),
    stroke('M34 28q4-9 13-10', WHITE, 3.5, 'detail'),
  ]),
  S('gift', 'Gift', 'celebrations', 'present birthday christmas', [
    main(rect(14, 44, 72, 46, 3), RED),
    main(rect(9, 33, 82, 16, 3), ORANGE),
    detail(rect(44, 33, 12, 57), YELLOW),
    main('M50 33Q22 8 24 24Q26 34 50 33Z', ORANGE),
    main('M50 33Q78 8 76 24Q74 34 50 33Z', ORANGE),
  ]),
  S('party-hat', 'Party hat', 'celebrations', 'birthday party', [
    main(poly(50, 12, 82, 88, 18, 88), PURPLE),
    stroke(line(33, 60, 67, 60), YELLOW, 5, 'detail'),
    main(rect(15, 86, 70, 7, 3.5), PINK),
    main(circle(50, 11, 7), YELLOW),
  ]),
  // ---- family and home
  S('house', 'House', 'family', 'home', [
    main(rect(68, 16, 10, 24), BROWN),
    main(rect(20, 45, 60, 43), CREAM, { edge: GREY, w: 2 }),
    main(poly(8, 50, 50, 12, 92, 50), RED),
    detail(rect(42, 62, 16, 26), BROWN),
    detail(rect(26, 56, 12, 12), SKY),
    detail(rect(62, 56, 12, 12), SKY),
  ]),
  S('heart', 'Heart', 'family', 'love', [
    main('M50 90C8 58 4 30 25 19C38 13 48 21 50 30C52 21 62 13 75 19C96 30 92 58 50 90Z', RED),
    stroke('M24 32q4-9 13-10', WHITE, 4, 'detail'),
  ]),
  S('baby', 'Baby', 'family', 'newborn child face', [
    main(circle(16, 56, 7), SKIN),
    main(circle(84, 56, 7), SKIN),
    main(circle(50, 54, 33), SKIN),
    main('M50 22q-12-12 2-15q11 2 2 13', BROWN),
    detail(circle(39, 52, 3.4), DARK),
    detail(circle(61, 52, 3.4), DARK),
    detail(circle(30, 64, 5), PINK),
    detail(circle(70, 64, 5), PINK),
    stroke('M43 66q7 7 14 0', DARK, 3, 'detail'),
  ]),
  S('pram', 'Pram', 'family', 'baby pushchair stroller', [
    main('M56 52V22A31 31 0 0 1 87 52Z', PINK),
    main('M12 52H88Q88 80 60 80H40Q12 80 12 52Z', BLUE),
    stroke(line(12, 52, 6, 28, 16, 28), GREY, 5),
    main(circle(30, 86, 9), DARK),
    main(circle(70, 86, 9), DARK),
    detail(circle(30, 86, 3.5), WHITE),
    detail(circle(70, 86, 3.5), WHITE),
  ]),
  // ---- school and work
  S('school-bag', 'School bag', 'school', 'backpack', [
    stroke('M38 32Q38 14 50 14Q62 14 62 32', DARK, 6),
    main(rect(22, 30, 56, 60, 10), BLUE),
    detail('M22 44H78V54Q50 66 22 54Z', '#2c5fa3'),
    detail(rect(32, 68, 36, 16, 4), '#2c5fa3'),
    detail(rect(46, 70, 8, 5, 2), YELLOW),
  ]),
  S(
    'pencil',
    'Pencil',
    'school',
    'draw write',
    [
      main(rect(4, 38, 10, 24, 4), PINK),
      main(rect(13, 38, 7, 24), GREY),
      main(rect(20, 38, 52, 24), YELLOW),
      stroke(line(20, 50, 72, 50), '#e0a82a', 2.5, 'detail'),
      main(poly(72, 38, 94, 50, 72, 62), TAN),
      detail(poly(87, 46.5, 94, 50, 87, 53.5), DARK),
    ],
    -40,
  ),
  S('briefcase', 'Briefcase', 'school', 'work job', [
    stroke('M36 36V24Q36 18 42 18H58Q64 18 64 24V36', DARK, 6),
    main(rect(10, 34, 80, 52, 7), BROWN),
    stroke(line(10, 56, 90, 56), '#6d4529', 3, 'detail'),
    detail(rect(43, 50, 14, 12, 3), YELLOW),
  ]),
  S('book', 'Book', 'school', 'read story library', [
    main('M8 24Q28 14 48 26V86Q28 76 8 86Z', BLUE),
    main('M92 24Q72 14 52 26V86Q72 76 92 86Z', '#5b97dc'),
    stroke('M16 40Q28 36 40 42M16 54Q28 50 40 56M16 68Q28 64 40 70', WHITE, 2.6, 'detail'),
    stroke('M60 42Q72 36 84 40M60 56Q72 50 84 54M60 70Q72 64 84 68', WHITE, 2.6, 'detail'),
  ]),
  // ---- health
  S('tooth', 'Tooth', 'health', 'dentist', [
    main(
      'M30 14C14 14 10 30 16 48C20 62 22 86 32 86C42 86 40 64 50 64C60 64 58 86 68 86C78 86 80 62 84 48C90 30 86 14 70 14C60 14 56 20 50 20C44 20 40 14 30 14Z',
      '#fbf7ee',
      { edge: GREY, w: 3 },
    ),
    stroke('M27 30q2-7 9-8', '#c9d2dc', 3.2, 'detail'),
  ]),
  S('stethoscope', 'Stethoscope', 'health', 'doctor nurse check-up', [
    stroke('M30 14V40Q30 62 50 62Q70 62 70 40V14', GREY, 5),
    stroke('M50 62V74Q50 86 62 86', GREY, 5),
    main(circle(30, 12, 4.5), DARK),
    main(circle(70, 12, 4.5), DARK),
    main(circle(72, 82, 11), BLUE),
    detail(circle(72, 82, 4.5), WHITE),
  ]),
  // ---- travel
  S(
    'plane',
    'Plane',
    'travel',
    'flight holiday aeroplane airplane',
    [
      main(
        'M92 50L60 57L45 90L36 90L46 58L22 58L13 70L6 70L13 50L6 30L13 30L22 42L46 42L36 10L45 10L60 43Z',
        BLUE,
      ),
      detail(circle(76, 50, 2.4), WHITE),
    ],
    -32,
  ),
  S('car', 'Car', 'travel', 'drive trip road', [
    main(
      'M8 62V53Q8 46 15 45L28 43L38 26Q40 22 46 22H64Q70 22 73 27L82 44L88 46Q94 48 94 54V64Q94 68 90 68H12Q8 68 8 64Z',
      RED,
    ),
    detail('M40 43L47 29H58V43Z', SKY),
    detail('M62 43V29H67L77 43Z', SKY),
    detail(circle(28, 68, 14), WHITE),
    detail(circle(74, 68, 14), WHITE),
    main(circle(28, 69, 10), DARK),
    main(circle(74, 69, 10), DARK),
    detail(circle(28, 69, 4), GREY),
    detail(circle(74, 69, 4), GREY),
  ]),
  S(
    'beach-umbrella',
    'Beach umbrella',
    'travel',
    'summer sun beach holiday',
    [
      main(ellipse(50, 93, 36, 5), TAN),
      stroke('M50 48V92', BROWN, 4.5),
      main('M8 50A42 38 0 0 1 92 50Z', RED),
      stroke('M50 12L28 50M50 12L72 50M50 12V50', WHITE, 3.5, 'detail'),
    ],
    14,
  ),
  S('tent', 'Tent', 'travel', 'camping holiday', [
    stroke('M50 16V4', GREY, 3),
    main(poly(50, 5, 64, 9, 50, 14), RED),
    main(poly(50, 16, 94, 86, 6, 86), GREEN),
    detail(poly(50, 44, 67, 86, 33, 86), DKGREEN),
    stroke('M2 89H98', BROWN, 3.5),
  ]),
  // ---- weather and nature
  S('sun', 'Sun', 'nature', 'sunny summer weather hot', [
    stroke(rays(50, 50, 29, 44, 8), ORANGE, 5.5),
    main(circle(50, 50, 22), YELLOW),
  ]),
  S('cloud', 'Cloud', 'nature', 'weather cloudy', [
    main(circle(32, 58, 18), '#a9cdec'),
    main(circle(54, 44, 22), '#a9cdec'),
    main(circle(76, 58, 16), '#a9cdec'),
    main(rect(18, 56, 64, 20, 10), '#a9cdec'),
  ]),
  S('umbrella', 'Umbrella', 'nature', 'rain weather wet', [
    stroke('M50 50V80Q50 91 40 89', GREY, 5),
    main('M8 52A42 40 0 0 1 92 52Q82 44 71 52Q60 44 50 52Q40 44 29 52Q18 44 8 52Z', PURPLE),
    stroke('M50 14Q38 30 30 50M50 14Q62 30 70 50', WHITE, 3, 'detail'),
  ]),
  S('leaf', 'Leaf', 'nature', 'plant garden autumn', [
    stroke('M22 80L10 94', DKGREEN, 4.5),
    main('M20 82C10 40 40 12 88 12C88 60 60 90 20 82Z', GREEN),
    stroke('M20 82Q50 50 80 20', WHITE, 3, 'detail'),
  ]),
  S('flower', 'Flower', 'nature', 'garden spring bloom', [
    stroke('M50 62V98', DKGREEN, 4.5),
    main('M50 84Q70 70 82 78Q70 92 50 84Z', GREEN),
    main(petals(50, 36, 21, 14, 6), PINK),
    detail(circle(50, 36, 11), YELLOW),
  ]),
  S('snowflake', 'Snowflake', 'nature', 'winter cold snow', [stroke(snowflake(), '#4f9fd4', 4.5)]),
  S('moon', 'Moon', 'nature', 'night sleep bedtime', [
    main('M62 8A44 44 0 1 0 92 64A36 36 0 1 1 62 8Z', YELLOW),
    main(star(80, 26, 8, 3.2, 4), YELLOW),
    main(star(88, 44, 5, 2, 4), YELLOW),
  ]),
  S('rainbow', 'Rainbow', 'nature', 'colour weather', [
    stroke(arch(50, 80, 40), RED, 6),
    stroke(arch(50, 80, 31.5), YELLOW, 6),
    stroke(arch(50, 80, 23), GREEN, 6),
    stroke(arch(50, 80, 14.5), BLUE, 6),
  ]),
  // ---- holidays
  S('christmas-tree', 'Christmas tree', 'holidays', 'christmas xmas december', [
    main(rect(43, 84, 14, 12), BROWN),
    main(poly(50, 12, 74, 42, 26, 42), GREEN),
    main(poly(50, 28, 82, 64, 18, 64), GREEN),
    main(poly(50, 48, 90, 88, 10, 88), GREEN),
    main(star(50, 9, 7, 2.8), YELLOW),
    detail(circle(44, 56, 3.6), RED),
    detail(circle(60, 70, 3.6), YELLOW),
    detail(circle(36, 78, 3.6), YELLOW),
    detail(circle(52, 34, 3), RED),
  ]),
  S('easter-egg', 'Easter egg', 'holidays', 'easter chocolate', [
    main('M50 8C74 8 88 44 88 62C88 82 70 94 50 94C30 94 12 82 12 62C12 44 26 8 50 8Z', PINK),
    stroke('M14 54L26 46L38 54L50 46L62 54L74 46L86 54', PURPLE, 4.5, 'detail'),
    detail(circle(30, 74, 4), YELLOW),
    detail(circle(50, 74, 4), YELLOW),
    detail(circle(70, 74, 4), YELLOW),
  ]),
  S('pumpkin', 'Pumpkin', 'holidays', 'halloween autumn', [
    main(rect(45, 14, 10, 18, 3), DKGREEN),
    main(ellipse(30, 60, 22, 28), ORANGE),
    main(ellipse(70, 60, 22, 28), ORANGE),
    main(ellipse(50, 60, 22, 30), ORANGE),
    detail(poly(37, 54, 47, 54, 42, 44), DARK),
    detail(poly(53, 54, 63, 54, 58, 44), DARK),
    stroke('M35 70Q50 84 65 70', DARK, 4, 'detail'),
  ]),
  S('fireworks', 'Fireworks', 'holidays', 'new year celebration', [
    stroke(rays(50, 38, 9, 30, 12), RED, 4.5),
    stroke(rays(22, 78, 4, 15, 8), YELLOW, 4),
    stroke(rays(80, 74, 4, 16, 8, -70), BLUE, 4),
  ]),
  // ---- activities
  S('ball', 'Ball', 'activities', 'soccer football sport', [
    main(circle(50, 50, 41), WHITE, { edge: DARK, w: 3 }),
    detail(regular(50, 50, 13, 5), DARK),
    stroke(rays(50, 50, 13, 28, 5), DARK, 3, 'detail'),
  ]),
  S('music-note', 'Music note', 'activities', 'song piano lesson', [
    main(ellipse(30, 76, 16, 12), PURPLE),
    main(ellipse(68, 68, 16, 12), PURPLE),
    main(rect(41, 18, 7, 58), PURPLE),
    main(rect(79, 10, 7, 58), PURPLE),
    main(poly(41, 18, 86, 10, 86, 24, 41, 32), PURPLE),
  ]),
  S('ballet-shoe', 'Ballet shoe', 'activities', 'dance', [
    stroke('M30 52Q16 66 10 90M36 56Q26 72 24 92', '#d96a8f', 3.2),
    main(
      'M14 70C14 54 28 46 38 40C47 34 52 20 58 17C65 14 71 22 71 36C71 46 82 52 92 68C94 74 90 80 84 80H20C16 80 14 76 14 70Z',
      PINK,
    ),
    stroke('M40 56Q58 44 80 62', '#d96a8f', 3.5, 'detail'),
    stroke('M42 62Q60 54 76 70', '#d96a8f', 3.5, 'detail'),
  ]),
  S('swimmer', 'Swimmer', 'activities', 'swimming pool lesson', [
    main(circle(30, 44, 11), SKIN),
    stroke('M38 52Q58 52 76 66', SKIN, 11),
    stroke('M38 46Q52 24 78 32', SKIN, 7),
    stroke('M6 80q11-10 22 0t22 0t22 0t22 0', BLUE, 6),
  ]),
  S('bike', 'Bike', 'activities', 'bicycle ride', [
    stroke(circle(24, 66, 17), DARK, 4.5),
    stroke(circle(76, 66, 17), DARK, 4.5),
    stroke('M24 66L38 38H64L52 66ZM64 38L76 66M32 33H44M62 28L68 28L64 38', RED, 4),
  ]),
  S('camera', 'Camera', 'activities', 'photo holiday picture', [
    main(rect(34, 20, 32, 16, 4), GREY),
    main(rect(8, 32, 84, 56, 10), GREY),
    detail(rect(72, 38, 13, 8, 2), YELLOW),
    detail(circle(50, 60, 21), '#e6edf4'),
    main(circle(50, 60, 12), DARK),
  ]),
  // ---- marks
  S('star', 'Star', 'marks', 'favourite gold', [
    main(star(50, 54, 44, 18), YELLOW, { edge: '#e09a1a', w: 2.5 }),
  ]),
  S('tick', 'Tick', 'marks', 'check done yes', [
    main(circle(50, 50, 42), GREEN),
    stroke('M29 52L44 67L72 35', WHITE, 10, 'detail'),
  ]),
  S('exclamation', 'Exclamation mark', 'marks', 'important reminder', [
    main(circle(50, 50, 42), RED),
    detail(rect(44, 24, 12, 34, 6), WHITE),
    detail(circle(50, 73, 6.5), WHITE),
  ]),
  S('pin', 'Pin', 'marks', 'place map location', [
    main('M50 94C50 94 18 58 18 38A32 32 0 0 1 82 38C82 58 50 94 50 94Z', RED),
    detail(circle(50, 38, 12), WHITE),
  ]),
];

export const STICKER_COUNT = BUILTIN_STICKERS.length;

const byId = new Map(BUILTIN_STICKERS.map((s) => [s.id, s]));
export const getSticker = (id: string): BuiltinSticker | undefined => byId.get(id);

/** Stickers whose name, kind or words contain every search word. */
export function searchStickers(q: string, category?: BuiltinSticker['category']): BuiltinSticker[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return BUILTIN_STICKERS.filter(
    (s) =>
      (!category || s.category === category) &&
      words.every((w) => `${s.name} ${s.words}`.toLowerCase().includes(w)),
  );
}
