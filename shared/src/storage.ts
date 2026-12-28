import { z } from 'zod';
import type { ErrorCode } from './errors.ts';

// The storage overview and per-member quotas (#156).

/** A shard quota in bytes; `null` removes it (no quota, only the disk limits). */
export const QuotaBytes = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/** Body of `PUT /api/v1/admin/members/:id/quota`. */
export const SetQuotaRequest = z.strictObject({ quotaBytes: QuotaBytes.nullable() });
export type SetQuotaRequest = z.infer<typeof SetQuotaRequest>;

/** A member's internal user id (a UUID). */
export const MemberId = z.uuid();

/**
 * Bytes under a member's home, all of which count towards the quota: the files themselves, the trash, kept versions,
 * and uploads in progress (staged tus bytes and interrupted copies). `total` is their sum.
 */
export type HomeUsage = { files: number; trash: number; versions: number; uploads: number; total: number };

/**
 * One of the caller's unfinished tus uploads into their home (#233), from `GET /api/v1/uploads`: `offset` of `length`
 * bytes have arrived; until `expiresAt` it reserves the rest of the quota.
 */
export type OpenUpload = { id: string; path: string; length: number; offset: number; expiresAt: string };
export type OpenUploadList = { items: OpenUpload[] };

/** A folder of the home and the bytes of every file beneath it. */
export type LargeFolder = { path: string; size: number };

/** A cloud provider's own figures for the account: `total` is missing where the account has no limit. */
export type ProviderQuota = { used: number; total?: number };

/**
 * One of the caller's connections: its provider quota (`null`: the provider reports no usage, shown as unknown, #205),
 * or the error code asking for it gave.
 */
export type ConnectionUsage = { source: string; quota?: ProviderQuota | null; error?: { code: ErrorCode } };

/**
 * `GET /api/v1/storage`: the caller's own usage per source. `home.free` (files#439, factory #478) is what the caller may
 * still store: the smaller of the rest of their quota and the bytes left on the shard's disk above the reserve, never
 * below 0. It is the only figure derived from the disk a member gets; the disk's size and reserve stay the admin's (#320).
 */
export type StorageOverview = {
  home: { usage: HomeUsage; quota: number | null; free: number; largest: LargeFolder[] };
  connections: ConnectionUsage[];
  /**
   * The extra roots (files#449, factory #516) with their bytes: only for the admin and only where FILES_EXTRA_ROOTS sets
   * any. Anyone else gets the overview without the key, exactly as before.
   */
  roots?: RootUsage[];
};

/**
 * An extra root of `FILES_EXTRA_ROOTS` (files#449, factory #516) as the admin sees it: its source `root:<id>`, its label
 * and the access it gives (`read` for `mode: "ro"`). `GET /api/v1/roots` lists them for the sidebar, empty for anyone
 * but the admin.
 */
export type RootInfo = { source: string; label: string; access: 'read' | 'edit' };
export type RootList = { items: RootInfo[] };
/** An extra root in the storage overview: the bytes of its regular files, the hidden names not counted (no file twice). */
export type RootUsage = RootInfo & { used: number };

/**
 * `GET /api/v1/admin/disk` (#320): the data volume's size and free bytes, the reserve Files keeps free on it (writes that
 * would leave less are STORAGE_FULL), the admin's `FILES_DISK_RESERVE` as given (`null`: the default, max(5 GiB, 5 %)),
 * `defaultMin`, the default's fixed minimum in bytes (shown in the default's sentence, formatted like every size, #388),
 * and `warning` from 90 % used or once the free bytes are down to the reserve.
 */
export type DiskStatus = { total: number; free: number; reserve: number; setting: string | null; defaultMin: number; warning: boolean };

/** One member on the admin page: their shard usage and quota. */
export type MemberUsage = { id: string; displayName: string; email?: string; role: 'admin' | 'member'; used: number; quota: number | null };
export type MemberUsageList = { items: MemberUsage[] };
