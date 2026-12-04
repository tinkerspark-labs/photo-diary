import { diaryFileLabel } from '../calendar.js';
import type { PageContext } from '../context.js';
import { wrapText } from '../fonts/engine.js';
import { drawOrnament } from '../ornaments.js';
import type { Box } from '../print/geometry.js';
import { drawFramedPhoto } from './photo.js';
import { fillBox, strokeBox } from './primitives.js';

interface CoverColours {
  bg: string | null;
  text: string;
  sub: string;
  ornament: string;
}

function coverColours(pc: PageContext): CoverColours {
  const { colours, style } = pc.theme;
  if (style.coverBackground === 'accent')
    return { bg: colours.accent, text: '#ffffff', sub: '#ffffff', ornament: '#ffffff' };
  if (style.coverBackground === 'tinted-panel')
    return { bg: colours.coverBg, text: colours.ink, sub: colours.muted, ornament: colours.accent };
  return { bg: null, text: colours.ink, sub: colours.muted, ornament: colours.accent };
}

/** Draws centred, wrapped title text. Returns the y after the last line. */
function drawTitle(
  pc: PageContext,
  box: Box,
  top: number,
  size: number,
  colour: string,
  maxLines: number,
): number {
  const title = pc.doc.settings.title.trim() || 'My Diary';
  const face = pc.face(pc.theme.fonts.heading);
  if (!face) return top;
  const wrapped = wrapText(face, title, size, box.w, { maxLines });
  if (wrapped.truncated)
    pc.warn('text-truncated', 'The cover title is too long, so the end is cut off');
  const lead = size * 1.2;
  wrapped.lines.forEach((l, i) =>
    pc.text(
      pc.theme.fonts.heading,
      l,
      box.x + box.w / 2,
      top + size * 0.9 + i * lead,
      size,
      colour,
      { align: 'center' },
    ),
  );
  return top + wrapped.lines.length * lead;
}

function drawSubtitle(pc: PageContext, box: Box, y: number, colour: string): void {
  const sub = pc.doc.settings.subtitle?.trim() || diaryFileLabel(pc.doc.year, pc.doc.startMonth);
  pc.text(
    { ...pc.theme.fonts.label, weight: 600 },
    sub.toUpperCase(),
    box.x + box.w / 2,
    y,
    3.8,
    colour,
    {
      align: 'center',
      tracking: 0.9,
    },
  );
}

/** The front cover (a recto). Three layouts: full photo with a title band, framed, and title only. */
export function drawCover(pc: PageContext): void {
  const { settings } = pc.doc;
  const S = pc.safe;
  // Photos and cover backgrounds run to the page edge on the three outer sides and stop at the
  // binding margin (DD-31). Text and frames stay inside the safe box.
  const E = pc.edgeExtent;
  const c = coverColours(pc);
  const ctx = pc.ctx;

  if (settings.cover.layout === 'full-photo') {
    drawFramedPhoto(pc, E, settings.cover.photo, 'none', 'The cover', pc.printable);
    // A wide heading font can need two lines for the title; the band grows to hold both, so the year never
    // lands on the title.
    const face = pc.face(pc.theme.fonts.heading);
    const title = settings.title.trim() || 'My Diary';
    const lines = face ? wrapText(face, title, 10.5, S.w - 8, { maxLines: 2 }).lines.length : 1;
    const bandH = lines > 1 ? 52 : 40;
    const band: Box = { x: E.x, y: E.y + E.h - bandH, w: E.w, h: bandH };
    fillBox(ctx, band, c.bg ?? '#ffffff');
    const inner: Box = { x: S.x + 4, y: band.y, w: S.w - 8, h: band.h };
    const after = drawTitle(pc, inner, band.y + 6, 10.5, c.text, 2);
    drawSubtitle(pc, inner, Math.min(after + 5, band.y + band.h - 5), c.sub);
    return;
  }

  if (c.bg) fillBox(ctx, E, c.bg);

  if (settings.cover.layout === 'framed') {
    const photoArea: Box = { x: S.x + 8, y: S.y + 8, w: S.w - 16, h: S.h * 0.62 };
    drawFramedPhoto(
      pc,
      photoArea,
      settings.cover.photo,
      pc.theme.style.photoFrame === 'none' ? 'keyline' : pc.theme.style.photoFrame,
      'The cover',
    );
    const textBox: Box = {
      x: S.x + 6,
      y: photoArea.y + photoArea.h,
      w: S.w - 12,
      h: S.y + S.h - photoArea.y - photoArea.h,
    };
    const y0 = textBox.y + 9;
    const after = drawTitle(pc, textBox, y0, 9, c.text, 2);
    drawSubtitle(pc, textBox, after + 4, c.sub);
    drawOrnament(
      ctx,
      pc.theme.style.ornament,
      { x: S.x + S.w / 2 - 14, y: textBox.y + textBox.h - 12, w: 28, h: 5 },
      c.ornament,
    );
    return;
  }

  // Title only: a keyline frame, ornament, the title centred, and the year at the foot.
  strokeBox(ctx, { x: S.x + 6, y: S.y + 6, w: S.w - 12, h: S.h - 12 }, c.ornament, 0.35);
  drawOrnament(
    ctx,
    pc.theme.style.ornament,
    { x: S.x + S.w / 2 - 14, y: S.y + 22, w: 28, h: 6 },
    c.ornament,
  );
  const textBox: Box = { x: S.x + 12, y: S.y, w: S.w - 24, h: S.h };
  const size = 14;
  const title = drawTitle(pc, textBox, S.y + S.h * 0.38, size, c.text, 3);
  drawSubtitle(pc, textBox, title + 6, c.sub);
}
