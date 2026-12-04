import fs from 'node:fs/promises';
import path from 'node:path';
import type { LayoutWarning, PrintProfile } from '@photo-diary/renderer';

/** A problem with the request or the result, in words for her (G-23). */
export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportError';
  }
}

export interface ExportJobResult {
  pages: number;
  bytes: number;
  warnings: LayoutWarning[];
  /** Plain sentences about the finished file (its size). */
  notes: string[];
  fileName: string;
}

export const MB = 1024 * 1024;
/** What the file will be, in words, for the screen. */
export function sizeNotes(bytes: number, profile: PrintProfile): string[] {
  const mb = bytes / MB;
  const notes: string[] = [];
  if (mb > profile.warnFileMb)
    notes.push(
      `This file is large (${Math.round(mb)} MB). Officeworks accepts files up to ${profile.maxFileMb} MB when you order online.`,
    );
  return notes;
}

/** The plain-words refusal for a file over the profile's size limit. One wording for the diary and the wall calendar. */
export const tooBigError = (mb: number, profile: PrintProfile): ExportError =>
  new ExportError(
    `The finished file would be ${Math.round(mb)} MB, which is more than Officeworks accepts (${profile.maxFileMb} MB). Try the export again with fewer or smaller photos.`,
  );

/**
 * Writes the finished file to `<outFile>.part` and renames it when it is complete, so a half-written file is never
 * offered; nothing is left behind if the write fails.
 */
export async function writeAtomically(outFile: string, bytes: Uint8Array): Promise<void> {
  await fs.mkdir(path.dirname(outFile), { recursive: true });
  const part = `${outFile}.part`;
  try {
    await fs.writeFile(part, bytes);
    await fs.rename(part, outFile);
  } catch (e) {
    await fs.rm(part, { force: true });
    throw e;
  }
}
