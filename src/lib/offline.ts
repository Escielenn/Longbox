/**
 * Offline reading: whole series, storylines and reading lists downloaded to
 * this device, kept apart from the recently read comics (which come and go)
 * until you remove them. One download at a time, in the background; a
 * dropped connection pauses the queue until the device is back online.
 *
 * The index of what's kept is read afresh for every change, under a lock
 * other tabs respect too, so two tabs downloading at once don't write over
 * each other's records.
 */
import { clear, createStore, del, get, set, type UseStore } from 'idb-keyval';
import { blobFromBytes, comicDataFromBlob, type ComicData } from './bigBlob';
import { dropbox } from './dropbox/api';
import { kvGet, kvSet } from './storage';
import type { FileEntry } from './types';

/** What a download was for: a series, a storyline or a reading list. */
export interface OfflineGroup {
  /** "series:<key>", "storyline:<key>" or "list:<id>". */
  key: string;
  label: string;
}

interface OfflineEntry {
  hash: string;
  fileId: string;
  size: number;
  addedAt: number;
  /** The groups it was downloaded for; it goes when the last of them is removed. */
  groups: string[];
}

interface OfflineIndex {
  entries: OfflineEntry[];
  groups: Record<string, { label: string; addedAt: number }>;
}

export interface OfflineProgress {
  /** Comics waiting, the one downloading included. */
  waiting: number;
  done: number;
  /** The group of the comic downloading now. */
  label: string | null;
  /** Bytes of the comic downloading now. */
  loaded: number;
  total: number;
  /** Paused for a connection. */
  paused: boolean;
  error: string | null;
}

const INDEX = 'offlineIndex';
let db: UseStore | null = null;
const store = () => (db ??= createStore('longbox-offline', 'comics'));

/** An IndexedDB call that may fail, or throw outright where there's no IndexedDB: either way, carry on. */
async function quietly(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch {
    /* nothing to remove, or nowhere to remove it from */
  }
}

async function readIndex(): Promise<OfflineIndex> {
  const ix = await kvGet<OfflineIndex>(INDEX);
  return ix && Array.isArray(ix.entries) && ix.groups ? ix : { entries: [], groups: {} };
}

let chain: Promise<unknown> = Promise.resolve();
/** Change the index: read it, change it, write it, with no other change (in this tab or another) in between. */
function changeIndex<T>(fn: (ix: OfflineIndex) => Promise<T> | T): Promise<T> {
  const step = async () => {
    const ix = await readIndex();
    const out = await fn(ix);
    await kvSet(INDEX, ix);
    return out;
  };
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  const run = () => (locks ? (locks.request('longbox-offline-index', step) as Promise<T>) : step());
  const next = chain.then(run, run);
  chain = next.catch(() => undefined);
  return next;
}

interface Job {
  file: FileEntry;
  /** Every group that wants this comic. */
  groups: Set<string>;
  abort?: AbortController;
}
const queue: Job[] = [];
let running = false;
let progress: OfflineProgress | null = null;
const listeners = new Set<(p: OfflineProgress | null) => void>();
let changeListeners = new Set<() => void>();
let retryTimer: ReturnType<typeof setTimeout> | null = null;

function emit() {
  for (const l of listeners) l(progress);
}
function changed() {
  for (const l of changeListeners) l();
}

export function offlineProgress(): OfflineProgress | null {
  return progress;
}

export function subscribeOffline(fn: (p: OfflineProgress | null) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Told when what's kept offline, or what's waiting to download, changes (not as bytes come in). */
export function subscribeOfflineChanges(fn: () => void): () => void {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

/** The space allowed when you haven't chosen: 1 GB on a phone, 2 GB elsewhere. */
export function defaultOfflineMB(phone: boolean): number {
  return phone ? 1000 : 2000;
}

export async function isOfflineCopy(hash: string): Promise<boolean> {
  return (await readIndex()).entries.some((e) => e.hash === hash);
}

/** This device's offline copy of a comic, if it has one. */
export async function getOfflineArchive(hash: string): Promise<ComicData | null> {
  try {
    if (!(await isOfflineCopy(hash))) return null;
    const blob = await get<Blob>(hash, store());
    return blob ? await comicDataFromBlob(blob) : null;
  } catch {
    return null;
  }
}

export interface OfflineUsage {
  bytes: number;
  count: number;
  groups: Array<{ key: string; label: string; count: number; bytes: number }>;
}

export async function offlineUsage(): Promise<OfflineUsage> {
  const ix = await readIndex();
  const groups = Object.entries(ix.groups)
    .map(([key, g]) => {
      const mine = ix.entries.filter((e) => e.groups.includes(key));
      return { key, label: g.label, count: mine.length, bytes: mine.reduce((n, e) => n + e.size, 0), addedAt: g.addedAt };
    })
    .sort((a, b) => b.addedAt - a.addedAt)
    .map(({ addedAt: _a, ...g }) => g);
  return { bytes: ix.entries.reduce((n, e) => n + e.size, 0), count: ix.entries.length, groups };
}

/** How much of a group is on this device for it: comics kept for it, comics in it, and comics waiting for it. */
export async function groupStatus(group: string, files: FileEntry[]): Promise<{ have: number; total: number; queued: number }> {
  const ix = await readIndex();
  const kept = new Set(ix.entries.filter((e) => e.groups.includes(group)).map((e) => e.hash));
  return {
    have: files.filter((f) => kept.has(f.hash)).length,
    total: files.length,
    queued: queue.filter((j) => j.groups.has(group)).length,
  };
}

export type DownloadPlan = { ok: true; queued: number; bytes: number } | { ok: false; needMB: number; leftMB: number };

/**
 * Download these comics for offline reading, as part of a group. Comics
 * already kept, or already on their way, just join the group. Refused when
 * they'd go over the space allowed.
 */
export async function downloadForOffline(group: OfflineGroup, files: FileEntry[], budgetMB: number): Promise<DownloadPlan> {
  const plan = await changeIndex((ix): DownloadPlan => {
    const kept = new Map(ix.entries.map((e) => [e.hash, e]));
    const waiting = new Map(queue.map((j) => [j.file.hash, j]));
    const fresh = files.filter((f, i) => !kept.has(f.hash) && !waiting.has(f.hash) && files.findIndex((g) => g.hash === f.hash) === i);
    const used = ix.entries.reduce((n, e) => n + e.size, 0) + queue.reduce((n, j) => n + j.file.size, 0);
    const need = fresh.reduce((n, f) => n + f.size, 0);
    const budget = budgetMB * 1024 * 1024;
    if (used + need > budget) return { ok: false, needMB: Math.ceil(need / 1048576), leftMB: Math.max(0, Math.floor((budget - used) / 1048576)) };

    ix.groups[group.key] = { label: group.label, addedAt: ix.groups[group.key]?.addedAt ?? Date.now() };
    for (const f of files) {
      const e = kept.get(f.hash);
      if (e && !e.groups.includes(group.key)) e.groups.push(group.key);
      waiting.get(f.hash)?.groups.add(group.key);
    }
    for (const f of fresh) queue.push({ file: f, groups: new Set([group.key]) });
    return { ok: true, queued: fresh.length, bytes: need };
  });
  if (!plan.ok) return plan;
  // Kept offline means kept: ask the browser not to clear it when space runs low.
  void navigator.storage?.persist?.().catch(() => false);
  if (plan.queued) {
    if (progress) progress = { ...progress, waiting: queue.length };
    else progress = { waiting: queue.length, done: 0, label: group.label, loaded: 0, total: 0, paused: false, error: null };
    emit();
  }
  changed();
  void run();
  return plan;
}

function pausedForConnection(job: Job) {
  if (!progress) return;
  progress = { ...progress, paused: true, label: progress.label, waiting: queue.length };
  emit();
  // 'online' doesn't always come (a flaky connection, say): try again in a while too.
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (queue[0] === job) resumeOfflineDownloads();
  }, 30_000);
}

async function run(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const job = queue[0];
      if (!job.groups.size) {
        queue.shift();
        continue;
      }
      const labels = (await readIndex()).groups;
      const label = [...job.groups].map((g) => labels[g]?.label).find(Boolean) ?? null;
      progress = { done: progress?.done ?? 0, error: null, waiting: queue.length, label, loaded: 0, total: job.file.size, paused: false };
      emit();
      job.abort = new AbortController();
      try {
        const { bytes } = await dropbox.download(job.file.id, {
          expectedSize: job.file.size,
          signal: job.abort.signal,
          onProgress: (loaded, total) => {
            if (progress && queue[0] === job) {
              progress = { ...progress, loaded, total: total || job.file.size };
              emit();
            }
          },
        });
        // Stopped, or its groups removed, while it downloaded: don't keep it.
        if (queue[0] !== job || !job.groups.size) continue;
        const kept = await changeIndex(async (ix) => {
          const groups = [...job.groups].filter((g) => ix.groups[g]);
          if (!groups.length) return false;
          await set(job.file.hash, blobFromBytes(bytes), store());
          const existing = ix.entries.find((e) => e.hash === job.file.hash);
          if (existing) existing.groups = [...new Set([...existing.groups, ...groups])];
          else ix.entries.push({ hash: job.file.hash, fileId: job.file.id, size: job.file.size, addedAt: Date.now(), groups });
          return true;
        });
        if (queue[0] === job) queue.shift();
        if (progress) progress = { ...progress, done: progress.done + (kept ? 1 : 0), waiting: queue.length };
        emit();
        changed();
      } catch (err) {
        if (queue[0] !== job) continue;
        // Its groups were removed while it downloaded (which stops the download): on to the next.
        if (!job.groups.size) {
          queue.shift();
          changed();
          continue;
        }
        const offline = err instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false);
        if (offline) {
          // Back online (or in a while), it carries on.
          pausedForConnection(job);
          return;
        }
        // This one can't be had (gone from Dropbox, say): skip it and go on.
        queue.shift();
        if (progress) progress = { ...progress, error: (err as Error).message || 'A download failed.', waiting: queue.length };
        emit();
        changed();
      } finally {
        job.abort = undefined;
      }
    }
    progress = null;
    emit();
  } finally {
    running = false;
  }
}

/** Carry on with paused downloads (the device is back online). */
export function resumeOfflineDownloads(): void {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  void run();
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', resumeOfflineDownloads);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && progress?.paused) resumeOfflineDownloads();
  });
}

/** Stop downloading; what's already kept stays. */
export function stopOfflineDownloads(): void {
  for (const job of queue) job.abort?.abort();
  queue.length = 0;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  progress = null;
  emit();
  changed();
}

/** Take a group off the device: its comics go unless another group keeps them. */
export async function removeOffline(groupKey: string): Promise<void> {
  for (let i = queue.length - 1; i >= 0; i--) {
    const job = queue[i];
    if (!job.groups.delete(groupKey) || job.groups.size) continue;
    if (i === 0) job.abort?.abort();
    else queue.splice(i, 1);
  }
  await changeIndex(async (ix) => {
    delete ix.groups[groupKey];
    const keep: OfflineEntry[] = [];
    for (const e of ix.entries) {
      e.groups = e.groups.filter((g) => g !== groupKey);
      if (e.groups.length) keep.push(e);
      else await quietly(() => del(e.hash, store()));
    }
    ix.entries = keep;
  });
  if (progress) {
    progress = { ...progress, waiting: queue.length };
    emit();
  }
  changed();
}

/** Remove everything kept offline on this device. */
export async function clearOffline(): Promise<void> {
  stopOfflineDownloads();
  await changeIndex(async (ix) => {
    // Everything in the store, not only what the index names (a copy saved as a tab closed, say).
    await quietly(() => clear(store()));
    ix.entries = [];
    ix.groups = {};
  });
  changed();
}

/** Forget this device's offline copies for good (another account connected). */
export async function forgetOffline(): Promise<void> {
  await clearOffline();
}

/** For tests: start from nothing. */
export function resetOfflineForTests(): void {
  queue.length = 0;
  progress = null;
  running = false;
  chain = Promise.resolve();
  changeListeners = new Set();
}
