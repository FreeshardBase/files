import { join } from 'node:path';

// The single data root (spec 3.6): every location under FILES_DATA_DIR is derived here and nowhere else.
// userId is the internal UUID from the users table, never user input.

export const dbPath = (dataDir: string): string => join(dataDir, 'files.db');

export const homesDir = (dataDir: string): string => join(dataDir, 'homes');

export const homeRoot = (dataDir: string, userId: string): string => join(homesDir(dataDir), userId);

/** The thumbnail cache (#144): beside the homes, so no user path can reach it. */
export const thumbsDir = (dataDir: string): string => join(dataDir, 'thumbs');

/**
 * The index of the extra roots (files#449, factory #516): its own database and thumbnail cache, so the pseudo members
 * `root:<id>` its rows hang off never appear in files.db (no member list, share picker or login sees them).
 */
export const rootsDir = (dataDir: string): string => join(dataDir, 'roots');
export const rootsDbPath = (dataDir: string): string => join(rootsDir(dataDir), 'roots.db');
export const rootsThumbsDir = (dataDir: string): string => join(rootsDir(dataDir), 'thumbs');
