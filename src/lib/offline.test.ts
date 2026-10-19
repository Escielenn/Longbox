import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileEntry } from './types';

const blobs = new Map<string, Blob>();
const kv = new Map<string, unknown>();
const downloads: string[] = [];
let failNext: Error | null = null;
/** Downloads wait for this while it's set. */
let gate: Promise<void> | null = null;

vi.mock('idb-keyval', () => ({
  createStore: () => ({}),
  get: async (k: string) => blobs.get(k),
  set: async (k: string, v: Blob) => void blobs.set(k, v),
  del: async (k: string) => void blobs.delete(k),
  clear: async () => void blobs.clear(),
}));
vi.mock('./storage', () => ({
  kvGet: async (k: string) => structuredClone(kv.get(k)),
  kvSet: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
}));
vi.mock('./dropbox/api', () => ({
  dropbox: {
    download: async (id: string, o: { onProgress?: (l: number, t: number) => void; signal?: AbortSignal }) => {
      if (gate) await gate;
      if (o.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      if (failNext) {
        const err = failNext;
        failNext = null;
        throw err;
      }
      downloads.push(id);
      o.onProgress?.(5, 10);
      return { bytes: new Uint8Array(10).fill(id.length), meta: null };
    },
  },
}));

const file = (n: number, size = 10): FileEntry => ({ id: `id:${n}`, path: `/C/${n}.cbz`, pathLower: `/c/${n}.cbz`, name: `${n}.cbz`, size, hash: `h${n}`, modified: '', root: '/C' });

async function settle(offline: typeof import('./offline')) {
  await vi.waitFor(() => expect(offline.offlineProgress()).toBeNull());
}

describe('offline reading (F3)', () => {
  beforeEach(async () => {
    blobs.clear();
    kv.clear();
    downloads.length = 0;
    gate = null;
    (await import('./offline')).resetOfflineForTests();
  });

  it('downloads a series one comic at a time and opens it from the device after', async () => {
    const offline = await import('./offline');
    const plan = await offline.downloadForOffline({ key: 'series:saga', label: 'Saga' }, [file(1), file(2)], 1);
    expect(plan).toEqual({ ok: true, queued: 2, bytes: 20 });
    await settle(offline);
    expect(downloads).toEqual(['id:1', 'id:2']);
    expect((await offline.getOfflineArchive('h1'))?.byteLength).toBe(10);
    expect(await offline.groupStatus('series:saga', [file(1), file(2)])).toEqual({ have: 2, total: 2, queued: 0 });
    const usage = await offline.offlineUsage();
    expect(usage).toMatchObject({ count: 2, bytes: 20, groups: [{ key: 'series:saga', label: 'Saga', count: 2, bytes: 20 }] });
  });

  it('refuses what won’t fit in the space allowed', async () => {
    const offline = await import('./offline');
    const big = file(3, 3 * 1048576);
    expect(await offline.downloadForOffline({ key: 'list:a', label: 'A' }, [big], 2)).toEqual({ ok: false, needMB: 3, leftMB: 2 });
    expect(downloads).toEqual([]);
  });

  it('keeps a comic another group still wants when one group is removed', async () => {
    const offline = await import('./offline');
    await offline.downloadForOffline({ key: 'series:saga', label: 'Saga' }, [file(1), file(2)], 1);
    await settle(offline);
    // The storyline shares issue 2: nothing new to download.
    expect(await offline.downloadForOffline({ key: 'storyline:x', label: 'X' }, [file(2)], 1)).toEqual({ ok: true, queued: 0, bytes: 0 });
    await offline.removeOffline('series:saga');
    expect(await offline.getOfflineArchive('h1')).toBeNull();
    expect((await offline.getOfflineArchive('h2'))?.byteLength).toBe(10);
    await offline.removeOffline('storyline:x');
    expect(blobs.size).toBe(0);
    expect((await offline.offlineUsage()).count).toBe(0);
  });

  it('waits for a connection when the network drops, and carries on after', async () => {
    const offline = await import('./offline');
    failNext = new TypeError('Failed to fetch');
    await offline.downloadForOffline({ key: 'series:saga', label: 'Saga' }, [file(1)], 1);
    await vi.waitFor(() => expect(offline.offlineProgress()?.paused).toBe(true));
    offline.resumeOfflineDownloads(); // the device is back online
    await settle(offline);
    expect(downloads).toEqual(['id:1']);
  });

  it('keeps a comic for every group that asked while it was still waiting to download', async () => {
    const offline = await import('./offline');
    let open!: () => void;
    gate = new Promise<void>((r) => (open = r));
    await offline.downloadForOffline({ key: 'series:a', label: 'A' }, [file(1), file(2)], 1);
    // While series A is still downloading, a storyline that shares issue 2.
    expect(await offline.downloadForOffline({ key: 'storyline:b', label: 'B' }, [file(2), file(3)], 1)).toEqual({ ok: true, queued: 1, bytes: 10 });
    expect(await offline.groupStatus('storyline:b', [file(2), file(3)])).toEqual({ have: 0, total: 2, queued: 2 });
    gate = null;
    open();
    await settle(offline);
    await offline.removeOffline('series:a');
    expect(await offline.groupStatus('storyline:b', [file(2), file(3)])).toEqual({ have: 2, total: 2, queued: 0 });
    // Issue 2 is on the device for the storyline, not for the series that no longer asks for it.
    expect(await offline.groupStatus('series:a', [file(1), file(2)])).toEqual({ have: 0, total: 2, queued: 0 });
  });

  it('doesn’t keep (or complain about) a comic whose group was removed as it downloaded', async () => {
    const offline = await import('./offline');
    let open!: () => void;
    gate = new Promise<void>((r) => (open = r));
    await offline.downloadForOffline({ key: 'list:x', label: 'X' }, [file(1)], 1);
    await offline.removeOffline('list:x');
    gate = null;
    open();
    await settle(offline);
    expect(blobs.size).toBe(0);
    expect((await offline.offlineUsage()).count).toBe(0);
  });

  it('two tabs downloading keep each other’s copies', async () => {
    const tabA = await import('./offline');
    await tabA.offlineUsage();
    vi.resetModules();
    const tabB = await import('./offline');
    tabB.resetOfflineForTests();
    await tabB.offlineUsage();
    await tabA.downloadForOffline({ key: 'series:a', label: 'A' }, [file(1)], 1);
    await settle(tabA);
    await tabB.downloadForOffline({ key: 'series:b', label: 'B' }, [file(5)], 1);
    await settle(tabB);
    const usage = await tabA.offlineUsage();
    expect(usage.groups.map((g) => g.key).sort()).toEqual(['series:a', 'series:b']);
    expect(usage.count).toBe(2);
  });

  it('removing everything takes every copy off, even ones the index lost', async () => {
    const offline = await import('./offline');
    await offline.downloadForOffline({ key: 'series:a', label: 'A' }, [file(1)], 1);
    await settle(offline);
    blobs.set('stray', new Blob([new Uint8Array(3)]));
    await offline.clearOffline();
    expect(blobs.size).toBe(0);
    expect((await offline.offlineUsage()).count).toBe(0);
  });
});
