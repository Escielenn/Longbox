/**
 * Keeping metadata.json from growing forever: what Longbox learned about a
 * file (its tags, page count, cover choice) goes a month after the file
 * leaves your folders. A file that comes back sooner keeps all of it.
 *
 * Each device notes, for itself, since when its scans haven't found a file;
 * the device whose month runs out first drops the record and leaves a
 * tombstone in metadata.json, so the others drop it too rather than putting
 * it back when they merge.
 */
import type { ComicMeta, SyncedMeta } from './types';

const DAY = 24 * 60 * 60 * 1000;
/** How long a file can be gone before what Longbox learned about it goes. */
export const GONE_FOR = 30 * DAY;
/** How long a dropped record's tombstone stays, for devices that were away a while. */
export const TOMBSTONE_FOR = 180 * DAY;
/** metadata.json this big earns a word in Settings: Dropbox takes files up to 150 MB from Longbox. */
export const META_WARN_BYTES = 50 * 1024 * 1024;

/** When a record last changed: the last look inside the file, or the last cover choice. */
export function metaStamp(m: ComicMeta): number {
  return Math.max(m.scannedAt ?? 0, m.customCoverAt ?? m.customCover ?? 0);
}

export interface PruneResult {
  /** The same object when nothing was dropped. */
  meta: SyncedMeta;
  /** Since when this device's scans haven't found each file still on record, by content hash. */
  missing: Record<string, number>;
  /** How many records went. */
  dropped: number;
}

/**
 * After a complete scan: note the files on record that the scan didn't find,
 * forget the ones it found again, and drop the records of those gone a month.
 * Old tombstones go too.
 */
export function pruneMeta(meta: SyncedMeta, present: ReadonlySet<string>, missing: Readonly<Record<string, number>>, now: number): PruneResult {
  const marks: Record<string, number> = {};
  let comics: Record<string, ComicMeta> | null = null;
  let pruned: Record<string, number> | null = null;
  let dropped = 0;
  for (const hash of Object.keys(meta.comics)) {
    if (present.has(hash)) continue;
    const since = Math.min(missing[hash] ?? now, now);
    if (now - since < GONE_FOR) {
      marks[hash] = since;
      continue;
    }
    comics ??= { ...meta.comics };
    pruned ??= { ...(meta.pruned ?? {}) };
    delete comics[hash];
    pruned[hash] = now;
    dropped++;
  }
  for (const [hash, at] of Object.entries(pruned ?? meta.pruned ?? {})) {
    if (now - at <= TOMBSTONE_FOR) continue;
    pruned ??= { ...(meta.pruned ?? {}) };
    delete pruned[hash];
  }
  if (!comics && !pruned) return { meta, missing: marks, dropped };
  const out: SyncedMeta = { ...meta, comics: comics ?? meta.comics };
  if (pruned && Object.keys(pruned).length) out.pruned = pruned;
  else delete out.pruned;
  return { meta: out, missing: marks, dropped };
}

/** Whether two sets of marks say the same. */
export function sameMarks(a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => a[k] === b[k]);
}

/**
 * Records under a tombstone go unless written after it (the file came back
 * and was looked at again), and then the tombstone goes instead.
 */
export function settlePruned(comics: Record<string, ComicMeta>, pruned: Record<string, number>): { comics: Record<string, ComicMeta>; pruned: Record<string, number> } {
  let kept = comics;
  let tombs = pruned;
  for (const [hash, at] of Object.entries(pruned)) {
    const m = comics[hash];
    if (!m) continue;
    if (metaStamp(m) <= at) {
      if (kept === comics) kept = { ...comics };
      delete kept[hash];
    } else {
      if (tombs === pruned) tombs = { ...pruned };
      delete tombs[hash];
    }
  }
  return { comics: kept, pruned: tombs };
}
