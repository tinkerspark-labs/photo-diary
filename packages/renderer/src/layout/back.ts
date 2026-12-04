import type { PageContext } from '../context.js';
import { wrapText } from '../fonts/engine.js';
import { drawOrnamentOrRule } from '../ornaments.js';
import type { Box } from '../print/geometry.js';
import { drawFramedPhoto } from './photo.js';

const ORNAMENT_H = 5;
const ORNAMENT_GAP = 8;
const TEXT_SIZE = 4.4;
const TEXT_LEAD = TEXT_SIZE * 1.55;

/**
 * The back cover (a verso). `text`: the theme's ornament and the message, centred together,
 * vertically and across. `photo-text`: a photo with the ornament and the message under it.
 */
export function drawBack(pc: PageContext): void {
  const { back } = pc.doc.settings;
  const S = pc.safe;
  const { ink, accent } = pc.theme.colours;
  const ctx = pc.ctx;
  const ornament = (top: number) =>
    drawOrnamentOrRule(
      ctx,
      pc.theme.style.ornament,
      { x: S.x + S.w / 2 - 14, y: top, w: 28, h: ORNAMENT_H },
      accent,
    );
  const face = pc.face(pc.theme.fonts.body);
  const text = back.text.trim();

  let top: number;
  let room: number;
  if (back.layout === 'photo-text') {
    // The photo runs to the page edge on the outer sides (DD-31); the message stays in the safe box.
    const E = pc.edgeExtent;
    const photo: Box = { x: E.x, y: E.y, w: E.w, h: S.y + S.h * 0.6 - E.y };
    drawFramedPhoto(pc, photo, back.photo, 'none', 'The back cover', pc.printable);
    top = photo.y + photo.h + 8;
    room = S.y + S.h - top - ORNAMENT_H - ORNAMENT_GAP;
  } else {
    top = S.y; // set below, once the height of the whole group is known
    room = S.h - 2 * (ORNAMENT_H + ORNAMENT_GAP) - 20;
  }

  const maxLines = Math.max(1, Math.floor(room / TEXT_LEAD));
  const wrapped =
    text && face
      ? wrapText(face, text, TEXT_SIZE, S.w * 0.82, { maxLines })
      : { lines: [], truncated: false };
  if (wrapped.truncated)
    pc.warn('text-truncated', 'The back cover text is too long, so the end is cut off');

  if (back.layout === 'text') {
    // Ornament and message are one group, centred in the safe box.
    const textH = wrapped.lines.length
      ? TEXT_SIZE + (wrapped.lines.length - 1) * TEXT_LEAD + TEXT_SIZE * 0.3
      : 0;
    const groupH = ORNAMENT_H + (textH ? ORNAMENT_GAP + textH : 0);
    top = S.y + (S.h - groupH) / 2;
  }

  ornament(top);
  const textTop = top + ORNAMENT_H + ORNAMENT_GAP;
  wrapped.lines.forEach((l, i) =>
    pc.text(
      pc.theme.fonts.body,
      l,
      S.x + S.w / 2,
      textTop + TEXT_SIZE + i * TEXT_LEAD,
      TEXT_SIZE,
      ink,
      { align: 'center' },
    ),
  );
}
