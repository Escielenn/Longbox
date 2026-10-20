/** Following comics that moved or were re-uploaded: their reading records, corrections and bookmarks. */
import type { Bookmark, ComicOverride, FileEntry, ReadingRecord } from '../types';
import { bookmarkKey } from './shared';

/** Re-attach bookmarks to files whose Dropbox id changed, the same way reading records follow them. */
export function relinkBookmarks(files: FileEntry[], bookmarks: Record<string, Bookmark>): Record<string, Bookmark> | null {
  const ids = new Set(files.map((f) => f.id));
  const byHash = new Map(files.map((f) => [f.hash, f]));
  const byPath = new Map(files.map((f) => [f.pathLower, f]));
  const patch: Record<string, Bookmark> = {};
  for (const b of Object.values(bookmarks)) {
    if (!b || b.deleted || ids.has(b.f)) continue;
    const target = (b.h && byHash.get(b.h)) || (b.p && byPath.get(b.p.toLowerCase()));
    if (!target) continue;
    const key = bookmarkKey(target.id, b.page);
    if (!bookmarks[key] && !patch[key]) patch[key] = { ...b, f: target.id, h: target.hash, p: target.path };
  }
  return Object.keys(patch).length ? patch : null;
}

export interface Relinked {
  reading: Record<string, ReadingRecord>;
  overrides: Record<string, ComicOverride>;
  /** Old file ids whose records all moved, to prune. */
  moved: string[];
}

/**
 * Moves reading records and corrections left under Dropbox file ids that are
 * gone onto the files that replaced them: a comic deleted and uploaded again,
 * or restored from backup, comes back with a new id. A record follows the file
 * now at the same path, or failing that the one file with the same content.
 * `prev` is the file list from before the scan, which knows where each
 * vanished id was; records that carry their own path and hash work without it.
 * Only files that were inside the folders still being scanned count as gone:
 * a folder you stopped including keeps its records where they are.
 */
export function relinkMovedFiles(
  prev: FileEntry[],
  next: FileEntry[],
  reading: Record<string, ReadingRecord>,
  overrides: Record<string, ComicOverride>,
  roots?: string[],
): Relinked | null {
  const nextIds = new Set(next.map((f) => f.id));
  const prevById = new Map(prev.map((f) => [f.id, f]));
  const scanned = (path: string | undefined) =>
    !roots || (!!path && roots.some((r) => r === '/' || path.toLowerCase().startsWith(`${r.toLowerCase()}/`)));
  const orphans = new Set(
    [...Object.keys(reading), ...Object.keys(overrides)].filter(
      (id) => !nextIds.has(id) && scanned(prevById.get(id)?.path ?? reading[id]?.p ?? overrides[id]?.p),
    ),
  );
  if (!orphans.size) return null;
  const byPath = new Map(next.map((f) => [f.pathLower, f]));
  const byHash = new Map<string, FileEntry[]>();
  for (const f of next) {
    const list = byHash.get(f.hash);
    if (list) list.push(f);
    else byHash.set(f.hash, [f]);
  }
  const targetFor = (oldId: string, h: string | undefined, p: string | undefined, taken: (f: FileEntry) => boolean): FileEntry | null => {
    const was = prevById.get(oldId);
    const path = was?.pathLower ?? p?.toLowerCase();
    const atPath = path ? byPath.get(path) : undefined;
    // The file now at the old path, unless it already has records of its own.
    if (atPath) return taken(atPath) ? null : atPath;
    const hash = was?.hash ?? h;
    const same = hash ? (byHash.get(hash) ?? []).filter((f) => !taken(f)) : [];
    return same.length === 1 ? same[0] : null;
  };

  const readingOut: Record<string, ReadingRecord> = {};
  const overridesOut: Record<string, ComicOverride> = {};
  const movedReading = new Set<string>();
  const movedOverrides = new Set<string>();
  for (const id of orphans) {
    const rec = reading[id];
    if (rec) {
      const t = targetFor(id, rec.h, rec.p, (f) => !!reading[f.id] || !!readingOut[f.id]);
      if (t) {
        readingOut[t.id] = { ...rec, h: t.hash, p: t.path };
        movedReading.add(id);
      }
    }
    const ov = overrides[id];
    if (ov) {
      // Corrections saved before they carried a path follow the reading record's.
      const t = targetFor(id, ov.h ?? rec?.h, ov.p ?? rec?.p, (f) => !!overrides[f.id] || !!overridesOut[f.id]);
      if (t) {
        overridesOut[t.id] = { ...ov, h: t.hash, p: t.path };
        movedOverrides.add(id);
      }
    }
  }
  const moved = [...orphans].filter((id) => (!reading[id] || movedReading.has(id)) && (!overrides[id] || movedOverrides.has(id)) && (movedReading.has(id) || movedOverrides.has(id)));
  if (!movedReading.size && !movedOverrides.size) return null;
  return { reading: readingOut, overrides: overridesOut, moved };
}

/**
 * Re-attach reading records to files whose Dropbox id changed (deleted and
 * re-uploaded, or restored from backup) by matching content hash, then path.
 */
export function relinkReading(files: FileEntry[], reading: Record<string, ReadingRecord>): Record<string, ReadingRecord> | null {
  const ids = new Set(files.map((f) => f.id));
  const orphans = Object.entries(reading).filter(([id]) => !ids.has(id));
  if (!orphans.length) return null;
  const byHash = new Map<string, FileEntry>();
  const byPath = new Map<string, FileEntry>();
  for (const f of files) {
    if (!reading[f.id]) {
      byHash.set(f.hash, f);
      byPath.set(f.pathLower, f);
    }
  }
  const patch: Record<string, ReadingRecord> = {};
  for (const [, rec] of orphans) {
    const target = (rec.h && byHash.get(rec.h)) || (rec.p && byPath.get(rec.p.toLowerCase()));
    if (target && !patch[target.id]) patch[target.id] = { ...rec, h: target.hash, p: target.path };
  }
  return Object.keys(patch).length ? patch : null;
}
