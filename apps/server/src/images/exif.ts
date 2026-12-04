/**
 * The moment a photo was taken, from its EXIF block (sharp hands over the raw bytes). A small reader for the
 * one field the gallery sorts and searches by, so there is no new dependency (G-19, G-28).
 * Returns a local date-time such as "2026-11-03T14:05:09" (the camera's clock, no time zone: G, Conventions),
 * or null when the photo has none or it can't be trusted.
 */
export function readTakenAt(exif: Buffer | undefined): string | null {
  try {
    if (!exif || exif.length < 20) return null;
    // sharp may or may not keep the "Exif\0\0" prefix.
    const base = exif.toString('latin1', 0, 4) === 'Exif' ? 6 : 0;
    const order = exif.toString('latin1', base, base + 2);
    const le = order === 'II';
    if (!le && order !== 'MM') return null;
    const u16 = (o: number) => (le ? exif.readUInt16LE(base + o) : exif.readUInt16BE(base + o));
    const u32 = (o: number) => (le ? exif.readUInt32LE(base + o) : exif.readUInt32BE(base + o));
    if (u16(2) !== 42) return null;

    /** Finds a tag in the table at `offset`: its value (or, for text, where the text starts). */
    const find = (
      offset: number,
      tag: number,
    ): { type: number; count: number; at: number } | null => {
      if (offset < 8 || base + offset + 2 > exif.length) return null;
      const n = u16(offset);
      for (let i = 0; i < n && i < 500; i++) {
        const e = offset + 2 + i * 12;
        if (base + e + 12 > exif.length) return null;
        if (u16(e) !== tag) continue;
        const type = u16(e + 2);
        const count = u32(e + 4);
        // Text longer than 4 bytes lives elsewhere; the entry holds where.
        const size = type === 2 ? count : 4;
        return { type, count, at: size > 4 ? u32(e + 8) : e + 8 };
      }
      return null;
    };

    const ifd0 = u32(4);
    const pointer = find(ifd0, 0x8769); // the Exif table
    const exifIfd = pointer ? u32(pointer.at) : 0;
    const when =
      (exifIfd && find(exifIfd, 0x9003)) || // DateTimeOriginal: when the shutter was pressed
      (exifIfd && find(exifIfd, 0x9004)) || // DateTimeDigitized
      find(ifd0, 0x0132); // DateTime: last changed (an edit can move it, so it is the last choice)
    if (!when || when.type !== 2 || when.count < 19) return null;
    if (base + when.at + 19 > exif.length) return null;
    const text = exif.toString('latin1', base + when.at, base + when.at + 19);
    const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(text);
    if (!m) return null;
    const [, y, mo, d, h, mi, s] = m.map(Number) as number[];
    if (
      !y ||
      y < 1990 ||
      y > 2100 ||
      mo! < 1 ||
      mo! > 12 ||
      d! < 1 ||
      d! > 31 ||
      h! > 23 ||
      mi! > 59 ||
      s! > 60
    )
      return null;
    return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
  } catch {
    return null;
  }
}
