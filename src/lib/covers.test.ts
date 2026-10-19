import { expect, it, vi } from 'vitest';

const wholeDownloads: number[] = [];
let releaseFirst: (() => void) | null = null;

vi.mock('./dropbox/api', () => ({
  DropboxError: class DropboxError extends Error {},
  dropbox: {
    download: vi.fn(async (_path: string, opts: { range?: [number, number] }) => {
      if (opts?.range) return { bytes: new Uint8Array(opts.range[1] - opts.range[0]), meta: null };
      wholeDownloads.push(Date.now());
      if (wholeDownloads.length === 1) await new Promise<void>((r) => (releaseFirst = r)); // a slow, big download
      return { bytes: new Uint8Array(8), meta: null };
    }),
    upload: vi.fn(async () => ({})),
    listFolder: vi.fn(async () => ({ entries: [], cursor: '' })),
    thumbnailBatch: vi.fn(async () => []),
  },
}));
vi.mock('./storage', () => ({
  getCachedArchive: async () => null,
  getCoverBlob: async () => undefined,
  putCoverBlob: async () => {},
  removeCoverBlob: async () => {},
  listCoverHashes: async () => new Set(),
  kvGet: async () => undefined,
  kvSet: async () => {},
}));
const peek = vi.fn(async () => ({ format: 'zip', cover: null, comicInfoXml: null, pageCount: 3, needsFullDownload: true }));
vi.mock('./archive/peek', () => ({ peekComic: (...a: unknown[]) => peek(...(a as [])) }));
vi.mock('./archive/client', () => ({
  ArchiveWorkerError: class extends Error {
    code = 'x';
  },
  ArchiveClient: class {
    cover = async () => ({ name: 'p1.jpg', bytes: new Uint8Array([1]), mime: 'image/jpeg', pages: 3, comicInfoXml: null });
    terminate() {}
  },
  backgroundArchive: { thumb: async () => ({ blob: new Blob([new Uint8Array([1])]) }), rarFirst: async () => null },
}));

it('asking again for a cover while its whole-file download runs doesn’t download it twice (D10)', async () => {
  globalThis.URL.createObjectURL ??= () => 'blob:x';
  const covers = await import('./covers');
  covers.configureCovers({ coversDir: '/Apps/Longbox/covers', onMeta: () => {}, getMeta: () => undefined, shareCovers: () => false });
  const file = { id: 'id:1', path: '/C/Big.cbz', pathLower: '/c/big.cbz', name: 'Big.cbz', size: 150 * 1024 * 1024, hash: 'h1', modified: '', root: '/C' };

  covers.requestCover(file); // the tile scrolls into view
  await vi.waitFor(() => expect(wholeDownloads.length).toBe(1));
  covers.cancelCover(file.hash); // scrolls out
  covers.requestCover(file); // and back while the download is still running
  await new Promise((r) => setTimeout(r, 50));
  expect(peek).toHaveBeenCalledTimes(1);
  releaseFirst!();
  await vi.waitFor(() => expect(covers.coverUrl(file.hash)).toBeTruthy());
  await new Promise((r) => setTimeout(r, 100));
  expect(wholeDownloads.length).toBe(1);
});

it('the cover queue hands out the most urgent job first, then the latest asked for (P5)', async () => {
  const { JobQueue } = await import('./covers');
  const q = new JobQueue();
  const job = (name: string, priority: number, seq: number) => ({
    file: { id: name, path: `/${name}`, pathLower: `/${name}`, name, size: 1, hash: name, modified: '', root: '/' },
    priority,
    seq,
    manual: false,
    attempts: 0,
  });
  const a = job('a', 0, 1);
  const b = job('b', 5, 2);
  const c = job('c', 0, 3);
  q.put(a);
  q.put(b);
  q.put(c);
  // Asked for again: its seq moves up, and the old place in line is skipped.
  a.seq = 4;
  q.put(a);
  q.put(job('d', 0, 5));
  q.delete('d');
  expect(q.size).toBe(3);
  expect([q.take()?.file.hash, q.take()?.file.hash, q.take()?.file.hash, q.take()]).toEqual(['b', 'a', 'c', undefined]);
});

it('queueing tens of thousands of covers takes a moment, not seconds (P5)', async () => {
  const { JobQueue } = await import('./covers');
  const q = new JobQueue();
  const started = performance.now();
  for (let i = 0; i < 30_000; i++) {
    q.put({ file: { id: `${i}`, path: '', pathLower: '', name: '', size: 1, hash: `h${i}`, modified: '', root: '/' }, priority: i % 3, seq: i, manual: true, attempts: 0 });
  }
  let n = 0;
  while (q.take()) n++;
  expect(n).toBe(30_000);
  expect(performance.now() - started).toBeLessThan(1000);
});
