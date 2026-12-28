import { openDb, type Db } from '../db.ts';
import { rootsDbPath, rootsThumbsDir } from '../paths.ts';
import type { Config } from '../config.ts';
import type { DiskReserve } from './diskReserve.ts';
import { rootMemberId } from './extraRoots.ts';
import { ThumbnailCache } from './thumbnails.ts';

export type RootsIndex = { db: Db; thumbs: ThumbnailCache };

/**
 * The index of the extra roots (files#449, factory #516): a database of its own with the same schema as files.db and
 * one pseudo member `root:<id>` per configured root, which the trash, name index, recents and thumbnail rows of that
 * root reference. Kept out of files.db on purpose: there every row of `users` is a person (member lists, the share
 * picker, quotas, the reindex command), and a pseudo member would leak into all of them. Nobody can sign in as one:
 * this database has no sessions route and no login writes to it. None without extra roots.
 */
export function openRootsIndex(config: Config, disk: DiskReserve): RootsIndex | undefined {
  if (config.extraRoots.length === 0) return undefined;
  const db = openDb(rootsDbPath(config.dataDir));
  const now = new Date().toISOString();
  const add = db.prepare(`INSERT INTO users (id, iss, sub, display_name, role, created_at, last_login)
    VALUES (?, 'files:extra-root', ?, ?, 'member', ?, ?) ON CONFLICT (id) DO UPDATE SET display_name = excluded.display_name`);
  db.transaction(() => { for (const r of config.extraRoots) add.run(rootMemberId(r.id), r.id, r.label, now, now); }).immediate();
  const thumbs = new ThumbnailCache({ db, dir: rootsThumbsDir(config.dataDir), capBytes: config.thumbCacheBytes,
    timeoutMs: config.thumbTimeoutMs, disk });
  return { db, thumbs };
}
