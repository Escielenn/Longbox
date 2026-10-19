/**
 * Longbox 1.5 next to a device still on 1.0 (src/lib/testing/merge-1.0.ts is
 * 1.0's merge, unchanged): a cover chosen on 1.5 and settings changed on 1.0
 * both reach the other device.
 */
import { expect, it, vi } from 'vitest';
import * as oldMerge from './testing/merge-1.0';
import { mergeMeta, mergeState, metaHasNews } from './merge';
import { emptyState, type ComicMeta, type SyncedMeta, type SyncedState } from './types';

vi.mock('./dropbox/api', () => ({
  DropboxError: class DropboxError extends Error {},
  dropbox: { upload: vi.fn(async () => ({})), download: vi.fn(), listFolder: vi.fn(async () => ({ entries: [] })), thumbnailBatch: vi.fn(async () => []) },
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
vi.mock('./archive/client', () => ({
  ArchiveWorkerError: class extends Error {},
  ArchiveClient: class {},
  backgroundArchive: { thumb: async () => ({ blob: new Blob([new Uint8Array([1])]) }), rarFirst: async () => null },
}));

it('a cover chosen on 1.5 reaches a device still on 1.0, and 1.0 keeps it in Dropbox', async () => {
  globalThis.URL.createObjectURL ??= () => 'blob:x';
  const info = { series: 'Saga', number: '1', creators: {} };
  const known: ComicMeta = { v: 1, info, pages: 24, scannedAt: 1000 };
  // Both devices already know the comic.
  let laptop: SyncedMeta = { version: 1, comics: { h1: known }, cv: {} };
  let phone: SyncedMeta = { version: 1, comics: { h1: { ...known } }, cv: {} };

  const covers = await import('./covers');
  covers.configureCovers({
    coversDir: '/Apps/Longbox/covers',
    // What store.recordMeta does.
    onMeta: (hash, meta) => (laptop = mergeMeta(laptop, { version: 1, comics: { [hash]: { ...meta, v: meta.v ?? 1 } }, cv: {} })),
    getMeta: (hash) => laptop.comics[hash],
    shareCovers: () => false,
  });
  const file = { id: 'id:1', path: '/C/Saga 001.cbz', pathLower: '/c/saga 001.cbz', name: 'Saga 001.cbz', size: 1, hash: 'h1', modified: '', root: '/C' };
  await covers.setCustomCover(file, new Blob([new Uint8Array([9])], { type: 'image/jpeg' }));
  expect(laptop.comics.h1.customCover).toBeGreaterThan(0);
  expect(metaHasNews(laptop, { version: 1, comics: { h1: known }, cv: {} })).toBe(true);
  let dropboxCopy = laptop; // the laptop saves metadata.json

  // The phone (old code) pulls.
  phone = oldMerge.mergeMeta(phone, dropboxCopy);
  const phoneSeesCover = !!phone.comics.h1.customCover;

  // The phone records something about another comic and saves (no conflict: it has the latest rev).
  phone = oldMerge.mergeMeta(phone, { version: 1, comics: { h2: { v: 1, info: null, pages: 3, scannedAt: 5 } }, cv: {} });
  dropboxCopy = phone;

  expect(phoneSeesCover).toBe(true);
  expect(dropboxCopy.comics.h1.customCover).toBeGreaterThan(0);
});

it('a folder change made on 1.0 reaches a 1.5 device', () => {
  // Laptop (new code) chose /Comics at t=100: setRoots stamps changedAt.roots.
  const laptop: SyncedState = { ...emptyState(), settings: { roots: ['/Comics'], gapStart: 'one', updatedAt: 100, changedAt: { roots: 100 } } };
  // Phone (old code) pulls that, then adds /Manga at t=200 the old way.
  let phone: SyncedState = { ...emptyState(), settings: { roots: ['/Comics'], gapStart: 'one', updatedAt: 50 } };
  phone = oldMerge.mergeState(phone, laptop) as SyncedState;
  phone = { ...phone, settings: { ...phone.settings, roots: ['/Comics', '/Manga'], updatedAt: 200 } }; // old setRoots
  const dropboxCopy = phone; // the phone saves state.json

  // The laptop pulls.
  const merged = mergeState(laptop, dropboxCopy);
  expect(merged.settings.roots).toEqual(['/Comics', '/Manga']);
});

it('a publisher merge undone on 1.0 stays undone on a 1.5 device', () => {
  const laptop: SyncedState = {
    ...emptyState(),
    settings: { roots: ['/C'], gapStart: 'one', publisherNames: { atlas: 'Marvel' }, updatedAt: 100, changedAt: { publishers: { atlas: 100 } } },
  };
  let phone: SyncedState = oldMerge.mergeState(emptyState(), laptop) as SyncedState;
  phone = { ...phone, settings: { ...phone.settings, publisherNames: {}, updatedAt: 200 } }; // old separatePublishers
  const merged = mergeState(laptop, phone);
  expect(merged.settings.publisherNames).toEqual({});
});
