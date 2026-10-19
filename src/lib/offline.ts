/**
 * Offline reading: whole series, storylines and reading lists downloaded to
 * this device, kept apart from the recently read comics (which come and go)
 * until you remove them. One download at a time, in the background; a
 * dropped connection pauses the queue until the device is back online.
 */
import { createStore, del, get, set, type UseStore } from 'idb-keyval';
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

let index: OfflineIndex | null = null;
async function loadIndex(): Promise<OfflineIndex> {
  if (!index) index = (await kvGet<OfflineIndex>(INDEX)) ?? { entries: [], groups: {} };
  return index;
}
async function saveIndex(): Promise<void> {
  if (index) await kvSet(INDEX, index);
}

interface Job {
  file: FileEntry;
  group: string;
}
const queue: Job[] = [];
let running = false;
let progress: OfflineProgress | null = null;
const listeners = new Set<(p: OfflineProgress | null) => void>();
let changeListeners = new Set<() => void>();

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

/** Told when what's kept offline changes (a download finished, a group removed). */
export function subscribeOfflineChanges(fn: () => void): () => void {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

/** The space allowed when you haven't chosen: 1 GB on a phone, 2 GB elsewhere. */
export function defaultOfflineMB(phone: boolean): number {
  return phone ? 1000 : 2000;
}

export async function isOfflineCopy(hash: string): Promise<boolean> {
  return (await loadIndex()).entries.some((e) => e.hash === hash);
}

/** This device's offline copy of a comic, if it has one. */
export async function getOfflineArchive(hash: string): Promise<ArrayBuffer | null> {
  try {
    if (!(await isOfflineCopy(hash))) return null;
    const blob = await get<Blob>(hash, store());
    return blob ? await blob.arrayBuffer() : null;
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
  const ix = await loadIndex();
  const groups = Object.entries(ix.groups)
    .map(([key, g]) => {
      const mine = ix.entries.filter((e) => e.groups.includes(key));
      return { key, label: g.label, count: mine.length, bytes: mine.reduce((n, e) => n + e.size, 0), addedAt: g.addedAt };
    })
    .sort((a, b) => b.addedAt - a.addedAt)
    .map(({ addedAt: _a, ...g }) => g);
  return { bytes: ix.entries.reduce((n, e) => n + e.size, 0), count: ix.entries.length, groups };
}

/** How much of a group is on this device: comics kept, and comics in it. */
export async function groupStatus(group: string, files: FileEntry[]): Promise<{ have: number; total: number; queued: number }> {
  const ix = await loadIndex();
  const kept = new Set(ix.entries.map((e) => e.hash));
  return {
    have: files.filter((f) => kept.has(f.hash)).length,
    total: files.length,
    queued: queue.filter((j) => j.group === group).length,
  };
}

export type DownloadPlan = { ok: true; queued: number; bytes: number } | { ok: false; needMB: number; leftMB: number };

/**
 * Download these comics for offline reading, as part of a group. Comics
 * already kept just join the group. Refused when they'd go over the space
 * allowed.
 */
export async function downloadForOffline(group: OfflineGroup, files: FileEntry[], budgetMB: number): Promise<DownloadPlan> {
  const ix = await loadIndex();
  const kept = new Map(ix.entries.map((e) => [e.hash, e]));
  const queuedHashes = new Set(queue.map((j) => j.file.hash));
  const fresh = files.filter((f, i) => !kept.has(f.hash) && !queuedHashes.has(f.hash) && files.findIndex((g) => g.hash === f.hash) === i);
  const used = ix.entries.reduce((n, e) => n + e.size, 0) + queue.reduce((n, j) => n + j.file.size, 0);
  const need = fresh.reduce((n, f) => n + f.size, 0);
  const budget = budgetMB * 1024 * 1024;
  if (used + need > budget) return { ok: false, needMB: Math.ceil(need / 1048576), leftMB: Math.max(0, Math.floor((budget - used) / 1048576)) };

  ix.groups[group.key] = { label: group.label, addedAt: ix.groups[group.key]?.addedAt ?? Date.now() };
  for (const f of files) {
    const e = kept.get(f.hash);
    if (e && !e.groups.includes(group.key)) e.groups.push(group.key);
  }
  await saveIndex();
  // Kept offline means kept: ask the browser not to clear it when space runs low.
  void navigator.storage?.persist?.().catch(() => false);
  for (const f of fresh) queue.push({ file: f, group: group.key });
  if (progress) progress = { ...progress, waiting: queue.length };
  else progress = { waiting: queue.length, done: 0, label: group.label, loaded: 0, total: 0, paused: false, error: null };
  emit();
  changed();
  void run();
  return { ok: true, queued: fresh.length, bytes: need };
}

async function run(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const job = queue[0];
      const ix = await loadIndex();
      const label = ix.groups[job.group]?.label ?? null;
      if (!ix.groups[job.group]) {
        queue.shift();
        continue;
      }
      progress = { ...(progress ?? { done: 0, error: null }), waiting: queue.length, label, loaded: 0, total: job.file.size, paused: false, error: null } as OfflineProgress;
      emit();
      try {
        const { bytes } = await dropbox.download(job.file.id, {
          expectedSize: job.file.size,
          onProgress: (loaded, total) => {
            if (progress) {
              progress = { ...progress, loaded, total: total || job.file.size };
              emit();
            }
          },
        });
        // Stopped, or its group removed, while it downloaded: don't keep it.
        if (queue[0] !== job) continue;
        const now = await loadIndex();
        if (!now.groups[job.group]) {
          queue.shift();
          continue;
        }
        await set(job.file.hash, new Blob([bytes.slice().buffer as ArrayBuffer]), store());
        const existing = now.entries.find((e) => e.hash === job.file.hash);
        if (existing) {
          if (!existing.groups.includes(job.group)) existing.groups.push(job.group);
        } else {
          now.entries.push({ hash: job.file.hash, fileId: job.file.id, size: job.file.size, addedAt: Date.now(), groups: [job.group] });
        }
        await saveIndex();
        queue.shift();
        progress = { ...progress!, done: progress!.done + 1, waiting: queue.length };
        emit();
        changed();
      } catch (err) {
        const offline = err instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false);
        if (offline) {
          // Back online, it carries on.
          progress = { ...progress!, paused: true };
          emit();
          return;
        }
        // This one can't be had (gone from Dropbox, say): skip it and go on.
        queue.shift();
        progress = { ...progress!, error: (err as Error).message || 'A download failed.', waiting: queue.length };
        emit();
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
  void run();
}

if (typeof window !== 'undefined') window.addEventListener('online', resumeOfflineDownloads);

/** Stop downloading; what's already kept stays. */
export function stopOfflineDownloads(): void {
  queue.length = 0;
  progress = null;
  emit();
  changed();
}

/** Take a group off the device: its comics go unless another group keeps them. */
export async function removeOffline(groupKey: string): Promise<void> {
  const ix = await loadIndex();
  delete ix.groups[groupKey];
  for (let i = queue.length - 1; i > 0; i--) if (queue[i].group === groupKey) queue.splice(i, 1);
  const keep: OfflineEntry[] = [];
  for (const e of ix.entries) {
    e.groups = e.groups.filter((g) => g !== groupKey);
    if (e.groups.length) keep.push(e);
    else await del(e.hash, store()).catch(() => undefined);
  }
  ix.entries = keep;
  await saveIndex();
  if (progress) {
    progress = { ...progress, waiting: queue.length };
    emit();
  }
  changed();
}

/** Remove everything kept offline on this device. */
export async function clearOffline(): Promise<void> {
  const ix = await loadIndex();
  stopOfflineDownloads();
  for (const e of ix.entries) await del(e.hash, store()).catch(() => undefined);
  index = { entries: [], groups: {} };
  await saveIndex();
  changed();
}

/** Forget this device's offline copies for good (another account connected). */
export async function forgetOffline(): Promise<void> {
  await clearOffline();
}

/** For tests: start from nothing. */
export function resetOfflineForTests(): void {
  index = null;
  queue.length = 0;
  progress = null;
  running = false;
  changeListeners = new Set();
}
