import Fastify, { type FastifyInstance, type RouteOptions } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import helmet from '@fastify/helmet';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { errorHandler } from './errors.ts';
import { registerGuard } from './auth/guard.ts';
import { registerAuthRoutes } from './auth/routes.ts';
import { registerSourceRoutes } from './routes/sources.ts';
import { purgeExpired } from './auth/sessions.ts';
import { sweepUploadTemps } from './storage/uploadSweep.ts';
import { PATH_TABLES, TRASH_TABLES, type PathTable, type TrashTable } from './storage/pathRefs.ts';
import { registerTrashRoutes } from './routes/trash.ts';
import { scheduleTrashExpiry } from './storage/trash.ts';
import { registerUploadRoutes } from './routes/uploads.ts';
import { scheduleUploadExpiry } from './storage/uploads.ts';
import { registerRecentRoutes } from './routes/recent.ts';
import { registerSearchRoutes } from './routes/search.ts';
import { registerShareRoutes } from './routes/shares.ts';
import { registerLinkRoutes } from './routes/links.ts';
import { registerFileRequestRoutes } from './routes/fileRequests.ts';
import { clearReservations } from './storage/fileRequests.ts';
import { AttemptLimiter, PASSWORD_PER_IP, PASSWORD_WINDOW_MS } from './http/attempts.ts';
import type { ConnectedBackend } from './storage/backend.ts';
import type { User } from './users.ts';
import { ThumbnailCache } from './storage/thumbnails.ts';
import { thumbsDir } from './paths.ts';
import { openRootsIndex, type RootsIndex } from './storage/rootsIndex.ts';
import { CloudConnections } from './cloud/connections.ts';
import { systemClock, type Clock, type Provider } from './cloud/oauth.ts';
import { googleDriveProvider } from './cloud/googleDrive.ts';
import { dropboxProvider } from './cloud/dropbox.ts';
import { graphProviders } from './cloud/graph.ts';
import { pcloudProvider } from './cloud/pcloud.ts';
import { CONNECT_CALLBACK_PATH, registerConnectionRoutes } from './routes/connections.ts';
import { TransferEngine } from './storage/transfers.ts';
import { registerTransferRoutes } from './routes/transfers.ts';
import { registerMigrationRoutes } from './routes/migrations.ts';
import { registerImportRoutes } from './routes/imports.ts';
import { registerVersionRoutes } from './routes/versions.ts';
import { registerFavouriteRoutes } from './routes/favourites.ts';
import { registerTagRoutes } from './routes/tags.ts';
import { registerSmartFolderRoutes } from './routes/smartFolders.ts';
import { registerCommentRoutes } from './routes/comments.ts';
import { registerStorageRoutes } from './routes/storage.ts';
import { registerAppPasswordRoutes } from './routes/appPasswords.ts';
import { registerDavRoutes } from './dav/routes.ts';
import { registerShareTargetRoutes } from './routes/shareTarget.ts';
import { registerSettingsRoutes } from './routes/settings.ts';
import { registerRenameRoutes } from './routes/renames.ts';
import { registerDuplicateRoutes } from './routes/duplicates.ts';
import { DuplicateFinder } from './storage/duplicates.ts';
import { registerClientErrorRoutes } from './routes/clientErrors.ts';
import { DiskReserve, statfsSpace, type DiskSpaceProvider } from './storage/diskReserve.ts';

declare module 'fastify' {
  /**
   * `public`: reachable without a session (the allowlist in routeInventory.test.ts). `appPassword`: the WebDAV route
   * family (#157), authenticated by an app password over HTTP Basic instead of the session.
   */
  interface FastifyContextConfig { public?: boolean; appPassword?: boolean }
  interface FastifyInstance { deps: { config: Config; db: Db; pathTables: readonly PathTable[]; trashTables: readonly TrashTable[];
    thumbs: ThumbnailCache; disk: DiskReserve; connections: Connections; cloud: CloudConnections; transfers: TransferEngine; duplicates: DuplicateFinder;
    /** The extra roots' own index (files#449); only when FILES_EXTRA_ROOTS sets any. */
    roots?: RootsIndex } }
}

/** A member's own cloud connections as backends: `conn:<id>` resolves only among these, as do search and shares. */
export type Connections = (user: User) => Promise<ConnectedBackend[]>;

/**
 * The cloud providers the shard offers: each one whose client credentials are configured, with its fixed endpoints.
 * Google Drive (#149), Dropbox (#150), OneDrive and SharePoint over Microsoft Graph (#151), and pCloud (#211).
 */
export function configuredProviders(config: Config): Provider[] {
  return [...(config.google ? [googleDriveProvider(config.google)] : []), ...(config.dropbox ? [dropboxProvider(config.dropbox)] : []),
    ...(config.graph ? graphProviders(config.graph) : []), ...(config.pcloud ? [pcloudProvider(config.pcloud)] : [])];
}

export type AppDeps = { config: Config; db: Db; extend?: (app: FastifyInstance) => void;
  /** The providers members can connect; `configuredProviders` unless a test or the E2E server brings fake ones. */
  providers?: readonly Provider[];
  /** Time for token expiry and backoff; the system clock unless a test brings a fake one. */
  clock?: Clock;
  /** Path-dependent tables that moves and deletes cascade to; `PATH_TABLES` unless a test brings its own. */
  pathTables?: readonly PathTable[];
  /** Tables whose rows hang off a trash row and are purged with it; `TRASH_TABLES` unless a test brings its own. */
  trashTables?: readonly TrashTable[];
  /** The data volume's size and free bytes (#320); `statfs` unless a test brings a fake volume. */
  diskSpace?: DiskSpaceProvider;
  /** The member's cloud connections as backends; the `connections` rows unless a test brings its own backends. */
  connections?: Connections;
  logStream?: NodeJS.WritableStream;
  /** Observes every registered route (the test harness builds the route inventory from it). */
  onRoute?: (route: RouteOptions) => void };

export async function buildApp({ config, db, extend, logStream, onRoute, pathTables = PATH_TABLES, trashTables = TRASH_TABLES,
  connections, providers = configuredProviders(config), clock = systemClock, diskSpace = statfsSpace }: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.logLevel,
      ...(logStream ? { stream: logStream } : {}),
      redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
      // A public link's or a file request's token is a secret in the path (#147, #217); the log keeps only that it was one.
      serializers: { req: (req) => ({ method: req.method, path: req.url.split('?')[0]!.replace(/^\/([sr])\/[^/]*/, '/$1/<token>'), id: req.id }) },
    },
    trustProxy: (_address, hop) => hop < 1, // trust exactly one proxy hop (number form is not in the typings)
    bodyLimit: 1024 * 1024,
  });
  if (onRoute) app.addHook('onRoute', onRoute);
  app.setErrorHandler(errorHandler);
  await app.register(cookie, { secret: config.sessionSecret });
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"],
        fontSrc: ["'self'"], connectSrc: ["'self'"], imgSrc: ["'self'", 'blob:', 'data:'], mediaSrc: ["'self'", 'blob:'],
        frameAncestors: ["'none'"], objectSrc: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  });
  const disk = new DiskReserve({ dir: config.dataDir, db, setting: config.diskReserve, space: diskSpace });
  const thumbs = new ThumbnailCache({ db, dir: thumbsDir(config.dataDir), capBytes: config.thumbCacheBytes, timeoutMs: config.thumbTimeoutMs, disk });
  const cloud = new CloudConnections({ db, key: config.encryptionKey, providers, clock, pathTables,
    redirectUri: new URL(CONNECT_CALLBACK_PATH, config.publicUrl).href });
  const roots = openRootsIndex(config, disk);
  // No job, transfer or expiry touches an extra root (v1), so closing its database needs no ordering against them.
  if (roots) app.addHook('onClose', async () => { roots.db.close(); });
  const deps: FastifyInstance['deps'] = { config, db, pathTables, trashTables, thumbs, disk, cloud, ...(roots ? { roots } : {}),
    connections: connections ?? (async (user) => cloud.backends(user.id)), transfers: undefined as unknown as TransferEngine,
    duplicates: undefined as unknown as DuplicateFinder };
  deps.transfers = new TransferEngine(deps, app.log);
  deps.duplicates = new DuplicateFinder(deps, app.log);
  app.decorate('deps', deps);
  // listen() and inject() both wait for onReady, so no upload can be in flight while orphaned temp files are removed.
  app.addHook('onReady', async () => {
    await sweepUploadTemps(config.dataDir, app.log); await thumbs.sweep(app.log); await roots?.thumbs.sweep(app.log);
    clearReservations(db);
  });
  // Expiry starts once the sweep is done and is awaited on close, so it never runs against a closed database.
  let expiry: { stop(): Promise<void> } | undefined;
  let uploadExpiry: { stop(): Promise<void> } | undefined;
  app.addHook('onReady', async () => {
    expiry = scheduleTrashExpiry(app.deps, app.log);
    uploadExpiry = scheduleUploadExpiry(app.deps, app.log);
    // After the sweep, so a resumed transfer never races the removal of its own staged files (#152).
    app.deps.transfers.start();
  });
  app.addHook('onClose', async () => { await expiry?.stop(); await uploadExpiry?.stop(); await app.deps.transfers.stop(); await app.deps.duplicates.stop(); });

  registerGuard(app);
  await registerAuthRoutes(app);
  await registerSourceRoutes(app);
  await registerTrashRoutes(app);
  await registerUploadRoutes(app);
  await registerRecentRoutes(app);
  await registerSearchRoutes(app);
  await registerShareRoutes(app);
  // Wrong passwords per address count across public links and file requests together.
  const visitorAttempts = new AttemptLimiter(PASSWORD_PER_IP, PASSWORD_WINDOW_MS);
  await registerLinkRoutes(app, visitorAttempts);
  await registerFileRequestRoutes(app, visitorAttempts);
  await registerConnectionRoutes(app);
  await registerTransferRoutes(app);
  await registerRenameRoutes(app);
  await registerDuplicateRoutes(app);
  await registerMigrationRoutes(app);
  await registerImportRoutes(app);
  await registerVersionRoutes(app);
  await registerFavouriteRoutes(app);
  await registerTagRoutes(app);
  await registerSmartFolderRoutes(app);
  await registerCommentRoutes(app);
  await registerStorageRoutes(app);
  await registerAppPasswordRoutes(app);
  await registerDavRoutes(app);
  await registerShareTargetRoutes(app);
  await registerSettingsRoutes(app);
  await registerClientErrorRoutes(app);
  app.setNotFoundHandler((req, reply) => {
    if (!req.user) {
      return reply.status(401).send({ code: 'UNAUTHENTICATED' });
    }
    return reply.status(404).send({ code: 'NOT_FOUND' });
  });
  const purge = setInterval(() => { purgeExpired(db); cloud.purgeExpiredAttempts(); }, 3600_000);
  purge.unref();
  app.addHook('onClose', async () => clearInterval(purge));

  app.get('/healthz', { config: { public: true } }, async () => ({ status: 'ok' }));

  // SPA: static assets plus an index.html fallback for client-side routes. FILES_WEB_DIST is a layout
  // override (the container sets it), not a security setting. Registered last so every API route wins.
  const webDist = process.env.FILES_WEB_DIST ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', 'dist');
  if (existsSync(webDist)) {
    // Encapsulated so its onRoute hook marks exactly the static asset routes public (the bundle is not secret).
    await app.register(async (spa) => {
      spa.addHook('onRoute', (route) => { route.config = { ...route.config, public: true }; });
      await spa.register(fastifyStatic, { root: webDist, wildcard: false });
      spa.get('/*', { config: { public: true } }, (req, reply) => {
        // Decide on the decoded path: the router matches the raw URL, so /%61pi/... lands here.
        let path: string;
        try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
        catch { return reply.callNotFound(); } // malformed escape: not a page, answer through the not-found handler
        if (path.startsWith('/api/') || path.startsWith('/auth/')) return reply.callNotFound();
        return reply.sendFile('index.html');
      });
    });
  }

  extend?.(app);
  return app;
}
