/**
 * Cover thumbnails.
 *
 * Lookup order for a comic's cover:
 *   1. this device's cache (IndexedDB)
 *   2. the shared cache in Dropbox (Apps/Longbox/covers), fetched 25 at a time
 *   3. made from the start of the file: read just enough of the archive with
 *      HTTP ranges to unpack the first page, shrink it, keep it, and share it
 *      for other devices
 *   4. made from the whole file, one at a time, when the start isn't enough
 *      (a first page buried deep in the archive, an archive the quick reader
 *      can't follow). Capped in size, and held back when the device asks to
 *      save data or after a lot of downloading in one session.
 *
 * Steps 3 and 4 also capture ComicInfo.xml and the page count. A file that
 * can't give a cover at all (password-protected, not a comic) is noted in the
 * synced metadata so no device tries it again.
 */
import { ArchiveClient, ArchiveWorkerError, backgroundArchive } from './archive/client';
import { RangedSource } from './archive/bytes';
import { ArchiveError, formatError } from './archive/errors';
import type { PeekResult } from './archive/peek';
import { parseComicInfo, type ComicInfo } from './comicInfo';
import { AuthError } from './dropbox/auth';
import { dropbox, DropboxError } from './dropbox/api';
import { bytes as formatBytes } from './format';
import { getCachedArchive, getCoverBlob, kvGet, kvSet, listCoverHashes, putCoverBlob, removeCoverBlob } from './storage';
import type { ComicMeta, FileEntry } from './types';

export const META_VERSION = 1;
/** Version of the cover-making code. Bump it to retry files earlier code gave up on. */
export const COVER_VERSION = 2;
const THUMB_WIDTH = 360;
const MAX_ACTIVE = 3;
/** Whole files bigger than this aren't downloaded just for a cover. */
const WHOLE_FILE_LIMIT = 200 * 1024 * 1024;
/** Whole-file downloads made while browsing, per session. "Find missing covers" isn't limited. */
const AUTO_WHOLE_BUDGET = 1536 * 1024 * 1024;
const RETRY_DELAYS = [15_000, 60_000];
/** Errors from the start of a file that the whole file wouldn't change. */
const DEFINITE = new Set(['encrypted', 'unsupported-format', 'not-archive', 'empty']);
/** Errors from the whole file that are the file's own problem. */
const PERMANENT = new Set(['encrypted', 'unsupported-format', 'not-archive', 'empty', 'corrupt', 'unsupported-compression']);

type Listener = (url: string | null) => void;

interface Job {
  file: FileEntry;
  priority: number;
  seq: number;
  /** Asked for from Settings ("Find missing covers") rather than by a cover coming into view. */
  manual: boolean;
  attempts: number;
}

/**
 * Jobs waiting their turn, by file. A heap hands out the most urgent first
 * (highest priority, then the latest request: what's on screen now), so
 * queueing 30,000 covers costs a moment rather than seconds of frozen screen.
 * A bumped or cancelled job leaves a stale heap entry behind, skipped when it
 * comes up.
 */
export class JobQueue {
  private heap: Array<{ job: Job; seq: number }> = [];
  private jobs = new Map<string, Job>();

  get size(): number {
    return this.jobs.size;
  }

  get(hash: string): Job | undefined {
    return this.jobs.get(hash);
  }

  has(hash: string): boolean {
    return this.jobs.has(hash);
  }

  values(): IterableIterator<Job> {
    return this.jobs.values();
  }

  /** Add a job, or re-file one whose priority or seq changed. */
  put(job: Job): void {
    this.jobs.set(job.file.hash, job);
    this.heap.push({ job, seq: job.seq });
    this.up(this.heap.length - 1);
  }

  delete(hash: string): void {
    this.jobs.delete(hash);
    if (!this.jobs.size) this.heap = [];
  }

  take(): Job | undefined {
    while (this.heap.length) {
      const top = this.heap[0];
      const last = this.heap.pop()!;
      if (this.heap.length) {
        this.heap[0] = last;
        this.down(0);
      }
      const job = top.job;
      if (this.jobs.get(job.file.hash) !== job || job.seq !== top.seq) continue; // stale
      this.jobs.delete(job.file.hash);
      return job;
    }
    return undefined;
  }

  private before(a: { job: Job; seq: number }, b: { job: Job; seq: number }): boolean {
    return a.job.priority > b.job.priority || (a.job.priority === b.job.priority && a.seq > b.seq);
  }

  private up(i: number): void {
    const h = this.heap;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.before(h[i], h[parent])) break;
      [h[i], h[parent]] = [h[parent], h[i]];
      i = parent;
    }
  }

  private down(i: number): void {
    const h = this.heap;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let best = i;
      if (l < h.length && this.before(h[l], h[best])) best = l;
      if (r < h.length && this.before(h[r], h[best])) best = r;
      if (best === i) return;
      [h[i], h[best]] = [h[best], h[i]];
      i = best;
    }
  }
}

interface CoverConfig {
  coversDir: string;
  /** Called when Longbox learned something about a comic. */
  onMeta: (hash: string, meta: ComicMeta) => void;
  getMeta: (hash: string) => ComicMeta | undefined;
  shareCovers: () => boolean;
}

let config: CoverConfig | null = null;
const urls = new Map<string, string>();
const listeners = new Map<string, Set<Listener>>();
const failed = new Set<string>();
/** Why a cover couldn't be made, for Settings. */
const reasons = new Map<string, string>();
/** Covers being found or made from the start of the file. */
const inflight = new Set<string>();
/** Covers being made from a whole-file download, kept apart: the quick job that handed one over mustn't clear its mark. */
const wholeInflight = new Set<string>();
const queue = new JobQueue();
const wholeQueue = new JobQueue();
let active = 0;
let wholeActive = 0;
let seq = 0;
let autoWholeBytes = 0;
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
  settleBulk(hash, !!blob);
}

export function coverFailed(hash: string): boolean {
  return failed.has(hash);
}

/** Why there's no cover for this file, when Longbox gave up on it. */
export function coverProblem(hash: string): string | undefined {
  return reasons.get(hash) ?? (config?.getMeta(hash)?.noCover ? config.getMeta(hash)?.error : undefined);
}

/** Ask for a cover. Higher priority runs sooner; the latest request wins ties (what's on screen now). */
export function requestCover(file: FileEntry, priority = 0): void {
  enqueue(file, priority, false);
}

function busy(hash: string): boolean {
  return inflight.has(hash) || wholeInflight.has(hash);
}

function enqueue(file: FileEntry, priority: number, manual: boolean, attempts = 0): void {
  if (urls.has(file.hash) || busy(file.hash)) return;
  if (failed.has(file.hash) && !manual) return;
  const waiting = queue.has(file.hash) ? queue : wholeQueue.has(file.hash) ? wholeQueue : null;
  const existing = waiting?.get(file.hash);
  if (waiting && existing) {
    existing.priority = Math.max(existing.priority, priority);
    existing.seq = ++seq;
    existing.manual ||= manual;
    waiting.put(existing);
  } else {
    queue.put({ file, priority, seq: ++seq, manual, attempts });
  }
  pump();
}

/** Drop queued work for covers that scrolled out of view (not ones asked for from Settings). */
export function cancelCover(hash: string): void {
  for (const q of [queue, wholeQueue]) {
    const job = q.get(hash);
    if (job && !job.manual) q.delete(hash);
  }
}

function pump() {
  while (active < MAX_ACTIVE) {
    const job = queue.take();
    if (!job) return;
    active++;
    inflight.add(job.file.hash);
    run(job)
      .catch((err) => handleFailure(job, err, false))
      .finally(() => {
        active--;
        inflight.delete(job.file.hash);
        pump();
      });
  }
}

async function run(job: Job): Promise<void> {
  const { file } = job;
  if (await showCustomCover(file)) return;
  const local = await getCoverBlob(file.hash);
  if (local) {
    publish(file.hash, local);
    return;
  }
  if (navigator.onLine === false) {
    if (job.manual) giveUp(file, 'Offline. Try again when you’re connected.', false);
    return;
  }
  await loadRemoteIndex();
  if (remoteIndex?.has(file.hash)) {
    const blob = await fetchRemoteCover(file);
    if (blob) {
      await putCoverBlob(file.hash, blob);
      publish(file.hash, blob);
      return;
    }
  }
  const known = config?.getMeta(file.hash);
  if (known?.noCover && known.noCover.v >= COVER_VERSION) {
    giveUp(file, known.error ?? 'This file can’t give a cover.', false);
    return;
  }
  if ((await coverFromStart(file)) === 'whole') queueWhole(job);
}

/** Step 3: the cover from the first few hundred KB of the file. */
async function coverFromStart(file: FileEntry): Promise<'done' | 'whole'> {
  const src = new RangedSource(file.size, async (start, end) => (await dropbox.download(file.id, { range: [start, end] })).bytes, 256 * 1024);
  let peek: PeekResult;
  try {
    // The unzip and RAR header code loads with the first cover it's needed for, not at startup.
    const { peekComic } = await import('./archive/peek');
    peek = await peekComic(src, (prefix, want) => backgroundArchive.rarFirst(prefix, want));
  } catch (err) {
    const code = codeOf(err);
    if (code && DEFINITE.has(code)) {
      giveUp(file, messageOf(err), true, code);
      return 'done';
    }
    if (err instanceof ArchiveError || err instanceof ArchiveWorkerError) return 'whole'; // the whole file may still open
    throw err;
  }
  if (config && (peek.comicInfoXml || peek.pageCount)) {
    const info: ComicInfo | null = peek.comicInfoXml ? parseComicInfo(peek.comicInfoXml) : null;
    config.onMeta(file.hash, { v: META_VERSION, info, pages: peek.pageCount ?? undefined, scannedAt: Date.now() });
  }
  if (peek.cover) {
    await storeCover(file.hash, peek.cover.bytes, peek.cover.mime);
    return 'done';
  }
  if (peek.needsFullDownload) return 'whole';
  const err = formatError(peek.format) ?? new ArchiveError('empty', 'This archive has no images in it.');
  giveUp(file, err.message, true, err.code);
  return 'done';
}

// --- Step 4: the whole file -------------------------------------------------

function saveData(): boolean {
  return (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
}

function queueWhole(job: Job) {
  const { file } = job;
  if (file.size > WHOLE_FILE_LIMIT) {
    giveUp(file, `Too big to download just for its cover (${formatBytes(file.size)}). Open it once and the cover is saved.`, false);
    return;
  }
  if (!job.manual && saveData()) {
    giveUp(file, 'Skipped to save data. Open it once and the cover is saved.', false);
    return;
  }
  if (!job.manual && autoWholeBytes + file.size > AUTO_WHOLE_BUDGET) {
    giveUp(file, 'Held back after a lot of downloading. “Find missing covers” in Settings fetches the rest.', false);
    return;
  }
  if (wholeInflight.has(file.hash)) return;
  if (!wholeQueue.has(file.hash)) wholeQueue.put({ ...job, seq: ++seq });
  pumpWhole();
}

let wholeWorker: ArchiveClient | null = null;
let wholeIdle: ReturnType<typeof setTimeout> | null = null;

/** A worker of its own, so a long unpack never holds up the quick covers, closed when idle to free memory. */
function wholeArchive(): ArchiveClient {
  if (wholeIdle) clearTimeout(wholeIdle);
  wholeIdle = null;
  return (wholeWorker ??= new ArchiveClient());
}

function pumpWhole() {
  while (wholeActive < 1) {
    const job = wholeQueue.take();
    if (!job) {
      if (wholeWorker && !wholeIdle) {
        wholeIdle = setTimeout(() => {
          wholeWorker?.terminate();
          wholeWorker = null;
          wholeIdle = null;
        }, 20_000);
      }
      return;
    }
    wholeActive++;
    wholeInflight.add(job.file.hash);
    coverFromWholeFile(job)
      .catch((err) => handleFailure(job, err, true))
      .finally(() => {
        wholeActive--;
        wholeInflight.delete(job.file.hash);
        pumpWhole();
      });
  }
}

async function coverFromWholeFile(job: Job): Promise<void> {
  const { file } = job;
  let data = await getCachedArchive(file.hash);
  if (!data) {
    if (!job.manual) autoWholeBytes += file.size;
    const { bytes } = await dropbox.download(file.id, { expectedSize: file.size });
    data = bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : bytes.slice().buffer;
  }
  const result = await wholeArchive().cover(data);
  config?.onMeta(file.hash, {
    v: META_VERSION,
    info: result.comicInfoXml ? parseComicInfo(result.comicInfoXml) : null,
    pages: result.pages,
    scannedAt: Date.now(),
  });
  await storeCover(file.hash, result.bytes, result.mime);
}

// --- Your own cover images -----------------------------------------------------

let customShown: Map<string, number> | null = null;

/** Which custom cover (by the time it was chosen) this device has for each comic. */
async function customStamps(): Promise<Map<string, number>> {
  customShown ??= new Map(Object.entries((await kvGet<Record<string, number>>('customCovers')) ?? {}));
  return customShown;
}

async function setCustomStamp(hash: string, at: number | null): Promise<void> {
  const m = await customStamps();
  if (at == null) m.delete(hash);
  else m.set(hash, at);
  await kvSet('customCovers', Object.fromEntries(m));
}

function customPath(hash: string) {
  return `${config?.coversDir ?? '/Apps/Longbox/covers'}/custom/${hash}.jpg`;
}

/**
 * Show the cover image you chose for this comic, fetching it if another
 * device chose it. False when there's none (or it isn't in Dropbox yet).
 */
async function showCustomCover(file: FileEntry): Promise<boolean> {
  const at = config?.getMeta(file.hash)?.customCover;
  const stamps = await customStamps();
  if (!at) {
    if (stamps.has(file.hash)) {
      // Another device went back to the comic's own cover.
      await setCustomStamp(file.hash, null);
      await removeCoverBlob(file.hash);
    }
    return false;
  }
  if (stamps.get(file.hash) === at) {
    const local = await getCoverBlob(file.hash);
    if (local) {
      publish(file.hash, local);
      return true;
    }
  }
  if (navigator.onLine === false) return false;
  try {
    const { bytes } = await dropbox.download(customPath(file.hash));
    const blob = new Blob([bytes as BlobPart], { type: 'image/jpeg' });
    await putCoverBlob(file.hash, blob);
    await setCustomStamp(file.hash, at);
    failed.delete(file.hash);
    reasons.delete(file.hash);
    publish(file.hash, blob);
    return true;
  } catch {
    return false;
  }
}

/** Use your own picture as a comic's cover, here and on your other devices. */
export async function setCustomCover(file: FileEntry, image: Blob): Promise<void> {
  const blob = await makeThumbnail(new Uint8Array(await image.arrayBuffer()), image.type || 'image/jpeg');
  const at = Date.now();
  await putCoverBlob(file.hash, blob);
  await setCustomStamp(file.hash, at);
  failed.delete(file.hash);
  reasons.delete(file.hash);
  publish(file.hash, blob);
  // Noted in the synced metadata, then shared. A device that looks before the
  // upload lands keeps its usual cover and looks again at the next sync. The
  // choice merges on customCoverAt, apart from what's known about the file;
  // scannedAt moves too, because Longbox 1.0 merges the whole record on it.
  const prev = config?.getMeta(file.hash);
  config?.onMeta(file.hash, { ...(prev ?? { v: META_VERSION, info: null }), customCover: at, customCoverAt: at, scannedAt: at });
  await dropbox.upload(customPath(file.hash), blob, 'overwrite');
}

/** Go back to the comic's own first page as its cover. */
export async function clearCustomCover(file: FileEntry): Promise<void> {
  const prev = config?.getMeta(file.hash);
  if (prev?.customCover) {
    const { customCover: _dropped, ...rest } = prev;
    const now = Date.now();
    config?.onMeta(file.hash, { ...rest, customCoverAt: now, scannedAt: now });
  }
  await setCustomStamp(file.hash, null);
  await removeCoverBlob(file.hash);
  urls.delete(file.hash);
  failed.delete(file.hash);
  enqueue(file, 20, false);
}

/** Forget which custom covers this device has (another Dropbox account connected). */
export function forgetCustomCovers(): void {
  customShown = null;
}

/** After syncing: pick up cover images chosen (or dropped) on another device for covers already on screen. */
export async function refreshCustomCovers(files: FileEntry[]): Promise<void> {
  const stamps = await customStamps();
  for (const f of files) {
    const at = config?.getMeta(f.hash)?.customCover;
    if ((at ?? null) === (stamps.get(f.hash) ?? null) || !urls.has(f.hash)) continue;
    urls.delete(f.hash);
    failed.delete(f.hash);
    enqueue(f, 5, false);
  }
}

// --- Failures ---------------------------------------------------------------

function codeOf(err: unknown): string | null {
  if (err instanceof ArchiveError || err instanceof ArchiveWorkerError) return err.code;
  return null;
}

function messageOf(err: unknown): string {
  return (err as Error)?.message || String(err);
}

/** Worth another go in a while: Dropbox busy or down, the network, a crashed worker. */
function isTransient(err: unknown): boolean {
  if (err instanceof DropboxError) return err.status === 429 || err.status >= 500;
  if (err instanceof ArchiveWorkerError) return err.code === 'worker';
  return err instanceof TypeError; // fetch's network failure
}

function handleFailure(job: Job, err: unknown, whole: boolean) {
  const { file } = job;
  if (isTransient(err) && job.attempts < RETRY_DELAYS.length) {
    setTimeout(() => enqueue(file, job.priority, job.manual, job.attempts + 1), RETRY_DELAYS[job.attempts]);
    return;
  }
  const code = codeOf(err);
  if (err instanceof AuthError) giveUp(file, 'Not connected to Dropbox.', false);
  else if (err instanceof DropboxError && err.isNotFound) giveUp(file, 'The file moved or was deleted after the last scan. A rescan will catch up.', false);
  else giveUp(file, messageOf(err), whole && code != null && PERMANENT.has(code), code);
  if (!(err instanceof ArchiveError || err instanceof ArchiveWorkerError || err instanceof DropboxError || err instanceof AuthError)) {
    console.warn(`Longbox: no cover for ${file.path}:`, messageOf(err));
  }
}

/** No cover for this file this session; `remember` notes it in the synced metadata for good. */
function giveUp(file: FileEntry, message: string, remember: boolean, code?: string | null) {
  failed.add(file.hash);
  reasons.set(file.hash, message);
  if (remember && code && config) {
    const prev = config.getMeta(file.hash);
    config.onMeta(file.hash, { ...(prev ?? { v: META_VERSION, info: null }), error: message, noCover: { code, v: COVER_VERSION }, scannedAt: Date.now() });
  }
  publish(file.hash, null);
}

// --- Thumbnails -------------------------------------------------------------

/** Shrink a page image into a cover thumbnail, keep it locally and share it through Dropbox. */
export async function storeCover(hash: string, bytes: Uint8Array, mime: string): Promise<void> {
  const blob = await makeThumbnail(bytes, mime);
  await putCoverBlob(hash, blob);
  failed.delete(hash);
  reasons.delete(hash);
  publish(hash, blob);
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

/** After the cover cache is cleared: forget what's in memory too, so covers are fetched or made again. */
export function forgetCovers(): void {
  urls.clear();
  failed.clear();
  reasons.clear();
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

// --- Find missing covers (Settings) ------------------------------------------

export interface CoverProblem {
  hash: string;
  name: string;
  path: string;
  reason: string;
}

export interface BulkProgress {
  running: boolean;
  total: number;
  done: number;
  made: number;
  problems: CoverProblem[];
}

interface Bulk extends BulkProgress {
  pending: Map<string, FileEntry>;
}

let bulk: Bulk | null = null;
const bulkListeners = new Set<(p: BulkProgress | null) => void>();

function bulkSnapshot(): BulkProgress | null {
  return bulk ? { running: bulk.running, total: bulk.total, done: bulk.done, made: bulk.made, problems: bulk.problems } : null;
}

function emitBulk() {
  const snap = bulkSnapshot();
  for (const fn of bulkListeners) fn(snap);
}

export function bulkProgress(): BulkProgress | null {
  return bulkSnapshot();
}

export function subscribeBulk(fn: (p: BulkProgress | null) => void): () => void {
  bulkListeners.add(fn);
  return () => bulkListeners.delete(fn);
}

function settleBulk(hash: string, made: boolean) {
  const file = bulk?.pending.get(hash);
  if (!bulk || !file) return;
  bulk.pending.delete(hash);
  bulk.done++;
  if (made) bulk.made++;
  else bulk.problems = [...bulk.problems, { hash, name: file.name, path: file.path, reason: reasons.get(hash) ?? 'No cover could be made.' }];
  if (!bulk.pending.size) bulk.running = false;
  emitBulk();
}

/** How many of these files have a cover on this device. */
export async function countCovers(files: FileEntry[]): Promise<{ have: number; total: number }> {
  const kept = await listCoverHashes();
  const hashes = new Set(files.map((f) => f.hash));
  let have = 0;
  for (const h of hashes) if (kept.has(h) || urls.has(h)) have++;
  return { have, total: hashes.size };
}

/** Make a cover for every file that doesn't have one yet, behind whatever is on screen. */
export async function findMissingCovers(files: FileEntry[]): Promise<void> {
  if (bulk?.running) return;
  const kept = await listCoverHashes();
  const todo = new Map<string, FileEntry>();
  for (const f of files) if (!kept.has(f.hash) && !urls.has(f.hash) && !todo.has(f.hash)) todo.set(f.hash, f);
  bulk = { running: todo.size > 0, total: todo.size, done: 0, made: 0, problems: [], pending: todo };
  emitBulk();
  for (const f of [...todo.values()]) {
    failed.delete(f.hash);
    enqueue(f, -1, true);
  }
}

/** Stop after the covers already being made; the rest stay as they are. */
export function stopFindingCovers(): void {
  if (!bulk) return;
  const pending = bulk.pending;
  for (const q of [queue, wholeQueue]) {
    for (const job of [...q.values()]) if (job.manual && pending.has(job.file.hash)) q.delete(job.file.hash);
  }
  for (const h of [...pending.keys()]) if (!busy(h)) pending.delete(h);
  bulk.total = bulk.done + pending.size;
  bulk.running = pending.size > 0;
  emitBulk();
}
