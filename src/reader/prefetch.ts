/**
 * The next issue, fetched quietly near the end of this one so it opens at
 * once: kept with the recently read comics. Skipped when the device asks to
 * save data, for a comic already on the device, and for one too big for the
 * space allowed.
 */
import { dropbox } from '../lib/dropbox/api';
import { isOfflineCopy } from '../lib/offline';
import { cacheArchive, isArchiveCached } from '../lib/storage';
import type { FileEntry } from '../lib/types';

const started = new Set<string>();

/** Whether the browser says to go easy on data (Chrome's Data Saver, a phone's low-data mode). */
export function savingData(): boolean {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { connection?: { saveData?: boolean } }) : undefined;
  return nav?.connection?.saveData === true;
}

export async function prefetchComic(file: FileEntry, budgetMB: number): Promise<'fetched' | 'skipped'> {
  const budget = budgetMB * 1024 * 1024;
  // One comic shouldn't push out most of what's kept.
  if (started.has(file.hash) || savingData() || file.size > budget / 2) return 'skipped';
  started.add(file.hash);
  try {
    if ((await isArchiveCached(file.hash)) || (await isOfflineCopy(file.hash))) return 'skipped';
    const { bytes } = await dropbox.download(file.id, { expectedSize: file.size });
    await cacheArchive(file.hash, new Blob([bytes.slice().buffer as ArrayBuffer]), budget);
    return 'fetched';
  } catch {
    // Offline or interrupted: it can be tried again next time.
    started.delete(file.hash);
    return 'skipped';
  }
}
