import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Access } from '@files/shared';
import { AppError } from '../errors.ts';
import { requireUser } from '../auth/guard.ts';
import { homeRoot } from '../paths.ts';
import { getUser, type User } from '../users.ts';
import type { StorageBackend } from './backend.ts';
import { LocalBackend } from './local.ts';
import { grantedShare, ShareBackend, type ShareRow } from './shares.ts';
import { RootBackend, rootMemberId } from './extraRoots.ts';

export type { Access };
export type ResolvedSource = { backend: StorageBackend; access: Access };
export type SourceRef = { kind: 'home' } | { kind: 'conn'; id: string } | { kind: 'share'; id: string } | { kind: 'root'; id: string };

const REF_ID = /^[A-Za-z0-9_-]{1,64}$/;

// Exact grammar, no normalisation: anything else is unknown, never a fallback to home (#95).
export function parseSource(source: string): SourceRef {
  if (source === 'home') return { kind: 'home' };
  const m = /^(conn|share|root):(.*)$/.exec(source);
  if (m && REF_ID.test(m[2]!)) return { kind: m[1] as 'conn' | 'share' | 'root', id: m[2]! };
  throw new AppError('SOURCE_NOT_FOUND');
}

// #148: only among the caller's own connections, so another member's connection is SOURCE_NOT_FOUND like an unknown id.
// The member has full access to their own cloud account.
async function resolveConnection(deps: FastifyInstance['deps'], user: User, id: string): Promise<ResolvedSource> {
  const conn = (await deps.connections(user)).find((c) => c.id === id);
  if (!conn) throw new AppError('SOURCE_NOT_FOUND');
  return { backend: conn.backend, access: 'edit' };
}

/**
 * The home of `userId`, with that member's rows. Only the caller's home or a share's owner's home is ever built for
 * file access; the admin's member list builds other homes only to measure their usage (#156).
 */
export function homeOf(deps: FastifyInstance['deps'], userId: string): LocalBackend {
  const { config, db, pathTables, trashTables, thumbs, disk } = deps;
  return new LocalBackend(homeRoot(config.dataDir, userId), { db, userId, pathTables, trashTables, thumbs, disk, versions: config.versions,
    etagKey: config.etagKey });
}

// The owner's own source behind a share or a public link (#147), reached on the server: their home, or their cloud
// connection (#148). A connection the owner has unlinked leaves the share orphaned; it never falls back to another
// source (#95).
export async function ownerSource(deps: FastifyInstance['deps'], row: Pick<ShareRow, 'id' | 'owner_id' | 'source'>): Promise<StorageBackend> {
  if (row.source === 'home') return homeOf(deps, row.owner_id);
  const ref = parseSource(row.source);
  const owner = getUser(deps.db, row.owner_id);
  if (ref.kind !== 'conn' || !owner) throw new Error(`share ${row.id} has an invalid source ${row.source}`);
  const conn = (await deps.connections(owner)).find((c) => c.id === ref.id);
  if (!conn) throw new AppError('SHARE_ORPHANED');
  return conn.backend;
}

// #146: the share row granted to the caller, read again on every request; its access level comes from the row. A
// share of someone else, an unknown id and a revoked share are all SOURCE_NOT_FOUND; a deleted target is SHARE_ORPHANED.
async function resolveShare(deps: FastifyInstance['deps'], user: User, id: string): Promise<ResolvedSource> {
  const row = grantedShare(deps.db, id, user.id);
  if (!row) throw new AppError('SOURCE_NOT_FOUND');
  if (row.orphaned_at !== null) throw new AppError('SHARE_ORPHANED');
  return { backend: new ShareBackend(await ownerSource(deps, row), row.path, row.type), access: row.access };
}

/** The caller's own home. Used by `resolveSource` and by the trash routes, which exist only for the home. */
export function homeBackend(req: FastifyRequest): LocalBackend {
  const { user } = requireUser(req);
  return homeOf(req.server.deps, user.id);
}

/**
 * Every source the caller can search, home first: their home and each of their own cloud connections (#148 fills
 * `connections`). Sources shared with the caller are not searched (DECISIONS, #146).
 */
export async function searchableSources(req: FastifyRequest): Promise<{ source: string; backend: StorageBackend }[]> {
  const { user } = requireUser(req);
  const conns = await req.server.deps.connections(user);
  return [{ source: 'home', backend: homeBackend(req) }, ...conns.map((c) => ({ source: `conn:${c.id}`, backend: c.backend }))];
}

/**
 * An extra root (files#449, factory #516) for the admin: the folder of `FILES_EXTRA_ROOTS` with that id, read access
 * for `ro`. Anyone else, and an id that is not configured, get SOURCE_NOT_FOUND like any unknown source. Its rows
 * (trash, thumbnails, name index) hang off the pseudo member `root:<id>`, which no login can become (ids are hashes).
 */
function resolveRoot(deps: FastifyInstance['deps'], user: User, id: string): ResolvedSource {
  const root = deps.config.extraRoots.find((r) => r.id === id);
  if (!root || user.role !== 'admin') throw new AppError('SOURCE_NOT_FOUND');
  if (!deps.roots) throw new Error('extra roots are configured, but the app was built without their index');
  const { config, pathTables, trashTables, disk } = deps;
  const { db, thumbs } = deps.roots; // never files.db: the pseudo member exists only in the roots' own database
  const inner = new LocalBackend(root.path, { db, userId: rootMemberId(root.id), pathTables, trashTables, thumbs, disk,
    versions: config.versions, etagKey: config.etagKey });
  return { backend: new RootBackend(inner, root), access: root.mode === 'rw' ? 'edit' : 'read' };
}

/**
 * The one place a source id becomes a backend and the caller's access level. Routes never build a backend.
 * Extra roots `root:<id>` only with `{ roots: true }`, which only the source routes pass (list, stat, content,
 * thumbnail, zip and the changes). Every other route refuses `root:*` with SOURCE_NOT_FOUND (deny by default: no
 * share, link, file request, transfer, favourite, tag, comment or version reaches an extra root in v1).
 */
export async function resolveSource(req: FastifyRequest, source: string, opts: { roots?: boolean } = {}): Promise<ResolvedSource> {
  const { user } = requireUser(req);
  if (opts.roots) {
    const ref = parseSource(source);
    if (ref.kind === 'root') return resolveRoot(req.server.deps, user, ref.id);
  }
  return sourceFor(req.server.deps, user, source);
}

/**
 * The same resolution for a member without a request: a transfer job (#152) resolves its sources again for every item,
 * also after a restart, so an unlinked connection or a revoked share stops it like it stops a request.
 */
export async function sourceFor(deps: FastifyInstance['deps'], user: User, source: string): Promise<ResolvedSource> {
  const ref = parseSource(source);
  switch (ref.kind) {
    case 'home': return { backend: homeOf(deps, user.id), access: 'edit' };
    case 'conn': return resolveConnection(deps, user, ref.id);
    case 'share': return resolveShare(deps, user, ref.id);
    case 'root': throw new AppError('SOURCE_NOT_FOUND'); // only resolveSource(…, { roots: true })
  }
}
