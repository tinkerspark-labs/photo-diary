import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { presetFontDir } from '../fonts/library.js';

interface PresetFont {
  family: string;
  weight: number;
  italic: boolean;
  file: string;
}

const manifests = new Map<string, { version: string; fonts: PresetFont[] }>();

/**
 * Reads the manifest of the preset fonts that ship with the renderer, leaving out where they were downloaded
 * from. They never change while the server runs, so each folder is read once.
 */
export function readPresetFonts(dir = presetFontDir()): { version: string; fonts: PresetFont[] } {
  const cached = manifests.get(dir);
  if (cached) return cached;
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as {
    fetchedOn?: string;
    fonts: { family: string; file: string }[];
  };
  const read = {
    version: m.fetchedOn ?? '0',
    fonts: m.fonts.map((f) => {
      const [style, weight] = path.basename(f.file, '.ttf').split('-');
      return { family: f.family, weight: Number(weight), italic: style === 'italic', file: f.file };
    }),
  };
  manifests.set(dir, read);
  return read;
}

/** What a new item's id starts with, so ids stay readable in the data (G-16: the server makes them). */
const ID_KINDS: Record<string, string> = {
  event: 'e',
  birthday: 'b',
  sticker: 's',
  calendar: 'c',
  term: 't',
};
export const MAX_IDS_PER_REQUEST = 50;

export function registerAssetRoutes(app: FastifyInstance) {
  // ---- the preset fonts, for the browser's preview (DD-19, G-15: nothing comes from a third party)
  app.get('/api/fonts/preset', async () => readPresetFonts());

  app.get<{ Params: { '*': string } }>('/api/fonts/preset/file/*', async (req, reply) => {
    const wanted = req.params['*'];
    // Only files named in the manifest can be asked for, so a path can't wander elsewhere.
    const known = readPresetFonts().fonts.find((f) => f.file === wanted);
    if (!known) return reply.code(404).send({ error: "That font isn't there." });
    const file = path.join(presetFontDir(), known.file);
    if (!fs.existsSync(file)) return reply.code(404).send({ error: "That font isn't there." });
    reply.header('Content-Type', 'font/ttf');
    // The address carries the manifest's version (?v=), so a changed font gets a new address.
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');
    return reply.send(fs.createReadStream(file));
  });

  // ---- ids for new items (G-16): the browser has no secure random id on LAN HTTP
  app.post('/api/ids', async (req, reply) => {
    const b = (req.body ?? {}) as { kind?: unknown; count?: unknown };
    const prefix = typeof b.kind === 'string' ? ID_KINDS[b.kind] : undefined;
    const count = Number(b.count ?? 1);
    if (!prefix)
      return reply.code(400).send({ error: 'That kind of item is not one the diary knows.' });
    if (!Number.isInteger(count) || count < 1 || count > MAX_IDS_PER_REQUEST)
      return reply.code(400).send({ error: `Ask for between 1 and ${MAX_IDS_PER_REQUEST} ids.` });
    return {
      ids: Array.from({ length: count }, () => `${prefix}_${randomBytes(6).toString('hex')}`),
    };
  });
}
