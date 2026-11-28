/**
 * Backups in the store: making one, restoring one (merged in or in place of
 * everything), and saving one to Dropbox each week.
 */
import { makeBackup, restoreBackup, encodeBackup, type Backup, type Kept } from '../../lib/backup';
import { dropbox } from '../../lib/dropbox/api';
import { BACKUP_EVERY, listBackups, newestBackupAt, saveBackupToDropbox } from '../../lib/dropbox/backups';
import { kvGet, kvSet } from '../../lib/storage';
import type { SyncedAnnotations, SyncedCollection, SyncedLists, SyncedMeta, SyncedState } from '../../lib/types';
import { APP_VERSION } from '../../lib/version';
import type { Store, StoreActions } from './types';

const DAY = 24 * 60 * 60 * 1000;
/** IndexedDB key: when this device last looked whether a weekly backup was due. */
export const BACKUP_LOOK_KEY = 'backupLook';

export interface BackupContext {
  get(): Store;
  set(partial: { state: SyncedState; collection: SyncedCollection; lists: SyncedLists; annotations: SyncedAnnotations; meta: SyncedMeta }): void;
  /** Everything changed at once: rebuild, keep a local copy and send all of it to Dropbox soon. */
  changedAll(): void;
  /** A change that must reach Dropbox before this account is disconnected. */
  markPrecious(): void;
  /** Which session this is: work started in an earlier one (before a sign-out) is dropped. */
  session(): number;
  /** Saves are held back (a newer Longbox wrote the files in Dropbox). */
  blocked(): boolean;
}

type BackupActions = Pick<StoreActions, 'makeBackup' | 'restoreBackup' | 'backUpToDropbox'>;

export interface BackupPart {
  actions: BackupActions;
  /** A little after Dropbox caught up: save a backup when the newest is a week old (looked at once a day). */
  scheduleWeekly(delay?: number): void;
  /** Another account: stop waiting to back up the last one. */
  forget(): void;
}

export function backupPart(ctx: BackupContext): BackupPart {
  const { get } = ctx;
  let weeklyTimer: ReturnType<typeof setTimeout> | null = null;

  const kept = (): Kept => {
    const s = get();
    return { state: s.state, collection: s.collection, lists: s.lists, annotations: s.annotations, meta: s.meta };
  };

  /** Anything of yours to back up: reading, notes, bookmarks, lists, corrections. */
  function holdsSomething(): boolean {
    const s = get();
    return (
      Object.keys(s.state.reading).length > 0 ||
      Object.keys(s.collection.notes).length > 0 ||
      Object.keys(s.collection.bookmarks).length > 0 ||
      Object.keys(s.annotations.notes).length > 0 ||
      Object.keys(s.lists.lists).length > 0 ||
      Object.keys(s.state.comicOverrides).length > 0 ||
      Object.keys(s.state.seriesOverrides).length > 0
    );
  }

  async function weekly(gen: number) {
    const s = get();
    if (gen !== ctx.session() || s.phase !== 'ready' || s.state.settings.weeklyBackups === false || !dropbox.signedIn || ctx.blocked()) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (!holdsSomething()) return;
    const looked = (await kvGet<number>(BACKUP_LOOK_KEY)) ?? 0;
    if (Date.now() - looked < DAY) return;
    const newest = newestBackupAt(await listBackups());
    if (gen !== ctx.session()) return;
    if (newest == null || Date.now() - newest >= BACKUP_EVERY) await saveBackupToDropbox(await encodeBackup(makeBackup(kept(), APP_VERSION)));
    if (gen === ctx.session()) await kvSet(BACKUP_LOOK_KEY, Date.now());
  }

  const actions: BackupActions = {
    makeBackup() {
      return makeBackup(kept(), APP_VERSION);
    },

    restoreBackup(backup: Backup, mode) {
      const next = restoreBackup(kept(), backup, mode);
      // Covers you chose and storylines can't be looked up again.
      ctx.markPrecious();
      ctx.set(next);
      ctx.changedAll();
    },

    async backUpToDropbox() {
      const kept = await saveBackupToDropbox(await encodeBackup(get().makeBackup()));
      await kvSet(BACKUP_LOOK_KEY, Date.now());
      return kept;
    },
  };

  return {
    actions,
    scheduleWeekly(delay = 15_000) {
      if (weeklyTimer) clearTimeout(weeklyTimer);
      const gen = ctx.session();
      weeklyTimer = setTimeout(() => {
        weeklyTimer = null;
        void weekly(gen).catch(() => undefined); // best effort: next session tries again
      }, delay);
    },
    forget() {
      if (weeklyTimer) clearTimeout(weeklyTimer);
      weeklyTimer = null;
    },
  };
}
