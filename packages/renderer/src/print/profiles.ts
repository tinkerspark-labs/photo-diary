/** Print profiles (DD-16). Only the Officeworks bound document profile is enabled in the MVP. */
export interface PrintProfile {
  id: string;
  name: string;
  bleedMm: number;
  /**
   * The strip along every trimmed edge that the printer leaves blank, in mm. Officeworks doesn't trim
   * bound documents and leaves about 5 mm blank, so a photo that runs to the page edge loses that
   * strip. Used by the print guides and the crop and resolution warnings (DD-31, DD-32).
   */
  printerEdge: number;
  cropMarks: boolean;
  /** Safe margins in mm. `inside` is the binding edge; the rest are the other three edges. */
  safe: { inside: number; outer: number; top: number; bottom: number };
  mirrored: boolean;
  dpi: number;
  jpegQuality: number;
  maxFileMb: number;
  warnFileMb: number;
}

export const OFFICEWORKS_BOUND: PrintProfile = {
  id: 'officeworks-bound',
  name: 'Officeworks bound document',
  bleedMm: 0,
  printerEdge: 5,
  cropMarks: false,
  safe: { inside: 15, outer: 10, top: 10, bottom: 10 },
  mirrored: true,
  dpi: 300,
  jpegQuality: 0.9,
  maxFileMb: 250,
  warnFileMb: 150,
};

export const ENABLED_PROFILES: readonly PrintProfile[] = [OFFICEWORKS_BOUND];

/**
 * A wall calendar: folded sheets stapled across the middle (DD-33). The 10 mm strip along the staple edge is a
 * planning figure (the staples and the crease). Officeworks's A3 and folding rules are not yet confirmed (G-12), so
 * this profile is not offered in the diary's profile list and is marked unconfirmed.
 */
export const CALENDAR_STAPLED: PrintProfile = {
  id: 'calendar-stapled',
  name: 'Wall calendar, folded and stapled (unconfirmed)',
  bleedMm: 0,
  printerEdge: 5,
  cropMarks: false,
  safe: { inside: 10, outer: 10, top: 10, bottom: 10 },
  mirrored: true,
  dpi: 300,
  jpegQuality: 0.9,
  maxFileMb: 250,
  warnFileMb: 150,
};
