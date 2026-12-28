import { existsSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { z } from 'zod';
import type { CollisionPolicy, Entry, ThumbSize } from '@files/shared';
import { AppError } from '../errors.ts';
import type { ByteRange, StorageBackend, WriteOptions } from './backend.ts';
import type { LocalBackend } from './local.ts';
import { normalizeHomePath } from './resolveInRoot.ts';

/**
 * Further folders beside the homes (files#449, factory #516). Generic, so a standalone Files can offer any folder; the
 * shard's package sets two (its shared folder rw, every app's data ro). Each is the source `root:<id>`, only ever for
 * the admin: anyone else gets SOURCE_NOT_FOUND like an unknown source. `mode: "ro"` is read access (every change
 * FORBIDDEN, in the route and in the backend). `hide` names top-level entries that are neither listed nor reachable
 * (the shard's app data holds Files' own data dir, with every member's home). Not shared, linked, requested or served
 * over WebDAV in v1: only the source routes and nothing else resolve it (resolveSource.ts `{ roots: true }`).
 * Its rows (trash, name index, recents, thumbnails) hang off the pseudo member `root:<id>` in the roots' own database
 * (rootsIndex.ts), never in files.db.
 */
export type ExtraRoot = { id: string; label: string; path: string; mode: 'ro' | 'rw'; hide: readonly string[] };

// local.ts INTERNAL, not imported: the config must not load the storage layer.
const INTERNAL_NAME = '.files';
const Name = z.string().min(1).max(255).refine((s) => s !== '.' && s !== '..' && !s.includes('/') && !s.includes('\\') && s !== INTERNAL_NAME,
  'must be one plain name');
const Root = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'must be 1-64 of A-Z a-z 0-9 _ -'),
  label: z.string().trim().min(1).max(64),
  path: z.string().refine((p) => isAbsolute(p), 'must be an absolute path'),
  mode: z.enum(['ro', 'rw']),
  hide: z.array(Name).max(64).default([]),
}).strict();

/** The pseudo member of an extra root in the roots' database; member ids are UUIDs, so it never collides. */
export const rootMemberId = (id: string): string => `root:${id}`;

const inside = (a: string, b: string) => a === b || a.startsWith(b.endsWith(sep) ? b : b + sep);

/** The parsed list, or the problems; unset is none. Every path must be an existing folder apart from the data dir. */
export function parseExtraRoots(raw: string | undefined, dataDir: string): ExtraRoot[] | { problems: string[] } {
  if (raw === undefined) return [];
  let json: unknown;
  try { json = JSON.parse(raw); }
  catch (e) { return { problems: [`must be a JSON list (${(e as Error).message})`] }; } // handled: reported, the start stops
  const r = z.array(Root).max(16).safeParse(json);
  if (!r.success) return { problems: r.error.issues.map((i) => `${i.path.join('.') || '(list)'}: ${i.message}`) };
  const problems: string[] = [];
  const ids = new Set<string>();
  // The data dir may not exist yet (it is created at start); then the configured path is compared.
  const data = existsSync(dataDir) ? realpathSync(dataDir) : resolve(dataDir);
  const out: ExtraRoot[] = [];
  for (const [i, root] of r.data.entries()) {
    if (ids.has(root.id)) problems.push(`${i}.id: ${root.id} is used twice`);
    ids.add(root.id);
    let real: string;
    try {
      real = realpathSync(root.path);
      if (!statSync(real).isDirectory()) { problems.push(`${i}.path: ${root.path} is not a folder`); continue; }
    } catch (e) { // handled: reported, the start stops
      problems.push(`${i}.path: ${root.path}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
      continue;
    }
    if (inside(real, data) || inside(data, real)) problems.push(`${i}.path: ${root.path} overlaps FILES_DATA_DIR`);
    out.push({ id: root.id, label: root.label, path: real, mode: root.mode, hide: root.hide });
  }
  return problems.length ? { problems } : out;
}

/**
 * An extra root as a backend: the home backend on the folder (every path through resolveInRoot, symlinks refused, the
 * trash in `<root>/.files`), minus the hidden names, and in `ro` without any change.
 */
export class RootBackend implements StorageBackend {
  private hidden: ReadonlySet<string>;
  constructor(private inner: LocalBackend, private root: ExtraRoot) { this.hidden = new Set(root.hide); }

  // Hidden entries answer like ones that do not exist, at any spelling the path normalises to.
  private visible(p: string): string {
    const n = normalizeHomePath(p);
    const first = n.split('/')[1];
    if (first !== undefined && this.hidden.has(first)) throw new AppError('NOT_FOUND');
    return n;
  }
  private writable(...paths: string[]): string[] {
    if (this.root.mode !== 'rw') throw new AppError('FORBIDDEN');
    return paths.map((p) => this.visible(p));
  }

  async list(p: string, cursor?: string, limit?: number): Promise<{ entries: Entry[]; next?: string }> {
    const n = this.visible(p);
    const r = await this.inner.list(n, cursor, limit);
    return n === '/' ? { ...r, entries: r.entries.filter((e) => !this.hidden.has(e.name)) } : r;
  }
  stat(p: string): Promise<Entry> { return this.inner.stat(this.visible(p)); }
  read(p: string, range?: ByteRange | ((size: number) => ByteRange | undefined)) { return this.inner.read(this.visible(p), range); }
  thumbnail(p: string, size: ThumbSize): Promise<Readable | null> { return this.inner.thumbnail(this.visible(p), size); }
  write(p: string, body: Readable, opts: WriteOptions): Promise<Entry> {
    const [n] = this.writable(p);
    return this.inner.write(n!, body, opts);
  }
  mkdir(p: string): Promise<Entry> { return this.inner.mkdir(this.writable(p)[0]!); }
  move(from: string, to: string, onCollision: CollisionPolicy): Promise<Entry> {
    const [f, t] = this.writable(from, to);
    return this.inner.move(f!, t!, onCollision);
  }
  copy(from: string, to: string, onCollision: CollisionPolicy): Promise<Entry> {
    const [f, t] = this.writable(from, to);
    return this.inner.copy(f!, t!, onCollision);
  }
  delete(paths: readonly string[]): Promise<void> { return this.inner.delete(this.writable(...paths)); }
}
