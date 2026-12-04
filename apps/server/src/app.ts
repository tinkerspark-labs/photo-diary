import fs from 'node:fs';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyMultipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { RateLimiter } from './auth.js';
import { registerAccountRoutes } from './api/accounts.js';
import { registerEmailRoutes } from './api/email.js';
import { registerMfaRoutes } from './api/mfa.js';
import type { Mailer } from './mail.js';
import { registerImageRoutes, MAX_PHOTO_BYTES, MAX_PHOTOS_PER_REQUEST } from './api/images.js';
import { registerAssetRoutes } from './api/assets.js';
import { registerFontRoutes } from './api/fonts.js';
import { registerBackupRoutes } from './api/backup.js';
import { registerExportRoutes } from './api/exports.js';
import { ExportJobs, type ExportRunner } from './export/jobs.js';
import { workerRunner } from './export/runners.js';
import { registerDatesRoutes } from './api/dates.js';
import { registerRoutes } from './api/routes.js';
import { registerSharingRoutes } from './api/sharing.js';
import { registerGalleryRoutes } from './api/gallery.js';
import { registerListRoutes } from './api/lists.js';
import { registerAdminExtras } from './api/adminExtras.js';
import { DATA_DIR, WEB_DIST } from './config.js';
import { NO_REMOTE, registerRemote, trustProxyFor, type RemoteConfig } from './remote.js';
import type { DbStore } from './db/store.js';

export interface AppOptions {
  store: DbStore;
  /** The old shared password. It is only used once, to make the first admin account (DD-04). */
  password: string;
  /** Signs the session cookie (G-17: from an environment variable). */
  secret: string;
  dataDir?: string;
  now?: () => number;
  loginLimiter?: RateLimiter;
  appVersion?: string;
  /** How exports are made. The real app runs them in a worker thread; tests give one that runs in the same process. */
  exportRunner?: ExportRunner;
  /** Fetches fonts and the font list; tests give a fake so nothing goes to the internet. */
  fetchFn?: typeof fetch;
  /** Reaching the app through a Cloudflare tunnel (R1). Left out, there is no tunnel and nothing changes. */
  remote?: RemoteConfig;
  /** Sends email (codes, notices). Left out, email is off and the app says nothing about it. */
  mailer?: Mailer;
}

export async function buildApp(opts?: AppOptions): Promise<FastifyInstance> {
  const remote = opts?.remote ?? NO_REMOTE;
  const app = Fastify({
    // The visitor's real address and whether it was HTTPS are believed only on the tunnel's own connection.
    trustProxy: trustProxyFor(remote),
    logger:
      process.env.NODE_ENV !== 'test'
        ? { redact: ['req.headers.cookie', 'req.headers.authorization'] }
        : false,
    bodyLimit: 2_000_000,
  });

  // Open to the container healthcheck.
  app.get('/healthz', async () => ({ ok: true }));

  if (opts) {
    const now = opts.now ?? Date.now;
    const limiter =
      opts.loginLimiter ??
      new RateLimiter(Number(process.env.LOGIN_TRIES_PER_MINUTE) || 5, 60_000, now);
    await app.register(fastifyCookie, { secret: opts.secret });
    registerRemote(app, { config: remote, store: opts.store, fetchFn: opts.fetchFn, now });
    await app.register(fastifyMultipart, {
      limits: { fileSize: MAX_PHOTO_BYTES, files: MAX_PHOTOS_PER_REQUEST },
      throwFileSizeLimit: false, // an over-size photo is reported on its own, not as a failed request
    });

    registerAccountRoutes(app, {
      store: opts.store,
      bootstrapPassword: opts.password,
      limiter,
      now,
      mailer: opts.mailer,
      secret: opts.secret,
    });
    registerEmailRoutes(app, {
      store: opts.store,
      mailer: opts.mailer,
      limiter,
      now,
      secret: opts.secret,
    });
    registerMfaRoutes(app, { store: opts.store, secret: opts.secret, now, mailer: opts.mailer });

    registerAssetRoutes(app);
    const dataDir = opts.dataDir ?? DATA_DIR;
    registerFontRoutes(app, {
      dataDir,
      apiKey: process.env.GOOGLE_FONTS_API_KEY || undefined,
      fetchFn: opts.fetchFn,
    });
    const exportJobs = new ExportJobs(dataDir, opts.exportRunner ?? workerRunner(dataDir));
    app.addHook('onClose', async () => exportJobs.close());
    registerExportRoutes(app, opts.store, exportJobs);
    registerRoutes(app, opts.store);
    registerSharingRoutes(app, opts.store);
    registerListRoutes(app, opts.store);
    registerAdminExtras(app, opts.store);
    registerGalleryRoutes(app, opts.store, opts.dataDir ?? DATA_DIR);
    registerDatesRoutes(app, opts.store);
    registerImageRoutes(app, opts.store, opts.dataDir ?? DATA_DIR);
    registerBackupRoutes(app, opts.store, opts.dataDir ?? DATA_DIR, opts.appVersion ?? 'dev');
  }

  if (fs.existsSync(WEB_DIST)) {
    await app.register(fastifyStatic, { root: WEB_DIST });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Not found' });
      return reply.sendFile('index.html');
    });
  }
  return app;
}
