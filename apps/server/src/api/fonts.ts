import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { FONT_CATEGORIES, loadCatalogue, searchCatalogue } from '../fonts/catalogue.js';
import { FAMILY_RE, FontUnavailableError, ensureFamily, familyFolder } from '../fonts/families.js';
import { readPresetFonts } from './assets.js';

const FILE_RE = /^(normal|italic)-\d{3}\.ttf$/;

export interface FontRouteOptions {
  dataDir: string;
  apiKey?: string;
  fetchFn?: typeof fetch;
}

/**
 * The font picker's side (DD-19, G-15): a searchable list of families, and the files of any family she picks,
 * downloaded once by this server and then served from here, so the browser never talks to Google.
 */
export function registerFontRoutes(app: FastifyInstance, o: FontRouteOptions) {
  app.get<{ Querystring: { q?: string; category?: string } }>(
    '/api/fonts/catalogue',
    async (req, reply) => {
      const q = String(req.query.q ?? '').slice(0, 60);
      const category = req.query.category;
      if (category && !(FONT_CATEGORIES as string[]).includes(category))
        return reply.code(400).send({ error: 'That kind of font is not one the diary knows.' });
      const cat = await loadCatalogue(o.dataDir, { apiKey: o.apiKey, fetchFn: o.fetchFn });
      const presets = new Set(readPresetFonts().fonts.map((f) => f.family));
      return {
        source: cat.source,
        fonts: searchCatalogue(cat.fonts, q, category).map((f) => ({
          ...f,
          preset: presets.has(f.family),
        })),
      };
    },
  );

  // The files of one family, downloading them first if this is the first time anyone picked it.
  app.get<{ Params: { family: string } }>('/api/fonts/family/:family', async (req, reply) => {
    const family = req.params.family;
    if (!FAMILY_RE.test(family))
      return reply.code(400).send({ error: 'That isn’t a font name the diary can use.' });
    try {
      const files = await ensureFamily(o.dataDir, family, o.fetchFn);
      return { family, files };
    } catch (e) {
      if (e instanceof FontUnavailableError) return reply.code(502).send({ error: e.message });
      throw e;
    }
  });

  app.get<{ Params: { family: string; file: string } }>(
    '/api/fonts/family/:family/file/:file',
    async (req, reply) => {
      const { family, file } = req.params;
      if (!FAMILY_RE.test(family) || !FILE_RE.test(file))
        return reply.code(404).send({ error: "That font isn't there." });
      const full = path.join(familyFolder(o.dataDir, family), file);
      if (!fs.existsSync(full)) return reply.code(404).send({ error: "That font isn't there." });
      reply.header('Content-Type', 'font/ttf');
      reply.header('Cache-Control', 'private, max-age=31536000, immutable');
      return reply.send(fs.createReadStream(full));
    },
  );
}
