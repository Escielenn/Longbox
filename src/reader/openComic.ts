/**
 * Opening a comic in the reader, kept apart from React so it can be tested:
 * take it from this device's copy or download it (keeping a copy for next
 * time), then hand the bytes to the reader's worker.
 */
import { BIG_COMIC_BYTES, blobFromBytes, type ComicData } from '../lib/bigBlob';
import type { FileEntry } from '../lib/types';

/** Over this, opening a comic on a phone asks first: unpacking it can take more memory than a phone tab gets. */
export const PHONE_CONFIRM_BYTES = 200 * 1024 * 1024;

export type LoadStep = { phase: 'downloading'; loaded: number; total: number } | { phase: 'opening' };

export interface OpenDeps<R> {
  /** This device's copy, if it kept one. */
  cached(hash: string): Promise<ComicData | null>;
  /** `kept`: a copy is kept already (it came from fetching ahead), so there's no need to keep another. */
  download(id: string, opts: { signal: AbortSignal; expectedSize: number; onProgress: (loaded: number, total: number) => void }): Promise<{ bytes: Uint8Array; kept?: boolean }>;
  /** Keep a copy for next time, within the space allowed. */
  keep(hash: string, copy: Blob, budgetBytes: number): Promise<void>;
  /** Hand the comic to the reader's worker. */
  open(data: ComicData): Promise<R>;
}

/** Ask before opening: a huge comic on a phone, not yet confirmed. */
export function asksFirst(file: Pick<FileEntry, 'id' | 'size'>, confirmedFor: string | null, phone: boolean): boolean {
  return phone && file.size > PHONE_CONFIRM_BYTES && confirmedFor !== file.id;
}

/** What the reader says when a comic didn't open. */
export function openFailure(err: unknown): string {
  const e = err as { name?: string; message?: string } | null | undefined;
  if (e?.name === 'AbortError') return 'Download cancelled.';
  // A very big comic is kept on disk while it's open, and the browser had no room for it.
  if (e?.name === 'NotReadableError') return 'This browser couldn’t hold this comic. It may need more free disk space, or a normal window instead of a private one.';
  return e?.message || 'This comic couldn’t be opened.';
}

/**
 * Get the comic's bytes and open them. `live()` turns false when the reader
 * has moved on (closed, or turned to another comic); the work then stops
 * quietly and resolves with null.
 */
export async function openComic<R>(
  file: Pick<FileEntry, 'id' | 'hash' | 'size'>,
  deps: OpenDeps<R>,
  opts: { signal: AbortSignal; budgetMB: number; live: () => boolean; onStep: (step: LoadStep) => void; bigBytes?: number },
): Promise<R | null> {
  let data = await deps.cached(file.hash);
  if (!data) {
    if (!opts.live()) return null;
    opts.onStep({ phase: 'downloading', loaded: 0, total: file.size });
    const { bytes, kept } = await deps.download(file.id, {
      signal: opts.signal,
      expectedSize: file.size,
      onProgress: (loaded, total) => {
        if (opts.live()) opts.onStep({ phase: 'downloading', loaded, total: total || file.size });
      },
    });
    // Copied into a Blob now, before the bytes are handed (and detached) to the worker,
    // unless it's too big for the space allowed. A very big comic is opened from its Blob.
    const budget = opts.budgetMB * 1024 * 1024;
    const keep = !kept && bytes.byteLength <= budget;
    const big = bytes.byteLength >= (opts.bigBytes ?? BIG_COMIC_BYTES);
    const copy = keep || big ? blobFromBytes(bytes) : null;
    if (keep && copy) void deps.keep(file.hash, copy, budget).catch(() => undefined);
    if (big && copy) data = copy;
    else data = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : (bytes.slice().buffer as ArrayBuffer);
  }
  if (!opts.live()) return null;
  opts.onStep({ phase: 'opening' });
  const result = await deps.open(data);
  return opts.live() ? result : null;
}
