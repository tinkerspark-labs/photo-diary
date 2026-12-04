/** How a built-in sticker is coloured: in the look's accent colour, in its ink, or in the sticker's own colours. */
export type StickerTint = 'accent' | 'ink' | 'own';
export const STICKER_TINTS: StickerTint[] = ['accent', 'ink', 'own'];

export type StickerCategory =
  | 'celebrations'
  | 'family'
  | 'school'
  | 'health'
  | 'travel'
  | 'nature'
  | 'holidays'
  | 'activities'
  | 'marks';

/**
 * One shape of a sticker, on a 100 x 100 grid. `main` shapes take the tint colour; `detail` shapes sit on top of
 * main ones and are drawn white when the sticker is tinted (so they read as cut-outs), and in their own colour
 * otherwise. A shape with `own` is filled; a shape with only `edge` is a line of width `w`.
 */
export interface StickerLayer {
  d: string;
  tone: 'main' | 'detail';
  /** The fill in the sticker's own colours. */
  own?: string;
  /** The outline (or, with no `own`, the line) colour in the sticker's own colours. */
  edge?: string;
  /** Outline or line width on the grid. */
  w?: number;
}

export interface BuiltinSticker {
  id: string;
  name: string;
  category: StickerCategory;
  /** Extra words the search matches. */
  words: string;
  layers: StickerLayer[];
  /** Turns the whole sticker, in degrees about its middle. */
  rotate?: number;
}

export const STICKER_CATEGORY_NAMES: Record<StickerCategory, string> = {
  celebrations: 'Celebrations',
  family: 'Family and home',
  school: 'School and work',
  health: 'Health',
  travel: 'Travel',
  nature: 'Weather and nature',
  holidays: 'Holidays',
  activities: 'Activities',
  marks: 'Marks',
};
