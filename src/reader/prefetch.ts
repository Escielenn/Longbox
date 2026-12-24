/**
 * The next issue, fetched quietly near the end of this one so it opens at
 * once: kept with the recently read comics. Skipped when the device asks to
 * save data, for a comic already on the device, for one too big for the space
 * allowed, and for one a phone would ask about before opening. Turning to it
 * while it's still on its way waits for it rather than downloading it twice;
 * closing the reader stops it.
 */
import { blobFromBytes } from '../lib/bigBlob';
import { phoneLike } from '../lib/device';
import { dropbox } from '../lib/dropbox/api';
import { isOfflineCopy } from '../lib/offline';
import { cacheArchive, isArchiveCached } from '../lib/storage';
import type { FileEntry } from '../lib/types';
import { PHONE_CONFIRM_BYTES } from './openComic';

const started = new Set<string>();

interface Inflight {
  got: Promise<{ bytes: Uint8Array; copy: Blob } | null>;
  loaded: number;
  total: number;
  listeners: Set<(loaded: number, total: number) => void>;
  abort: AbortController;
  /** Readers waiting for it. */
  waiting: number;
}
const inflight = new Map<string, Inflight>();

/** Whether the browser says to go easy on data (Chrome's Data Saver, a phone's low-data mode). */
export function savingData(): boolean {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { connection?: { saveData?: boolean } }) : undefined;
  return nav?.connection?.saveData === true;
}

export async function prefetchComic(file: FileEntry, budgetMB: number): Promise<'fetched' | 'skipped'> {
  const budget = budgetMB * 1024 * 1024;
  // One comic shouldn't push out most of what's kept.
  if (started.has(file.hash) || savingData() || file.size > budget / 2) return 'skipped';
  if (phoneLike() && file.size > PHONE_CONFIRM_BYTES) return 'skipped';
  started.add(file.hash);
  try {
    if ((await isArchiveCached(file.hash)) || (await isOfflineCopy(file.hash))) return 'skipped';
    const job: Inflight = { got: Promise.resolve(null), loaded: 0, total: file.size, listeners: new Set(), abort: new AbortController(), waiting: 0 };
    job.got = dropbox
      .download(file.id, {
        expectedSize: file.size,
        signal: job.abort.signal,
        onProgress: (loaded, total) => {
          job.loaded = loaded;
          job.total = total || file.size;
          for (const fn of job.listeners) fn(job.loaded, job.total);
        },
      })
      // Copied for keeping before a reader waiting for it hands the bytes to its worker.
      .then(
        ({ bytes }) => ({ bytes, copy: blobFromBytes(bytes) }),
        () => null,
      );
    inflight.set(file.hash, job);
    const got = await job.got;
    inflight.delete(file.hash);
    if (!got) {
      // Offline, interrupted or stopped: it can be tried again next time.
      started.delete(file.hash);
      return 'skipped';
    }
    await cacheArchive(file.hash, got.copy, budget);
    return 'fetched';
  } catch {
    started.delete(file.hash);
    return 'skipped';
  }
}

/**
 * The comic, if it's being fetched ahead now: resolves with its bytes when it
 * arrives (null if it doesn't, or `signal` gives up first). Null straight away
 * when there's no such fetch. A copy is kept already; there's no need to keep one.
 */
export function joinPrefetch(hash: string, onProgress: (loaded: number, total: number) => void, signal: AbortSignal): Promise<Uint8Array | null> | null {
  const job = inflight.get(hash);
  if (!job || signal.aborted) return null;
  job.waiting++;
  job.listeners.add(onProgress);
  onProgress(job.loaded, job.total);
  return new Promise((resolve) => {
    let settled = false;
    const done = (bytes: Uint8Array | null) => {
      if (settled) return;
      settled = true;
      job.waiting--;
      job.listeners.delete(onProgress);
      resolve(bytes);
    };
    signal.addEventListener('abort', () => done(null), { once: true });
    void job.got.then((got) => done(got?.bytes ?? null));
  });
}

/** The reader closed: stop fetching what no reader is waiting for. */
export function cancelPrefetches(): void {
  // After the reader's own clean-up, so one that was waiting has given up first.
  setTimeout(() => {
    for (const [hash, job] of inflight) {
      if (job.waiting) continue;
      job.abort.abort();
      inflight.delete(hash);
      started.delete(hash);
    }
  }, 0);
}
