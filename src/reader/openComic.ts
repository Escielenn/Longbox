/**
 * Opening a comic in the reader, kept apart from React so it can be tested:
 * take it from this device's copy or download it (keeping a copy for next
 * time), then hand the bytes to the reader's worker.
 */
import type { FileEntry } from '../lib/types';

/** Over this, opening a comic on a phone asks first: unpacking it can take more memory than a phone tab gets. */
export const PHONE_CONFIRM_BYTES = 200 * 1024 * 1024;

export type LoadStep = { phase: 'downloading'; loaded: number; total: number } | { phase: 'opening' };

export interface OpenDeps<R> {
  /** This device's copy, if it kept one. */
  cached(hash: string): Promise<ArrayBuffer | null>;
  /** `kept`: a copy is kept already (it came from fetching ahead), so there's no need to keep another. */
  download(id: string, opts: { signal: AbortSignal; expectedSize: number; onProgress: (loaded: number, total: number) => void }): Promise<{ bytes: Uint8Array; kept?: boolean }>;
  /** Keep a copy for next time, within the space allowed. */
  keep(hash: string, copy: Blob, budgetBytes: number): Promise<void>;
  /** Hand the bytes to the reader's worker. */
  open(data: ArrayBuffer): Promise<R>;
}

/** Ask before opening: a huge comic on a phone, not yet confirmed. */
export function asksFirst(file: Pick<FileEntry, 'id' | 'size'>, confirmedFor: string | null, phone: boolean): boolean {
  return phone && file.size > PHONE_CONFIRM_BYTES && confirmedFor !== file.id;
}

/** What the reader says when a comic didn't open. */
export function openFailure(err: unknown): string {
  const e = err as { name?: string; message?: string } | null | undefined;
  if (e?.name === 'AbortError') return 'Download cancelled.';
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
  opts: { signal: AbortSignal; budgetMB: number; live: () => boolean; onStep: (step: LoadStep) => void },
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
    data = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : (bytes.slice().buffer as ArrayBuffer);
    // Copied into a Blob now, before the bytes are handed (and detached) to the worker.
    if (!kept) void deps.keep(file.hash, new Blob([data]), opts.budgetMB * 1024 * 1024).catch(() => undefined);
  }
  if (!opts.live()) return null;
  opts.onStep({ phase: 'opening' });
  const result = await deps.open(data);
  return opts.live() ? result : null;
}
