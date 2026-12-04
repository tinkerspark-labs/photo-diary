import { plannerMetrics, MIN_FREE_LINES, MIN_SPACING_MM } from '../layout/planner.js';
import type { PlannerLayout } from '../model.js';
import type { Orientation } from '../print/geometry.js';
import type { PrintProfile } from '../print/profiles.js';
import { contrast } from './color.js';
import type { FontRole, Theme } from './types.js';

/**
 * Print checks for a theme . A failure is a warning, not
 * a block: she can still print, but the Export panel shows it.
 */
export interface ThemeIssue {
  code:
    | 'ink-contrast'
    | 'cover-contrast'
    | 'accent-contrast'
    | 'label-contrast'
    | 'line-too-light'
    | 'line-too-dark'
    | 'entry-contrast'
    | 'tint-not-pale'
    | 'banner-contrast'
    | 'free-lines'
    | 'line-spacing'
    | 'thin-font'
    | 'day-colours';
  message: string;
}

export interface LinesPerDay {
  orientation: Orientation;
  layout: PlannerLayout | 'portrait' | 'portrait-weekend';
  rows: number;
  freeLines: number;
  spacingMm: number;
}

const ORIENTATIONS: { orientation: Orientation; layout: PlannerLayout; weekend?: boolean }[] = [
  { orientation: 'portrait', layout: 'two-column' },
  { orientation: 'portrait', layout: 'two-column', weekend: true },
  { orientation: 'landscape', layout: 'two-column' },
  { orientation: 'landscape', layout: 'seven-column' },
];

/** Lines per day for every orientation and landscape layout. The label line isn't counted as free. */
export function linesPerDay(theme: Theme, profile: PrintProfile): LinesPerDay[] {
  return ORIENTATIONS.map(({ orientation, layout, weekend }) => {
    const m = plannerMetrics(profile, orientation, layout, theme.style, weekend);
    return {
      orientation,
      layout: orientation === 'portrait' ? (weekend ? 'portrait-weekend' : 'portrait') : layout,
      rows: m.rows,
      freeLines: m.freeLines,
      spacingMm: m.spacing,
    };
  });
}

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const THIN_BELOW = 300;

/** The lightest a writing line may be (G-04 and the print-safety rule), and the darkest. */
export const LINE_LIGHTEST = '#bfbfbf';
export const LINE_MIN_CONTRAST = contrast(LINE_LIGHTEST, '#ffffff');
export const LINE_MAX_CONTRAST = 4;

export function validateTheme(theme: Theme, profile: PrintProfile): ThemeIssue[] {
  const issues: ThemeIssue[] = [];
  const add = (code: ThemeIssue['code'], message: string) => issues.push({ code, message });
  const c = theme.colours;
  const white = '#ffffff';

  const ink = contrast(c.ink, white);
  if (ink < 7)
    add(
      'ink-contrast',
      `The text colour is too light to read well in print (contrast ${ink.toFixed(1)}:1, needs 7:1)`,
    );
  const accent = contrast(c.accent, white);
  if (accent < 3)
    add(
      'accent-contrast',
      `The accent colour is too light for events and headings (contrast ${accent.toFixed(1)}:1, needs 3:1)`,
    );
  const muted = contrast(c.muted, white);
  if (muted < 3)
    add(
      'label-contrast',
      `The grey used for labels is too light (contrast ${muted.toFixed(1)}:1, needs 3:1)`,
    );

  // Print safety: a writing line must be no lighter than #BFBFBF, or it can vanish when printed.
  const line = contrast(c.line, white);
  if (line < LINE_MIN_CONTRAST - 1e-9) {
    add(
      'line-too-light',
      `The writing lines are lighter than ${LINE_LIGHTEST.toUpperCase()}, so they may not show when printed`,
    );
  }
  if (line > LINE_MAX_CONTRAST)
    add('line-too-dark', 'The writing lines are too dark to write over comfortably');
  const entry = contrast(c.entry, white);
  if (entry < 7)
    add(
      'entry-contrast',
      `The colour for typed entries is too light to read well in print (contrast ${entry.toFixed(1)}:1, needs 7:1)`,
    );

  // G-06: the writing area is white or very pale. Only tints that sit under writing matter.
  if (theme.style.weekendTint !== 'none' && contrast(c.panel, white) > 1.25) {
    add('tint-not-pale', 'The weekend tint is too dark to write over with a pen');
  }
  if (theme.style.headerStyle === 'banner' && contrast(white, c.accent) < 3) {
    add(
      'banner-contrast',
      'White text on the header banner is hard to read; choose a darker accent',
    );
  }
  if (theme.style.coverBackground === 'tinted-panel' && contrast(c.ink, c.coverBg) < 7) {
    add('cover-contrast', 'The cover text is hard to read on the cover background (it needs 7:1)');
  }

  if (theme.style.lineSpacingMm < MIN_SPACING_MM)
    add('line-spacing', "Line spacing can't be under 6 mm");
  for (const l of linesPerDay(theme, profile)) {
    const where =
      l.layout === 'portrait-weekend'
        ? 'portrait with the weekend side by side'
        : l.orientation === 'portrait'
          ? 'portrait'
          : `landscape ${l.layout}`;
    if (l.freeLines < MIN_FREE_LINES) {
      add(
        'free-lines',
        `In ${where}, each day has only ${l.freeLines} free writing line${l.freeLines === 1 ? '' : 's'} (it needs ${MIN_FREE_LINES}). Choose 6 mm line spacing.`,
      );
    }
    if (l.spacingMm < MIN_SPACING_MM - 1e-9)
      add('line-spacing', `In ${where}, the lines are closer than 6 mm`);
  }

  for (const role of ['body', 'entry'] as FontRole[]) {
    const f = theme.fonts[role];
    if (f.weight < THIN_BELOW)
      add('thin-font', `The ${role} font "${f.family}" is very thin and may print faintly`);
  }

  if (theme.style.dayColours === 'per-day') {
    const days = c.days ?? [];
    if (days.length !== 7) {
      add(
        'day-colours',
        'A colour for each day of the week is needed, so the standard accent is used',
      );
    } else {
      days.forEach((d, i) => {
        const r = contrast(d, white);
        if (r < 3)
          add(
            'day-colours',
            `The colour for ${DAYS[i]} is too light for its number (contrast ${r.toFixed(1)}:1, needs 3:1)`,
          );
      });
    }
  }

  return issues;
}
