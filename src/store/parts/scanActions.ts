/**
 * Scanning the chosen Dropbox folders for comics: choosing the folders,
 * scanning them (picking up files that moved), and letting go of what's
 * known about files gone for a month.
 */
import { dropbox } from '../../lib/dropbox/api';
import { AuthError } from '../../lib/dropbox/auth';
import { applyScan, normalizeRoots, scanRoot, tidyFiles } from '../../lib/dropbox/scan';
import { relinkBookmarks, relinkMovedFiles } from '../../lib/library';
import { seedStamps } from '../../lib/merge';
import { pruneMeta, sameMarks } from '../../lib/metaPrune';
import { resetRemoteCoverIndex } from '../../lib/covers';
import { kvGet, kvSet } from '../../lib/storage';
import type { FileEntry, SyncedCollection, SyncedMeta, SyncedState } from '../../lib/types';
import { messageOf, networkish } from './errors';
import type { Phase, ScanStatus, Store, StoreActions } from './types';

export interface ScanContext {
  get(): Store;
  set(partial: { files?: FileEntry[]; cursors?: Record<string, string>; scan?: ScanStatus; meta?: SyncedMeta; phase?: Phase; authError?: string | null }): void;
  updateState(mutate: (s: SyncedState) => SyncedState, rebuild?: 'now' | 'later' | 'reading'): void;
  updateCollection(mutate: (c: SyncedCollection) => SyncedCollection): void;
  rebuildNow(): void;
  persistLocal(): void;
  scheduleMetaSave(delay?: number): void;
  /** New files were found: match their series from their tags a little later. */
  scheduleTagMatch(delay?: number): void;
  /** Which session this is: work started in an earlier one (before a sign-out) is dropped. */
  session(): number;
}

type ScanActions = Pick<StoreActions, 'setRoots' | 'rescan'>;

export interface ScanPart {
  actions: ScanActions;
  /** Another account: a scan still running is thrown away, and its missing files forgotten. */
  forget(): void;
}

type ScanJob = Promise<void> & { gen?: number };

export function scanPart(ctx: ScanContext): ScanPart {
  const { get, set, updateState, updateCollection, rebuildNow, persistLocal, scheduleMetaSave } = ctx;

  let scanning: ScanJob | null = null;

  /** Bumped when the folders change (or the account does): a scan started before then is thrown away. */
  let scanGen = 0;

  /** Since when this device's scans haven't found each file on record (by content hash), read in at the first scan. */
  let missingSince: Record<string, number> | null = null;

  /**
   * After a complete scan: what's known about files gone from your folders a
   * month goes, here and (through a tombstone) on every device.
   */
  async function pruneGone(files: FileEntry[]) {
    const session = ctx.session();
    missingSince ??= (await kvGet<Record<string, number>>('missingSince')) ?? {};
    if (session !== ctx.session()) return;
    const before = missingSince;
    const r = pruneMeta(get().meta, new Set(files.map((f) => f.hash)), before, Date.now());
    missingSince = r.missing;
    if (!sameMarks(before, r.missing)) void kvSet('missingSince', r.missing);
    if (r.meta === get().meta) return;
    set({ meta: r.meta });
    persistLocal();
    scheduleMetaSave(10000);
  }

  const actions: ScanActions = {
    async setRoots(roots) {
      const clean = normalizeRoots(roots);
      const removed = get().state.settings.roots.filter((r) => !clean.includes(r));
      const cursors = { ...get().cursors };
      for (const r of removed) delete cursors[r];
      // A scan already running was for the old folders; its results are thrown away.
      scanGen++;
      set({ files: tidyFiles(get().files, clean), cursors });
      const now = Date.now();
      updateState((s) => ({ ...s, settings: { ...s.settings, roots: clean, updatedAt: now, changedAt: { ...seedStamps(s.settings), roots: now } } }));
      set({ phase: clean.length ? 'ready' : 'folders' });
      await get().rescan();
    },

    async rescan(full = false) {
      if (scanning) {
        const running = scanning;
        await running;
        // The folders changed while that scan ran: scan again for the current ones.
        if (running.gen !== scanGen) return get().rescan(full);
        return;
      }
      let roots = get().state.settings.roots;
      const tidy = normalizeRoots(roots);
      if (tidy.join('\n') !== roots.join('\n')) {
        // Folders chosen inside other chosen folders (saved by an older Longbox) would list comics
        // twice. Tidied quietly: not stamped as a change, so it can't beat a newer folder choice
        // made on another device.
        roots = tidy;
        updateState((s) => ({ ...s, settings: { ...s.settings, roots: tidy } }));
      }
      if (!roots.length || !dropbox.signedIn) return;
      const gen = scanGen;
      set({ scan: { ...get().scan, running: true, seen: 0, error: null } });
      let job: ScanJob | null = null;
      job = (async () => {
        try {
          const before = get().files;
          let files = before;
          const cursors = { ...get().cursors };
          for (const root of roots) {
            const result = await scanRoot(root, full ? null : (cursors[root] ?? null), (seen) => gen === scanGen && set({ scan: { ...get().scan, seen } }));
            if (gen !== scanGen) return;
            files = applyScan(files, result);
            cursors[root] = result.cursor;
          }
          if (gen !== scanGen) return;
          files = tidyFiles(files, roots);
          const lastScan = Date.now();
          set({ files, cursors, scan: { running: false, seen: files.length, error: null, lastScan } });
          void kvSet('lastScan', lastScan);
          const moved = relinkMovedFiles(before, files, get().state.reading, get().state.comicOverrides, roots);
          if (moved) {
            updateState((s) => {
              const reading = { ...s.reading, ...moved.reading };
              const comicOverrides = { ...s.comicOverrides, ...moved.overrides };
              const pruned = { ...s.pruned };
              for (const id of moved.moved) {
                delete reading[id];
                delete comicOverrides[id];
                pruned[id] = lastScan;
              }
              return { ...s, reading, comicOverrides, pruned };
            });
          }
          const movedMarks = relinkBookmarks(files, get().collection.bookmarks);
          if (movedMarks) updateCollection((c) => ({ ...c, bookmarks: { ...c.bookmarks, ...movedMarks } }));
          rebuildNow();
          persistLocal();
          resetRemoteCoverIndex();
          ctx.scheduleTagMatch(4000);
          void pruneGone(files);
        } catch (err) {
          if (gen !== scanGen) return;
          set({ scan: { ...get().scan, running: false, error: networkish(err) ? 'Offline. Showing your last scan.' : messageOf(err) } });
          if (err instanceof AuthError) set({ phase: 'signed-out', authError: err.message });
        } finally {
          if (scanning === job) scanning = null;
          if (gen !== scanGen && !scanning) set({ scan: { ...get().scan, running: false } });
        }
      })() as ScanJob;
      job.gen = gen;
      scanning = job;
      return job;
    },
  };

  return {
    actions,
    forget() {
      scanGen++;
      missingSince = null;
    },
  };
}
