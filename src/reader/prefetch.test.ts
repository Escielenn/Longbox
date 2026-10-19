import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileEntry } from '../lib/types';

const downloads: Array<{ id: string; signal?: AbortSignal }> = [];
const cached = new Map<string, Blob>();
let release: (() => void) | null = null;
let phone = false;

vi.mock('../lib/device', () => ({ phoneLike: () => phone }));
vi.mock('../lib/offline', () => ({ isOfflineCopy: async () => false }));
vi.mock('../lib/storage', () => ({
  isArchiveCached: async (hash: string) => cached.has(hash),
  cacheArchive: async (hash: string, blob: Blob) => void cached.set(hash, blob),
}));
vi.mock('../lib/dropbox/api', () => ({
  dropbox: {
    download: async (id: string, o: { signal?: AbortSignal; onProgress?: (l: number, t: number) => void }) => {
      downloads.push({ id, signal: o.signal });
      o.onProgress?.(5, 10);
      await new Promise<void>((resolve, reject) => {
        release = resolve;
        o.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
      return { bytes: new Uint8Array(10).fill(7), meta: null };
    },
  },
}));

const { prefetchComic, joinPrefetch, cancelPrefetches } = await import('./prefetch');

const file = (n: number, size = 10): FileEntry => ({ id: `id:${n}`, path: `/C/${n}.cbz`, pathLower: `/c/${n}.cbz`, name: `${n}.cbz`, size, hash: `h${n}`, modified: '', root: '/C' });

describe('fetching the next issue ahead', () => {
  beforeEach(() => {
    downloads.length = 0;
    cached.clear();
    release = null;
    phone = false;
  });

  it('is waited for, not downloaded again, when you turn to it on its way', async () => {
    const fetching = prefetchComic(file(1), 500);
    await vi.waitFor(() => expect(downloads).toHaveLength(1));
    const progress: number[] = [];
    const joined = joinPrefetch('h1', (loaded) => progress.push(loaded), new AbortController().signal);
    expect(joined).not.toBeNull();
    release!();
    const bytes = await joined;
    expect(bytes?.[0]).toBe(7);
    expect(progress).toEqual([5]);
    expect(await fetching).toBe('fetched');
    expect(downloads).toHaveLength(1);
    expect(cached.get('h1')?.size).toBe(10);
  });

  it('stops when the reader closes with nobody waiting for it', async () => {
    const fetching = prefetchComic(file(2), 500);
    await vi.waitFor(() => expect(downloads).toHaveLength(1));
    cancelPrefetches();
    expect(await fetching).toBe('skipped');
    expect(downloads[0].signal?.aborted).toBe(true);
    expect(cached.has('h2')).toBe(false);
    expect(joinPrefetch('h2', () => {}, new AbortController().signal)).toBeNull();
  });

  it('carries on for a reader that’s waiting for it', async () => {
    const fetching = prefetchComic(file(3), 500);
    await vi.waitFor(() => expect(downloads).toHaveLength(1));
    const joined = joinPrefetch('h3', () => {}, new AbortController().signal);
    cancelPrefetches();
    await new Promise((r) => setTimeout(r, 5));
    expect(downloads[0].signal?.aborted).toBe(false);
    release!();
    expect((await joined)?.byteLength).toBe(10);
    expect(await fetching).toBe('fetched');
  });

  it('leaves a huge comic alone on a phone, which asks before opening one', async () => {
    phone = true;
    expect(await prefetchComic(file(4, 300 * 1024 * 1024), 4000)).toBe('skipped');
    expect(downloads).toHaveLength(0);
  });
});
