import sharp from 'sharp';

/**
 * CMYK spike for decision D5 (not a spec change: RGB stays the default). Converts a rendered RGB page
 * to a CMYK JPEG with sharp's built-in CMYK profile, so a CMYK proof can be printed and compared
 * with the RGB one by eye.
 *
 * The PDF carries the converted values as plain DeviceCMYK, with no colour profile attached, so the
 * printer's own conversion defaults apply when it prints them. The comparison therefore shows how
 * these ink values look on that printer, not a colour-managed workflow.
 *
 * Known limits of this route, for the comparison:
 *  - white stays white (no ink), so the margins print nothing;
 *  - neutral text is converted to a four-ink mix rather than pure black ink (the Classic text colour
 *    #2b2b2b comes out near C21 M6 Y42 K95), which can give small text a faint colour fringe on a
 *    printer that is slightly out of register.
 */
export async function toCmykJpeg(png: Buffer, quality = 90): Promise<Buffer> {
  const jpeg = await sharp(png)
    .removeAlpha()
    .withIccProfile('cmyk')
    .jpeg({ quality, chromaSubsampling: '4:4:4' })
    .toBuffer();
  return stripIccProfile(jpeg);
}

/**
 * Removes the embedded ICC profile from a JPEG. The built-in CMYK profile is about 0.9 MB, and a PDF
 * image drawn in DeviceCMYK ignores it, so keeping it would only add 0.9 MB to every page.
 */
export function stripIccProfile(jpeg: Buffer): Buffer {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('This is not a JPEG.');
  const parts: Buffer[] = [jpeg.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= jpeg.length) {
    if (jpeg[i] !== 0xff) throw new Error('The JPEG is damaged.');
    const marker = jpeg[i + 1]!;
    if (marker === 0xda) break; // start of the picture data: everything after this is copied as it is
    const length = jpeg.readUInt16BE(i + 2);
    const segment = jpeg.subarray(i, i + 2 + length);
    const isIcc = marker === 0xe2 && segment.toString('latin1', 4, 15) === 'ICC_PROFILE';
    if (!isIcc) parts.push(segment);
    i += 2 + length;
  }
  parts.push(jpeg.subarray(i));
  return Buffer.concat(parts);
}
