/**
 * App state: the Dropbox session, the file list, synced reading state and the
 * derived library. Changes are applied locally first (instant, offline-safe),
 * cached in IndexedDB, and saved to Dropbox shortly after.
 *
 * The work is split into parts (see ./parts): `sync` keeps the synced files
 * saved and up to date, `sessionActions` starts up and signs in, `scanActions`
 * scans the chosen folders, `stateActions` changes the reading state, and the
 * other parts own ComicVine, backups, the collection and reading lists.
 */
import { forgetCrops } from '../lib/annotationImages';
import { setSaver } from '../lib/appUpdate';
import { taggedCvIssueId } from '../lib/comicInfo';
import { configureCovers, forgetCustomCovers, META_VERSION, refreshCustomCovers, resetRemoteCoverIndex, stopFindingCovers } from '../lib/covers';
import { configureDetails, stopLookups } from '../lib/cvDetails';
import { dropbox } from '../lib/dropbox/api';
import { getAppKey } from '../lib/dropbox/auth';
import { hasAccountSession } from '../lib/account/config';
import type { Library } from '../lib/library';
import { mergeMeta } from '../lib/merge';
import { clearOffline } from '../lib/offline';
import { kvDelMany } from '../lib/storage';
import { emptyAnnotations, emptyCollection, emptyLists, emptyMeta, emptyState, type FileEntry } from '../lib/types';
import { annotationActions } from './parts/annotationActions';
import { loadLocal, LOCAL_KEY } from './parts/local';
import { collectionActions } from './parts/collectionActions';
import { backupPart } from './parts/backupActions';
import { comicvinePart } from './parts/comicvineActions';
import { listActions } from './parts/listActions';
import { scanPart } from './parts/scanActions';
import { sessionActions } from './parts/sessionActions';
import { stateActions } from './parts/stateActions';
import { OWNER_KEY, STATE_DIR, syncPart } from './parts/sync';
import type { Store } from './parts/types';
import { create } from 'zustand';

export { storeEvents } from './parts/events';
export type { Phase, OverrideSnapshot, NoteTarget, NotePatch, FitMode, LayoutMode, ReaderPrefs, LocalSettings, ScanStatus, SyncStatus, Account, Store } from './parts/types';
export { STATE_DIR };

/** Everything cached on this device that belongs to one Dropbox account. */
const ACCOUNT_CACHE_KEYS = ['files', 'cursors', 'state', 'meta', 'collection', 'lists', 'annotations', 'pendingCrops', 'account', 'lastScan', 'customCovers', 'remoteCovers', 'fixedCovers', 'missingSince', 'backupLook', OWNER_KEY];

const emptyLibrary: Library = {
  comics: [],
  byId: new Map(),
  series: [],
  seriesByKey: new Map(),
  creators: [],
  creatorsByKey: new Map(),
  characters: [],
  charactersByKey: new Map(),
  storylines: [],
  storylinesByKey: new Map(),
  lists: [],
  listsById: new Map(),
  bookmarks: [],
  publishers: [],
  archived: { series: [], comics: [] },
};

/** Content hashes of the current files, for ignoring news about files that aren't in the library. */
let hashIndex: { files: FileEntry[]; hashes: Set<string> } | null = null;

export const useStore = create<Store>()((set, get) => {
  const sync = syncPart({ get, set });
  const { rebuildNow, rebuildSoon, persistLocal, scheduleMetaSave, updateState, updateCollection, updateLists, updateAnnotations } = sync;

  function knownHash(hash: string): boolean {
    const files = get().files;
    if (hashIndex?.files !== files) hashIndex = { files, hashes: new Set(files.map((f) => f.hash)) };
    return hashIndex.hashes.has(hash);
  }

  /** Drop everything cached for the Dropbox account this device was using. */
  async function forgetLocalLibrary() {
    sync.forget();
    stopLookups();
    stopFindingCovers();
    scan.forget();
    forgetCustomCovers();
    resetRemoteCoverIndex();
    // Comics kept for offline reading came from this account's Dropbox.
    void clearOffline().catch(() => undefined);
    cv.forget();
    backups.forget();
    // Memory first, then the device's copy: nothing can save the old library back in between.
    set({
      files: [],
      cursors: {},
      state: emptyState(),
      meta: emptyMeta(),
      collection: emptyCollection(),
      lists: emptyLists(),
      annotations: emptyAnnotations(),
      library: emptyLibrary,
      account: null,
      scan: { running: false, seen: 0, error: null, lastScan: null },
      sync: { status: 'idle', error: null, lastSaved: null },
    });
    await kvDelMany(ACCOUNT_CACHE_KEYS);
    await forgetCrops();
  }

  configureDetails({
    key: () => get().state.settings.comicvineKey,
    has: (id) => !!get().meta.cvIssues?.[String(id)],
    record: (detail) => get().recordCvIssue(detail),
  });

  configureCovers({
    coversDir: `${STATE_DIR}/covers`,
    onMeta: (hash, meta) => get().recordMeta(hash, meta),
    getMeta: (hash) => get().meta.comics[hash],
    shareCovers: () => get().local.shareCovers,
  });

  dropbox.onSignedOut = (reason) =>
    set({ phase: getAppKey() || hasAccountSession() ? 'signed-out' : 'setup', authError: reason || 'Your Dropbox connection expired. Connect again to keep syncing.' });

  setSaver(() => get().saveNow());

  if (typeof window !== 'undefined') {
    // Leaving the page: write the local copy at once (a save to Dropbox may not finish before
    // the page goes), so a change made a moment before reloading or closing isn't lost.
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void get().saveNow();
      else {
        // Another tab may have read on (offline, even) while this one sat in the background.
        void sync.foldInDiskCopy();
        void sync.refreshFromDropbox();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', () => void get().saveNow());
    window.addEventListener('online', () => sync.saveDirty());
  }

  const cv = comicvinePart({
    get,
    set,
    updateState,
    rebuildNow,
    rebuildSoon,
    persistLocal,
    scheduleMetaSave,
    markPrecious: sync.markPrecious,
    session: sync.session,
  });

  const backups = backupPart({
    get,
    set,
    changedAll() {
      rebuildNow();
      persistLocal();
      sync.scheduleStateSave(800);
      sync.scheduleCollectionSave(800);
      sync.scheduleListsSave(800);
      sync.scheduleAnnotationsSave(800);
      scheduleMetaSave(1500);
      void refreshCustomCovers(get().files);
    },
    markPrecious: sync.markPrecious,
    session: sync.session,
    blocked: sync.blocked,
  });

  const scan = scanPart({
    get,
    set,
    updateState,
    updateCollection,
    rebuildNow,
    persistLocal,
    scheduleMetaSave,
    scheduleTagMatch: (delay) => cv.scheduleTagMatch(delay),
    session: sync.session,
  });

  return {
    phase: 'boot',
    authError: null,
    account: null,
    member: null,
    files: [],
    cursors: {},
    state: emptyState(),
    meta: emptyMeta(),
    collection: emptyCollection(),
    lists: emptyLists(),
    annotations: emptyAnnotations(),
    library: emptyLibrary,
    scan: { running: false, seen: 0, error: null, lastScan: null },
    sync: { status: 'idle', error: null, lastSaved: null },
    local: loadLocal(),

    ...cv.actions,
    ...backups.actions,
    ...collectionActions({ get, updateCollection }),
    ...listActions({ get, updateLists }),
    ...annotationActions({ get, updateAnnotations }),
    ...sessionActions({ get, set, sync, forgetLocalLibrary, scheduleWeeklyBackup: () => backups.scheduleWeekly() }),
    ...scan.actions,
    ...stateActions({ get, updateState, settleReadingRebuild: sync.settleReadingRebuild }),

    setLocal(patch) {
      const local = { ...get().local, ...patch };
      set({ local });
      try {
        window.localStorage.setItem(LOCAL_KEY, JSON.stringify(local));
      } catch {
        /* ignore */
      }
    },

    setReaderPrefs(patch) {
      get().setLocal({ reader: { ...get().local.reader, ...patch } });
    },

    recordMeta(hash, meta) {
      // News about a file that isn't in the library (any more): a late cover job, say.
      if (!knownHash(hash)) return;
      // A cover chosen or cleared just now (background cover jobs don't carry the choice at all).
      if (meta.customCoverAt && meta.customCoverAt > (get().meta.comics[hash]?.customCoverAt ?? 0)) sync.markPrecious();
      // A file back after its record was dropped: the new record has to outlast the tombstone,
      // which another device's clock may have put a little ahead of this one's.
      const tomb = get().meta.pruned?.[hash];
      const scannedAt = tomb != null && (meta.scannedAt ?? 0) <= tomb ? tomb + 1 : meta.scannedAt;
      const merged = mergeMeta(get().meta, { version: 1, comics: { [hash]: { ...meta, v: meta.v ?? META_VERSION, scannedAt } }, cv: {} });
      set({ meta: merged });
      rebuildSoon(250);
      persistLocal();
      scheduleMetaSave();
      if (taggedCvIssueId(meta.info)) cv.scheduleTagMatch();
    },

    flush: sync.flush,

    async saveNow() {
      await sync.persistIfPending();
      await get().flush();
    },
  };
});
