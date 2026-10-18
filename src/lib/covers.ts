/**
 * Cover thumbnails.
 *
 * Lookup order for a comic's cover:
 *   1. this device's cache (IndexedDB)
 *   2. the shared cache in Dropbox (Apps/Longbox/covers), fetched 25 at a time
 *   3. made fresh: read just enough of the archive with HTTP ranges to unpack
 *      the first page, shrink it, keep it, and share it for other devices.
 *
 * Step 3 also captures ComicInfo.xml and the page count for CBZ files.
 */
import { backgroundArchive } from './archive/client';
import { RangedSource } from './archive/bytes';
import { peekComic } from './archive/peek';
import { ArchiveError } from './archive/zip';
import { parseComicInfo, type ComicInfo } from './comicInfo';
import { dropbox, DropboxError } from './dropbox/api';
import { getCoverBlob, kvGet, kvSet, putCoverBlob } from './storage';
import type { ComicMeta, FileEntry } from './types';

export const META_VERSION = 1;
const THUMB_WIDTH = 360;
const MAX_ACTIVE = 3;

type Listener = (url: string | null) => void;

interface Job {
  file: FileEntry;
  priority: number;
  seq: number;
}

interface CoverConfig {
  coversDir: string;
  /** Called when a peek learned something about a comic. */
  onMeta: (hash: string, meta: ComicMeta) => void;
  /** Whether a comic already has metadata (skips re-peeking just for metadata). */
  hasMeta: (hash: string) => boolean;
  shareCovers: () => boolean;
}

let config: CoverConfig | null = null;
const urls = new Map<string, string>();
const listeners = new Map<string, Set<Listener>>();
const failed = new Set<string>();
const inflight = new Set<string>();
const queue: Job[] = [];
let active = 0;
let seq = 0;
let remoteIndex: Set<string> | null = null;
let remoteIndexLoading: Promise<void> | null = null;
const uploadQueue: Array<{ hash: string; blob: Blob }> = [];
let uploading = false;
let batchTimer: ReturnType<typeof setTimeout> | null = null;
const remoteBatch: Array<{ file: FileEntry; resolve: (blob: Blob | null) => void }> = [];

export function configureCovers(c: CoverConfig) {
  config = c;
}

export function coverUrl(hash: string): string | undefined {
  return urls.get(hash);
}

export function subscribeCover(hash: string, fn: Listener): () => void {
  let set = listeners.get(hash);
  if (!set) {
    set = new Set();
    listeners.set(hash, set);
  }
  set.add(fn);
  return () => {
    set!.delete(fn);
    if (!set!.size) listeners.delete(hash);
  };
}

function publish(hash: string, blob: Blob | null) {
  let url: string | null = null;
  if (blob) {
    const old = urls.get(hash);
    if (old) URL.revokeObjectURL(old);
    url = URL.createObjectURL(blob);
    urls.set(hash, url);
  }
  for (const fn of listeners.get(hash) ?? []) fn(url);
}

export function coverFailed(hash: string): boolean {
  return failed.has(hash);
}

/** Ask for a cover. Higher priority runs sooner; the latest request wins ties (what's on screen now). */
export function requestCover(file: FileEntry, priority = 0): void {
  if (urls.has(file.hash) || failed.has(file.hash) || inflight.has(file.hash)) return;
  const existing = queue.find((j) => j.file.hash === file.hash);
  if (existing) {
    existing.priority = Math.max(existing.priority, priority);
    existing.seq = ++seq;
  } else {
    queue.push({ file, priority, seq: ++seq });
  }
  pump();
}

/** Drop queued work for covers that scrolled out of view. */
export function cancelCover(hash: string): void {
  const i = queue.findIndex((j) => j.file.hash === hash);
  if (i >= 0) queue.splice(i, 1);
}

function nextJob(): Job | undefined {
  if (!queue.length) return undefined;
  let best = 0;
  for (let i = 1; i < queue.length; i++) {
    const a = queue[i];
    const b = queue[best];
    if (a.priority > b.priority || (a.priority === b.priority && a.seq > b.seq)) best = i;
  }
  return queue.splice(best, 1)[0];
}

function pump() {
  while (active < MAX_ACTIVE) {
    const job = nextJob();
    if (!job) return;
    active++;
    inflight.add(job.file.hash);
    run(job.file)
      .catch(() => failed.add(job.file.hash))
      .finally(() => {
        active--;
        inflight.delete(job.file.hash);
        pump();
      });
  }
}

async function run(file: FileEntry): Promise<void> {
  const local = await getCoverBlob(file.hash);
  if (local) {
    publish(file.hash, local);
    return;
  }
  if (navigator.onLine === false) return;
  await loadRemoteIndex();
  if (remoteIndex?.has(file.hash)) {
    const blob = await fetchRemoteCover(file);
    if (blob) {
      await putCoverBlob(file.hash, blob);
      publish(file.hash, blob);
      return;
    }
  }
  await makeCover(file);
}

async function makeCover(file: FileEntry): Promise<void> {
  const src = new RangedSource(file.size, async (start, end) => (await dropbox.download(file.id, { range: [start, end] })).bytes, 256 * 1024);
  try {
    const peek = await peekComic(src, (prefix, want) => backgroundArchive.rarFirst(prefix, want));
    if (config && (peek.comicInfoXml || peek.pageCount)) {
      const info: ComicInfo | null = peek.comicInfoXml ? parseComicInfo(peek.comicInfoXml) : null;
      config.onMeta(file.hash, { v: META_VERSION, info, pages: peek.pageCount ?? undefined, scannedAt: Date.now() });
    }
    if (!peek.cover) {
      failed.add(file.hash);
      publish(file.hash, null);
      return;
    }
    await storeCover(file.hash, peek.cover.bytes, peek.cover.mime);
  } catch (err) {
    failed.add(file.hash);
    publish(file.hash, null);
    console.warn(`Longbox: no cover for ${file.path}:`, (err as Error)?.message ?? err);
    if (err instanceof ArchiveError && config) {
      config.onMeta(file.hash, { v: META_VERSION, info: null, error: err.message, scannedAt: Date.now() });
    }
    if (!(err instanceof ArchiveError) && !(err instanceof DropboxError)) throw err;
  }
}

/** Shrink a page image into a cover thumbnail, keep it locally and share it through Dropbox. */
export async function storeCover(hash: string, bytes: Uint8Array, mime: string): Promise<void> {
  const blob = await makeThumbnail(bytes, mime);
  await putCoverBlob(hash, blob);
  publish(hash, blob);
  failed.delete(hash);
  if (config?.shareCovers() && !remoteIndex?.has(hash)) {
    uploadQueue.push({ hash, blob });
    void drainUploads();
  }
}

export async function hasLocalCover(hash: string): Promise<boolean> {
  return urls.has(hash) || !!(await getCoverBlob(hash));
}

async function makeThumbnail(bytes: Uint8Array, mime: string): Promise<Blob> {
  try {
    return (await backgroundArchive.thumb(bytes, mime, THUMB_WIDTH)).blob;
  } catch (err) {
    if ((err as Error).message !== 'no-offscreen') throw err;
    return thumbnailOnMainThread(bytes, mime);
  }
}

async function thumbnailOnMainThread(bytes: Uint8Array, mime: string): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const wrap = img.naturalWidth > img.naturalHeight * 1.15;
    const sx = wrap ? Math.floor(img.naturalWidth / 2) : 0;
    const sw = img.naturalWidth - sx;
    const scale = Math.min(1, THUMB_WIDTH / sw);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(sw * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const g = canvas.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, sx, 0, sw, img.naturalHeight, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Thumbnail failed'))), 'image/jpeg', 0.82));
  } finally {
    URL.revokeObjectURL(url);
  }
}

// --- Shared cover cache in Dropbox ------------------------------------------

function remotePath(hash: string) {
  return `${config?.coversDir ?? '/Apps/Longbox/covers'}/${hash}.jpg`;
}

async function loadRemoteIndex(): Promise<void> {
  if (remoteIndex || !config) return;
  if (!remoteIndexLoading) {
    remoteIndexLoading = (async () => {
      const cached = await kvGet<string[]>('remoteCovers');
      if (cached) remoteIndex = new Set(cached);
      try {
        const { entries } = await dropbox.listFolder(config!.coversDir, false);
        remoteIndex = new Set(entries.filter((e) => e['.tag'] === 'file').map((e) => e.name.replace(/\.jpg$/i, '')));
        await kvSet('remoteCovers', [...remoteIndex]);
      } catch (err) {
        if (err instanceof DropboxError && err.isNotFound) remoteIndex = new Set();
        else remoteIndex ??= new Set();
      }
    })();
  }
  await remoteIndexLoading;
}

/** Forget the shared-cover listing so the next request re-reads it (after a sync, say). */
export function resetRemoteCoverIndex() {
  remoteIndex = null;
  remoteIndexLoading = null;
}

function fetchRemoteCover(file: FileEntry): Promise<Blob | null> {
  return new Promise((resolve) => {
    remoteBatch.push({ file, resolve });
    if (remoteBatch.length >= 25) flushRemoteBatch();
    else if (!batchTimer) batchTimer = setTimeout(flushRemoteBatch, 40);
  });
}

function flushRemoteBatch() {
  if (batchTimer) clearTimeout(batchTimer);
  batchTimer = null;
  const batch = remoteBatch.splice(0, 25);
  if (!batch.length) return;
  dropbox
    .thumbnailBatch(batch.map((b) => remotePath(b.file.hash)))
    .then((blobs) => batch.forEach((b, i) => b.resolve(blobs[i] ?? null)))
    .catch(() => batch.forEach((b) => b.resolve(null)));
  if (remoteBatch.length) batchTimer = setTimeout(flushRemoteBatch, 0);
}

async function drainUploads() {
  if (uploading) return;
  uploading = true;
  try {
    while (uploadQueue.length) {
      const { hash, blob } = uploadQueue.shift()!;
      if (remoteIndex?.has(hash)) continue;
      try {
        await dropbox.upload(remotePath(hash), blob, 'overwrite');
        remoteIndex?.add(hash);
      } catch {
        /* sharing is best effort */
      }
    }
    if (remoteIndex) await kvSet('remoteCovers', [...remoteIndex]);
  } finally {
    uploading = false;
  }
}

/** Load every locally cached cover for the given hashes into memory right away. */
export async function warmCovers(hashes: string[]): Promise<void> {
  await Promise.all(
    hashes.map(async (h) => {
      if (urls.has(h)) return;
      const blob = await getCoverBlob(h);
      if (blob) publish(h, blob);
    }),
  );
}
