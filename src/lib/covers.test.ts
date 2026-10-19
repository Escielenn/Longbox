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
