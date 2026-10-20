/** Covers put right on opening (S1): a quick cover from another page than the first is made again, and other devices fetch the new one. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComicMeta, FileEntry } from './types';

const uploads: string[] = [];
const blobs = new Map<string, Blob>();
const kv = new Map<string, unknown>();
let remoteCovers: string[] = [];
let shared: Blob | null = null;

vi.mock('./dropbox/api', () => ({
  DropboxError: class DropboxError extends Error {},
  dropbox: {
    download: vi.fn(async () => ({ bytes: new Uint8Array(8), meta: null })),
    upload: vi.fn(async (path: string) => {
      uploads.push(path);
      return {};
    }),
    listFolder: vi.fn(async () => ({ entries: remoteCovers.map((h) => ({ '.tag': 'file', name: `${h}.jpg` })), cursor: '' })),
    thumbnailBatch: vi.fn(async (paths: string[]) => paths.map(() => shared)),
  },
}));
vi.mock('./storage', () => ({
  getCachedArchive: async () => null,
  getCoverBlob: async (h: string) => blobs.get(h),
  putCoverBlob: async (h: string, b: Blob) => void blobs.set(h, b),
  removeCoverBlob: async (h: string) => void blobs.delete(h),
  listCoverHashes: async () => new Set(blobs.keys()),
  kvGet: async (k: string) => structuredClone(kv.get(k)),
  kvSet: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
}));
vi.mock('./archive/client', () => ({
  ArchiveWorkerError: class extends Error {},
  ArchiveClient: class {},
  backgroundArchive: { thumb: async (bytes: Uint8Array) => ({ blob: new Blob([bytes as BlobPart], { type: 'image/jpeg' }) }), rarFirst: async () => null },
}));

const file: FileEntry = { id: 'id:1', path: '/C/Saga 001.cbr', pathLower: '/c/saga 001.cbr', name: 'Saga 001.cbr', size: 10, hash: 'h1', modified: '', root: '/C' };
const page = (name: string, byte: number) => ({ name, blob: new Blob([new Uint8Array([byte])], { type: 'image/jpeg' }), mime: 'image/jpeg' });

async function setup(meta: ComicMeta | undefined, share = true) {
  vi.resetModules();
  globalThis.URL.createObjectURL ??= () => 'blob:x';
  globalThis.URL.revokeObjectURL ??= () => {};
  const covers = await import('./covers');
  const metas = new Map<string, ComicMeta>(meta ? [['h1', meta]] : []);
  covers.configureCovers({
    coversDir: '/Apps/Longbox/covers',
    onMeta: (h, m) => void metas.set(h, m),
    getMeta: (h) => metas.get(h),
    shareCovers: () => share,
  });
  return { covers, metas };
}

const bytesOf = async (b: Blob | undefined) => (b ? [...new Uint8Array(await b.arrayBuffer())] : null);

beforeEach(() => {
  uploads.length = 0;
  blobs.clear();
  kv.clear();
  remoteCovers = [];
  shared = null;
});

describe('putting covers right on opening (S1)', () => {
  it('makes the cover again from the first page when the quick one came from another', async () => {
    blobs.set('h1', new Blob([new Uint8Array([2])]));
    const { covers, metas } = await setup({ v: 1, info: null, scannedAt: 1, coverFrom: 'p01.jpg' });
    expect(covers.coverNeedsFixing('h1', 'rar4', 'p00.jpg')).toBe(true);
    await covers.settleCover(file, page('p00.jpg', 9), 'rar4');
    expect(await bytesOf(blobs.get('h1'))).toEqual([9]);
    expect(uploads).toEqual(['/Apps/Longbox/covers/h1.jpg']);
    expect(metas.get('h1')).toMatchObject({ coverFrom: 'p00.jpg', coverAt: expect.any(Number) });
    expect(metas.get('h1')!.scannedAt).toBeGreaterThan(1);
    expect(covers.coverNeedsFixing('h1', 'rar4', 'p00.jpg')).toBe(false);
  });

  it('leaves a cover that came from the first page, and a CBZ’s, alone', async () => {
    blobs.set('h1', new Blob([new Uint8Array([2])]));
    const { covers } = await setup({ v: 1, info: null, scannedAt: 1, coverFrom: 'p00.jpg' });
    await covers.settleCover(file, page('p00.jpg', 9), 'rar4');
    expect(await bytesOf(blobs.get('h1'))).toEqual([2]);
    expect(uploads).toEqual([]);
    const zip = await setup({ v: 1, info: null, scannedAt: 1 });
    expect(zip.covers.coverNeedsFixing('h1', 'zip', 'p00.jpg')).toBe(false);
  });

  it('puts right a CBR’s cover made before Longbox noted its page', async () => {
    const { covers } = await setup({ v: 1, info: null, scannedAt: 1 });
    expect(covers.coverNeedsFixing('h1', 'rar5', 'p00.jpg')).toBe(true);
  });

  it('never touches a cover you chose', async () => {
    blobs.set('h1', new Blob([new Uint8Array([7])]));
    const { covers } = await setup({ v: 1, info: null, scannedAt: 1, coverFrom: 'p01.jpg', customCover: 5, customCoverAt: 5 });
    expect(covers.coverNeedsFixing('h1', 'rar4', 'p00.jpg')).toBe(false);
    await covers.settleCover(file, page('p00.jpg', 9), 'rar4');
    expect(await bytesOf(blobs.get('h1'))).toEqual([7]);
  });

  it('without sharing, notes the page but asks no other device to fetch it', async () => {
    const { covers, metas } = await setup({ v: 1, info: null, scannedAt: 1, coverFrom: 'p01.jpg' }, false);
    await covers.settleCover(file, page('p00.jpg', 9), 'rar4');
    expect(uploads).toEqual([]);
    expect(metas.get('h1')?.coverFrom).toBe('p00.jpg');
    expect(metas.get('h1')?.coverAt).toBeUndefined();
  });

  it('on another device, fetches the put-right cover in place of its older copy', async () => {
    blobs.set('h1', new Blob([new Uint8Array([2])])); // this device's copy, from the wrong page
    remoteCovers = ['h1'];
    shared = new Blob([new Uint8Array([9])]);
    const { covers } = await setup({ v: 1, info: null, scannedAt: 5, coverFrom: 'p00.jpg', coverAt: 5 });
    covers.requestCover(file);
    await vi.waitFor(async () => expect(await bytesOf(blobs.get('h1'))).toEqual([9]));
    expect(kv.get('fixedCovers')).toEqual({ h1: 5 });
  });
});
