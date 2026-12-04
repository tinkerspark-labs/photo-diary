/** A theme is data: fonts, colours and style options. */
export type FontRole = 'heading' | 'label' | 'body' | 'entry';

export interface FontRef {
  family: string;
  weight: number;
  italic?: boolean;
}

export type ThemeFonts = Record<FontRole, FontRef>;

export interface ThemeColours {
  /** Text. Must be at least 7:1 against white (validate.ts). */
  ink: string;
  /** Secondary text such as the month and date range. */
  muted: string;
  /** Event lines, week number and ornaments. At least 3:1 against white. */
  accent: string;
  /**
   * Writing lines and rules: visible, but light enough to write over (G-06). Never lighter than
   * #BFBFBF, which is about as light as a line can be and still print reliably (validate.ts).
   */
  line: string;
  /**
   * Typed entries in the planner: a soft ink that differs from the labels, so what she wrote
   * stands apart from the printed text. At least 7:1 against white.
   */
  entry: string;
  /** Faint tint for panels, weekends and school-holiday labels. */
  panel: string;
  /** Cover background (inside the safe box in the Officeworks profile). */
  coverBg: string;
  /**
   * Monday to Sunday, for themes with `dayColours: 'per-day'`: the colour of each day's number or tab. Each is at
   * least 3:1 against white (validate.ts), because white text sits on the tab.
   */
  days?: string[];
}

export type HeaderStyle = 'classic' | 'centred' | 'banner' | 'minimal' | 'big-month';
export type DayLabelStyle = 'inline' | 'split' | 'left-column' | 'stacked' | 'tab';
export type WritingArea = 'solid' | 'dashed' | 'dotted' | 'dot-grid' | 'blank';
export type DayDivider = 'rule' | 'gap' | 'boxed' | 'rounded';
export type Ornament = 'none' | 'leaves' | 'stars' | 'dots' | 'geometric' | 'waves';
export type PhotoFrame = 'none' | 'keyline' | 'white-border' | 'polaroid' | 'rounded';
export type CaptionStyle = 'italic' | 'handwritten' | 'small-caps' | 'none';

export interface ThemeStyle {
  headerStyle: HeaderStyle;
  dayLabel: DayLabelStyle;
  dayColours: 'single' | 'per-day';
  writingArea: WritingArea;
  /** Minimum spacing between writing lines, 6, 7 or 8 mm (G-04 wants 6 so portrait keeps 3 free lines). */
  lineSpacingMm: 6 | 7 | 8;
  /**
   * Height of typed entry text in mm: about 90% of the label size, so it reads as a different voice
   * (a handwriting font such as Caveat has a small x-height and needs more).
   */
  entrySizeMm: number;
  lineWeight: 'hairline' | 'light';
  dayDividers: DayDivider;
  weekendTint: 'none' | 'very-light';
  ornament: Ornament;
  photoFrame: PhotoFrame;
  captionStyle: CaptionStyle;
  coverBackground: 'white' | 'tinted-panel' | 'accent';
}

export interface Theme {
  id: string;
  name: string;
  fonts: ThemeFonts;
  colours: ThemeColours;
  style: ThemeStyle;
}

/** Per-diary font overrides on top of the preset (MVP). A missing role keeps the theme's font. */
export type FontOverrides = Partial<Record<FontRole, FontRef>>;

export function applyFontOverrides(theme: Theme, overrides: FontOverrides | undefined): Theme {
  if (!overrides) return theme;
  return { ...theme, fonts: { ...theme.fonts, ...overrides } };
}
