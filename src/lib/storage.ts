/**
 * Local persistence. IndexedDB holds the library cache (so Longbox opens
 * instantly and works offline), cover thumbnails and recently read archives.
 * Nothing here leaves the device; Dropbox is the shared copy.
 */
import { createStore, del, delMany, entries, get, keys, set, setMany, clear, type UseStore } from 'idb-keyval';
import { comicDataFromBlob, type ComicData } from './bigBlob';

let kvStore: UseStore | null = null;
let coverDb: UseStore | null = null;
let archiveDb: UseStore | null = null;
let cropDb: UseStore | null = null;

function kv(): UseStore {
  return (kvStore ??= createStore('longbox-kv', 'kv'));
}
function covers(): UseStore {
  return (coverDb ??= createStore('longbox-covers', 'covers'));
}
function crops(): UseStore {
  return (cropDb ??= createStore('longbox-note-crops', 'crops'));
}
function archives(): UseStore {
  return (archiveDb ??= createStore('longbox-archives', 'archives'));
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  try {
    return await get<T>(key, kv());
  } catch {
    return undefined;
  }
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  try {
    await set(key, value, kv());
  } catch {
    /* private mode or quota: the app still works, just without the cache */
  }
}

export async function kvSetMany(items: Array<[string, unknown]>): Promise<void> {
  try {
    await setMany(items, kv());
  } catch {
    /* ignore */
  }
}

export async function kvDelMany(keys: string[]): Promise<void> {
  try {
    await delMany(keys, kv());
  } catch {
    /* ignore */
  }
}

export async function kvClear(): Promise<void> {
  try {
    await clear(kv());
  } catch {
    /* ignore */
  }
}

// --- Images of the boxes notes are about ---

export interface StoredCrop {
  /** When it was made (the note's crop stamp). */
  at: number;
  blob: Blob;
}

export async function getNoteCrop(id: string): Promise<StoredCrop | undefined> {
  try {
    return await get<StoredCrop>(id, crops());
  } catch {
    return undefined;
  }
}

export async function putNoteCrop(id: string, crop: StoredCrop): Promise<void> {
  try {
    await set(id, crop, crops());
  } catch {
    /* ignore */
  }
}

export async function clearNoteCrops(): Promise<void> {
  try {
    await clear(crops());
  } catch {
    /* ignore */
  }
}

// --- Covers -----------------------------------------------------------------

export async function getCoverBlob(hash: string): Promise<Blob | undefined> {
  try {
    return await get<Blob>(hash, covers());
  } catch {
    return undefined;
  }
}

export async function putCoverBlob(hash: string, blob: Blob): Promise<void> {
  try {
    await set(hash, blob, covers());
  } catch {
    /* ignore */
  }
}

export async function removeCoverBlob(hash: string): Promise<void> {
  try {
    await del(hash, covers());
  } catch {
    /* ignore */
  }
}

/** Content hashes of every cover kept on this device. */
export async function listCoverHashes(): Promise<Set<string>> {
  try {
    return new Set((await keys<string>(covers())).map(String));
  } catch {
    return new Set();
  }
}

export async function clearCovers(): Promise<void> {
  try {
    await clear(covers());
  } catch {
    /* ignore */
  }
}

// --- Archive cache (least recently used) -----------------------------------

interface ArchiveIndexEntry {
  hash: string;
  size: number;
  usedAt: number;
}

const ARCHIVE_INDEX = 'archiveIndex';

export async function getCachedArchive(hash: string): Promise<ComicData | null> {
  try {
    const blob = await get<Blob>(hash, archives());
    if (!blob) return null;
    const index = (await kvGet<ArchiveIndexEntry[]>(ARCHIVE_INDEX)) ?? [];
    const hit = index.find((e) => e.hash === hash);
    if (hit) {
      hit.usedAt = Date.now();
      await kvSet(ARCHIVE_INDEX, index);
    }
    return await comicDataFromBlob(blob);
  } catch {
    return null;
  }
}

/** Keep an archive for offline reading. Pass a Blob made before the bytes were handed to a worker. */
export async function cacheArchive(hash: string, blob: Blob, budgetBytes: number): Promise<void> {
  if (budgetBytes <= 0 || blob.size > budgetBytes) return;
  try {
    let index = ((await kvGet<ArchiveIndexEntry[]>(ARCHIVE_INDEX)) ?? []).filter((e) => e.hash !== hash);
    index.push({ hash, size: blob.size, usedAt: Date.now() });
    index.sort((a, b) => b.usedAt - a.usedAt);
    let total = 0;
    const keep: ArchiveIndexEntry[] = [];
    for (const e of index) {
      if (total + e.size <= budgetBytes) {
        keep.push(e);
        total += e.size;
      } else {
        await del(e.hash, archives());
      }
    }
    index = keep;
    await set(hash, blob, archives());
    await kvSet(ARCHIVE_INDEX, index);
  } catch {
    /* quota exceeded: skip caching */
  }
}

export async function archiveCacheUsage(): Promise<{ count: number; bytes: number }> {
  const index = (await kvGet<ArchiveIndexEntry[]>(ARCHIVE_INDEX)) ?? [];
  return { count: index.length, bytes: index.reduce((n, e) => n + e.size, 0) };
}

export async function isArchiveCached(hash: string): Promise<boolean> {
  const index = (await kvGet<ArchiveIndexEntry[]>(ARCHIVE_INDEX)) ?? [];
  return index.some((e) => e.hash === hash);
}

export async function clearArchives(): Promise<void> {
  try {
    await clear(archives());
    await kvSet(ARCHIVE_INDEX, []);
  } catch {
    /* ignore */
  }
}

export async function listCachedArchiveHashes(): Promise<Set<string>> {
  try {
    const all = await entries<string, Blob>(archives());
    return new Set(all.map(([k]) => k));
  } catch {
    return new Set();
  }
}
