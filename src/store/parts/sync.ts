/**
 * Keeping the store's synced files in step: changes are applied locally first
 * (instant, offline-safe), cached in IndexedDB, and saved to Dropbox shortly
 * after. This part owns the timers, the "dirty" marks and the saves for the
 * four synced files (reading state, metadata, collection, lists), rebuilding
 * the library, the device's own copy, and pulling in what other devices did.
 */
import { flushCrops } from '../../lib/annotationImages';
import { checkForUpdate } from '../../lib/appUpdate';
import { refreshCustomCovers, resetRemoteCoverIndex } from '../../lib/covers';
import { annotationsHaveNews, isSyncedAnnotations, mergeAnnotations } from '../../lib/annotations';
import { AnnotationFiles } from '../../lib/dropbox/annotationFiles';
import { dropbox } from '../../lib/dropbox/api';
import { MetaFiles } from '../../lib/dropbox/metaFiles';
import { NewerVersionError, SyncedJsonFile } from '../../lib/dropbox/syncFile';
import { buildLibrary } from '../../lib/library';
import { collectionHasNews, isSyncedCollection, isSyncedLists, isSyncedState, listsHaveNews, mergeCollection, mergeLists, mergeMeta, mergeState, metaHasNews, stateHasNews } from '../../lib/merge';
import { kvGet, kvSetMany } from '../../lib/storage';
import type { SyncedAnnotations, SyncedCollection, SyncedLists, SyncedState } from '../../lib/types';
import { messageOf, networkish } from './errors';
import type { Store, StoreData, SyncStatus } from './types';

export const STATE_DIR = '/Apps/Longbox';

/** IndexedDB key holding the Dropbox account id the cached library belongs to. */
export const OWNER_KEY = 'owner';

export type PersistedPart = 'files' | 'cursors' | 'state' | 'meta' | 'collection' | 'lists' | 'annotations';

const PERSISTED_PARTS: PersistedPart[] = ['files', 'cursors', 'state', 'meta', 'collection', 'lists', 'annotations'];

export interface SyncContext {
  get(): Store;
  set(partial: Partial<StoreData>): void;
}

export interface SyncEngine {
  rebuildNow(): void;
  rebuildSoon(delay?: number): void;
  /** Write the device's copy a moment from now. */
  persistLocal(): void;
  /** Write the device's copy now, if a write is waiting. */
  persistIfPending(): Promise<void>;
  /** Fold in what another tab wrote to the device's copy. */
  foldInDiskCopy(): Promise<void>;
  setSync(patch: Partial<SyncStatus>): void;
  scheduleStateSave(delay?: number): void;
  scheduleMetaSave(delay?: number): void;
  scheduleCollectionSave(delay?: number): void;
  scheduleListsSave(delay?: number): void;
  scheduleAnnotationsSave(delay?: number): void;
  updateState(mutate: (s: SyncedState) => SyncedState, rebuild?: 'now' | 'later' | 'reading'): void;
  updateCollection(mutate: (c: SyncedCollection) => SyncedCollection): void;
  updateLists(mutate: (l: SyncedLists) => SyncedLists): void;
  updateAnnotations(mutate: (a: SyncedAnnotations) => SyncedAnnotations): void;
  pullRemote(onlyChanged?: boolean): Promise<void>;
  /** Coming back to Longbox (another tab, another app): pick up what other devices did. */
  refreshFromDropbox(): Promise<void>;
  /** Save everything waiting, now. */
  flush(): Promise<void>;
  /** Back online: send whatever is waiting. */
  saveDirty(): void;
  /** A change that must reach Dropbox before this account is disconnected. */
  markPrecious(): void;
  /** Something that can't be looked up again hasn't reached Dropbox yet. */
  hasUnsaved(): boolean;
  /** Which session this is: work started in an earlier one (before a sign-out) is dropped. */
  session(): number;
  /** Saves are held back (a newer Longbox wrote the files in Dropbox). */
  blocked(): boolean;
  /** The reader closed: rebuild now if page turns left a rebuild waiting. */
  settleReadingRebuild(): void;
  /** The cached library has been read in; `persisted` is what the device's copy already holds. */
  cacheLoaded(persisted: Partial<Record<PersistedPart, unknown>>): void;
  /** This device lets go of the account: a new session, nothing waiting, nothing saved over. */
  forget(): void;
}

export function syncPart({ get, set }: SyncContext): SyncEngine {
  const stateFile = new SyncedJsonFile<SyncedState>(`${STATE_DIR}/state.json`, isSyncedState);

  /** What Longbox learned about comics and from ComicVine, in 17 parts (Longbox 1.5's single metadata.json is still read). */
  const metaFiles = new MetaFiles(`${STATE_DIR}/metadata`, `${STATE_DIR}/metadata.json`);

  const collectionFile = new SyncedJsonFile<SyncedCollection>(`${STATE_DIR}/collection.json`, isSyncedCollection);

  const listsFile = new SyncedJsonFile<SyncedLists>(`${STATE_DIR}/lists.json`, isSyncedLists);

  /** Your notes, in 16 parts. */
  const annotationFiles = new AnnotationFiles(`${STATE_DIR}/annotations`);

  let annotationsSaveTimer: ReturnType<typeof setTimeout> | null = null;

  let annotationsDirty = false;

  let savingAnnotations: Promise<void> | null = null;

  let rebuildTimer: ReturnType<typeof setTimeout> | null = null;

  let persistTimer: ReturnType<typeof setTimeout> | null = null;

  let stateSaveTimer: ReturnType<typeof setTimeout> | null = null;

  let metaSaveTimer: ReturnType<typeof setTimeout> | null = null;

  let metaSaveDue = 0;

  let collectionSaveTimer: ReturnType<typeof setTimeout> | null = null;

  let listsSaveTimer: ReturnType<typeof setTimeout> | null = null;

  let stateDirty = false;

  let metaDirty = false;

  /**
   * Most of metadata.json can be looked up again, but a cover you chose and the
   * storylines you added or took off can't: counted here until a save carries them.
   */
  let metaPreciousRev = 0;

  let metaPreciousSaved = 0;

  let collectionDirty = false;

  let listsDirty = false;

  let savingState: Promise<void> | null = null;

  let savingMeta: Promise<void> | null = null;

  let savingCollection: Promise<void> | null = null;

  let savingLists: Promise<void> | null = null;

  /** A newer Longbox wrote the copy in Dropbox; nothing is saved over it until this page updates. */
  let blockedByNewer = false;

  /** The cached library has been read in, so writing the local copy can't overwrite it with an empty one. */
  let loaded = false;

  /**
   * What the device's copy holds now, part by part. Every change makes a new
   * object, so a save writes only the parts that differ: a page turn writes the
   * reading state, not megabytes of metadata.
   */
  let persisted: Partial<Record<PersistedPart, unknown>> = {};

  /** A rebuild waiting for page turns to stop (see recordPage). */
  let readingRebuildTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Bumped when this device lets go of an account (Disconnect, or a different
   * account connecting). Work that started before then (a pull from Dropbox, a
   * ComicVine lookup) is thrown away when it finishes instead of landing in the
   * next account's library.
   */
  let sessionGen = 0;

  let lastPull = 0;

  let refreshing = false;

  function rebuildNow() {
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = null;
    if (readingRebuildTimer) clearTimeout(readingRebuildTimer);
    readingRebuildTimer = null;
    const { files, meta, state, collection, lists } = get();
    set({
      library: buildLibrary({
        files,
        meta: meta.comics,
        reading: state.reading,
        comicOverrides: state.comicOverrides,
        seriesOverrides: state.seriesOverrides,
        cv: meta.cv,
        cvIssues: meta.cvIssues ?? {},
        arcs: meta.arcs ?? {},
        gapStart: state.settings.gapStart,
        notes: collection.notes,
        bookmarks: collection.bookmarks,
        publisherNames: state.settings.publisherNames,
        lists: lists.lists,
        orders: lists.orders,
      }),
    });
  }

  function rebuildSoon(delay = 30) {
    if (rebuildTimer) return;
    rebuildTimer = setTimeout(rebuildNow, delay);
  }

  /**
   * Another tab may have written the device's copy since this one read it (reading
   * offline in one tab while another sits open): fold its reading state and notes in,
   * so writing this tab's copy can't throw them away.
   */
  async function foldInDiskCopy(): Promise<void> {
    if (!loaded) return;
    const gen = sessionGen;
    const [disk, diskCollection, diskLists, diskAnnotations, diskOwner] = await Promise.all([
      kvGet<SyncedState>('state'),
      kvGet<SyncedCollection>('collection'),
      kvGet<SyncedLists>('lists'),
      kvGet<SyncedAnnotations>('annotations'),
      kvGet<string>(OWNER_KEY),
    ]);
    if (gen !== sessionGen) return;
    if (diskOwner && dropbox.accountId && diskOwner !== dropbox.accountId) return;
    let changed = false;
    if (disk && isSyncedState(disk) && stateHasNews(disk, get().state)) {
      set({ state: mergeState(get().state, disk) });
      changed = true;
      // That tab may have closed before reaching Dropbox: send its changes on.
      scheduleStateSave(1500);
    }
    if (diskCollection && isSyncedCollection(diskCollection) && collectionHasNews(diskCollection, get().collection)) {
      set({ collection: mergeCollection(get().collection, diskCollection) });
      changed = true;
      scheduleCollectionSave(1500);
    }
    if (diskLists && isSyncedLists(diskLists) && listsHaveNews(diskLists, get().lists)) {
      set({ lists: mergeLists(get().lists, diskLists) });
      changed = true;
      scheduleListsSave(1500);
    }
    if (diskAnnotations && isSyncedAnnotations(diskAnnotations) && annotationsHaveNews(diskAnnotations, get().annotations)) {
      set({ annotations: mergeAnnotations(get().annotations, diskAnnotations) });
      scheduleAnnotationsSave(1500);
    }
    if (changed) rebuildSoon();
  }

  async function persistNow(): Promise<void> {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = null;
    if (!loaded) return;
    const gen = sessionGen;
    await foldInDiskCopy();
    if (gen !== sessionGen) return;
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = null;
    const current = get();
    const entries: Array<[string, unknown]> = [];
    const written: Partial<Record<PersistedPart, unknown>> = {};
    for (const part of PERSISTED_PARTS) {
      if (current[part] === persisted[part]) continue;
      entries.push([part, current[part]]);
      written[part] = current[part];
    }
    if (!entries.length) return;
    // Every local copy says whose library it is, so it can never be handed to another account.
    if (dropbox.accountId) entries.push([OWNER_KEY, dropbox.accountId]);
    await kvSetMany(entries);
    if (gen === sessionGen) persisted = { ...persisted, ...written };
  }

  function persistLocal() {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => void persistNow(), 600);
  }

  function setSync(patch: Partial<SyncStatus>) {
    set({ sync: { ...get().sync, ...patch, sizes: syncedSizes() } });
  }

  /** How big Longbox's own files in Dropbox are, as last seen. */
  function syncedSizes(): NonNullable<SyncStatus['sizes']> {
    return { state: stateFile.size, meta: metaFiles.size, metaLargest: metaFiles.largest, collection: collectionFile.size, lists: listsFile.size, annotations: annotationFiles.size };
  }

  /** Note the sizes after a download, when nothing else touched the sync status. */
  function noteSizes() {
    const now = syncedSizes();
    const was = get().sync.sizes;
    if (!was || (Object.keys(now) as Array<keyof typeof now>).some((k) => was[k] !== now[k])) set({ sync: { ...get().sync, sizes: now } });
  }

  /** A newer Longbox wrote the copy in Dropbox: stop saving, say why, and look for the update. */
  function blockSaves(err: NewerVersionError) {
    blockedByNewer = true;
    setSync({ status: 'error', error: err.message });
    void checkForUpdate();
  }

  async function saveState(): Promise<void> {
    if (savingState) return savingState;
    if (!stateDirty || !dropbox.signedIn || blockedByNewer) return;
    stateDirty = false;
    setSync({ status: 'saving', error: null });
    const gen = sessionGen;
    savingState = (async () => {
      try {
        const written = await stateFile.save(get().state, mergeState);
        // Disconnected while saving: what came back belongs to the account that's gone.
        if (gen !== sessionGen) return;
        set({ state: mergeState(get().state, written) });
        setSync({ status: stateDirty || metaDirty || collectionDirty || listsDirty || annotationsDirty ? 'pending' : 'idle', lastSaved: Date.now(), error: null });
        rebuildSoon();
        persistLocal();
      } catch (err) {
        if (gen !== sessionGen) return;
        stateDirty = true;
        if (err instanceof NewerVersionError) blockSaves(err);
        else setSync(networkish(err) ? { status: 'offline', error: null } : { status: 'error', error: messageOf(err) });
      } finally {
        savingState = null;
      }
      if (stateDirty && !blockedByNewer) scheduleStateSave(5000);
    })();
    return savingState;
  }

  async function saveMeta(): Promise<void> {
    if (savingMeta) return savingMeta;
    if (!metaDirty || !dropbox.signedIn || blockedByNewer) return;
    metaDirty = false;
    const gen = sessionGen;
    const precious = metaPreciousRev;
    savingMeta = (async () => {
      try {
        const written = await metaFiles.save(get().meta);
        if (gen !== sessionGen) return;
        metaPreciousSaved = precious;
        set({ meta: mergeMeta(get().meta, written) });
        if (get().sync.status !== 'saving') setSync({ status: stateDirty ? 'pending' : 'idle', lastSaved: Date.now() });
      } catch (err) {
        if (gen !== sessionGen) return;
        metaDirty = true;
        if (err instanceof NewerVersionError) blockSaves(err);
        else if (!networkish(err)) setSync({ status: 'error', error: messageOf(err) });
      } finally {
        savingMeta = null;
      }
      if (metaDirty && !blockedByNewer) scheduleMetaSave(15000);
    })();
    return savingMeta;
  }

  async function saveCollection(): Promise<void> {
    if (savingCollection) return savingCollection;
    if (!collectionDirty || !dropbox.signedIn || blockedByNewer) return;
    collectionDirty = false;
    setSync({ status: 'saving', error: null });
    const gen = sessionGen;
    savingCollection = (async () => {
      try {
        const written = await collectionFile.save(get().collection, mergeCollection);
        if (gen !== sessionGen) return;
        set({ collection: mergeCollection(get().collection, written) });
        setSync({ status: stateDirty || collectionDirty || listsDirty || annotationsDirty ? 'pending' : 'idle', lastSaved: Date.now(), error: null });
        rebuildSoon();
        persistLocal();
      } catch (err) {
        if (gen !== sessionGen) return;
        collectionDirty = true;
        if (err instanceof NewerVersionError) blockSaves(err);
        else setSync(networkish(err) ? { status: 'offline', error: null } : { status: 'error', error: messageOf(err) });
      } finally {
        savingCollection = null;
      }
      if (collectionDirty && !blockedByNewer) scheduleCollectionSave(5000);
    })();
    return savingCollection;
  }

  async function saveLists(): Promise<void> {
    if (savingLists) return savingLists;
    if (!listsDirty || !dropbox.signedIn || blockedByNewer) return;
    listsDirty = false;
    setSync({ status: 'saving', error: null });
    const gen = sessionGen;
    savingLists = (async () => {
      try {
        const written = await listsFile.save(get().lists, mergeLists);
        if (gen !== sessionGen) return;
        set({ lists: mergeLists(get().lists, written) });
        setSync({ status: stateDirty || collectionDirty || listsDirty || annotationsDirty ? 'pending' : 'idle', lastSaved: Date.now(), error: null });
        rebuildSoon();
        persistLocal();
      } catch (err) {
        if (gen !== sessionGen) return;
        listsDirty = true;
        if (err instanceof NewerVersionError) blockSaves(err);
        else setSync(networkish(err) ? { status: 'offline', error: null } : { status: 'error', error: messageOf(err) });
      } finally {
        savingLists = null;
      }
      if (listsDirty && !blockedByNewer) scheduleListsSave(5000);
    })();
    return savingLists;
  }

  async function saveAnnotations(): Promise<void> {
    if (savingAnnotations) return savingAnnotations;
    if (!annotationsDirty || !dropbox.signedIn || blockedByNewer) return;
    annotationsDirty = false;
    setSync({ status: 'saving', error: null });
    const gen = sessionGen;
    savingAnnotations = (async () => {
      try {
        const written = await annotationFiles.save(get().annotations);
        void flushCrops();
        if (gen !== sessionGen) return;
        set({ annotations: mergeAnnotations(get().annotations, written) });
        setSync({ status: stateDirty || collectionDirty || listsDirty || annotationsDirty ? 'pending' : 'idle', lastSaved: Date.now(), error: null });
        persistLocal();
      } catch (err) {
        if (gen !== sessionGen) return;
        annotationsDirty = true;
        if (err instanceof NewerVersionError) blockSaves(err);
        else setSync(networkish(err) ? { status: 'offline', error: null } : { status: 'error', error: messageOf(err) });
      } finally {
        savingAnnotations = null;
      }
      if (annotationsDirty && !blockedByNewer) scheduleAnnotationsSave(5000);
    })();
    return savingAnnotations;
  }

  function scheduleAnnotationsSave(delay = 2000) {
    annotationsDirty = true;
    if (get().sync.status === 'idle') setSync({ status: 'pending' });
    if (annotationsSaveTimer) clearTimeout(annotationsSaveTimer);
    annotationsSaveTimer = setTimeout(() => {
      annotationsSaveTimer = null;
      void saveAnnotations();
    }, delay);
  }

  /** Notes aren't part of the library, so a change to them needs no rebuild. */
  function updateAnnotations(mutate: (a: SyncedAnnotations) => SyncedAnnotations) {
    set({ annotations: mutate(get().annotations) });
    persistLocal();
    scheduleAnnotationsSave();
  }

  function scheduleCollectionSave(delay = 2000) {
    collectionDirty = true;
    if (get().sync.status === 'idle') setSync({ status: 'pending' });
    if (collectionSaveTimer) clearTimeout(collectionSaveTimer);
    collectionSaveTimer = setTimeout(() => {
      collectionSaveTimer = null;
      void saveCollection();
    }, delay);
  }

  function updateCollection(mutate: (c: SyncedCollection) => SyncedCollection) {
    set({ collection: mutate(get().collection) });
    rebuildNow();
    persistLocal();
    scheduleCollectionSave();
  }

  function scheduleListsSave(delay = 2000) {
    listsDirty = true;
    if (get().sync.status === 'idle') setSync({ status: 'pending' });
    if (listsSaveTimer) clearTimeout(listsSaveTimer);
    listsSaveTimer = setTimeout(() => {
      listsSaveTimer = null;
      void saveLists();
    }, delay);
  }

  function updateLists(mutate: (l: SyncedLists) => SyncedLists) {
    set({ lists: mutate(get().lists) });
    rebuildNow();
    persistLocal();
    scheduleListsSave();
  }

  function scheduleStateSave(delay = 2500) {
    stateDirty = true;
    if (get().sync.status === 'idle') setSync({ status: 'pending' });
    if (stateSaveTimer) clearTimeout(stateSaveTimer);
    stateSaveTimer = setTimeout(() => {
      stateSaveTimer = null;
      void saveState();
    }, delay);
  }

  function scheduleMetaSave(delay = 8000) {
    metaDirty = true;
    const due = Date.now() + delay;
    // A save already on its way goes out sooner if this change asks for that (a storyline you
    // added shouldn't wait behind a slow trickle of background lookups).
    if (metaSaveTimer && due >= metaSaveDue) return;
    if (metaSaveTimer) clearTimeout(metaSaveTimer);
    metaSaveDue = due;
    metaSaveTimer = setTimeout(() => {
      metaSaveTimer = null;
      void saveMeta();
    }, delay);
  }

  function updateState(mutate: (s: SyncedState) => SyncedState, rebuild: 'now' | 'later' | 'reading' = 'now') {
    set({ state: mutate(get().state) });
    if (rebuild === 'now') rebuildNow();
    else if (rebuild === 'later') rebuildSoon(1500);
    else {
      // Turning pages: the library behind the reader is out of sight, so it's rebuilt once the
      // pages stop for a while, or when the reader closes (settleReading), not after every turn.
      if (readingRebuildTimer) clearTimeout(readingRebuildTimer);
      readingRebuildTimer = setTimeout(() => {
        readingRebuildTimer = null;
        rebuildNow();
      }, 20_000);
    }
    persistLocal();
    scheduleStateSave(rebuild === 'now' ? 2500 : 6000);
  }

  /**
   * Fetch the synced files and merge them in. `onlyChanged` (coming back to the tab) skips a
   * file Dropbox still has at the revision this page last saw: nothing new in it, and anything
   * this device changed since is already waiting to be saved.
   */
  async function pullRemote(onlyChanged = false) {
    const gen = sessionGen;
    // Longbox 1.5's metadata.json, when a device not yet updated changed it: merged in, never written.
    const legacy = metaFiles.fetchLegacy(get().meta.legacyRev).catch(() => 'unchanged' as const);
    // Notes always fetch only what changed: one listing of their folder, then the parts that differ.
    const notes = annotationFiles.fetch();
    const [rs, rm, rc, rl, lm, ra] = onlyChanged
      ? await Promise.all([stateFile.fetchIfChanged(), metaFiles.fetch(true), collectionFile.fetchIfChanged(), listsFile.fetchIfChanged(), legacy, notes])
      : await Promise.all([stateFile.fetch(), metaFiles.fetch(), collectionFile.fetch(), listsFile.fetch(), legacy, notes]);
    // Disconnected (or another account connected) while this was on its way.
    if (gen !== sessionGen) return;
    lastPull = Date.now();
    // Images of note boxes made while offline go up now.
    void flushCrops();
    if (ra !== 'unchanged') {
      set({ annotations: mergeAnnotations(get().annotations, ra) });
      if (annotationsHaveNews(get().annotations, ra)) annotationsDirty = true;
    }
    if (rs === 'unchanged' && rm === 'unchanged' && rc === 'unchanged' && rl === 'unchanged' && (!lm || lm === 'unchanged')) {
      if (ra !== 'unchanged') persistLocal();
      if (annotationsDirty) scheduleAnnotationsSave(1500);
      noteSizes();
      return;
    }
    if (rs !== 'unchanged') {
      if (rs) set({ state: mergeState(get().state, rs) });
      // Push anything this device changed while it was offline or away.
      if (stateHasNews(get().state, rs)) stateDirty = true;
    }
    if (rm !== 'unchanged') {
      set({ meta: mergeMeta(get().meta, rm) });
      if (metaHasNews(get().meta, rm)) metaDirty = true;
    }
    if (lm && lm !== 'unchanged') {
      // Noted with the metadata itself, so it's merged in once and kept on this device.
      set({ meta: { ...mergeMeta(get().meta, lm.meta), legacyRev: lm.rev } });
      metaDirty = true;
    }
    if (rc !== 'unchanged') {
      if (rc) set({ collection: mergeCollection(get().collection, rc) });
      if (collectionHasNews(get().collection, rc)) collectionDirty = true;
    }
    if (rl !== 'unchanged') {
      if (rl) set({ lists: mergeLists(get().lists, rl) });
      if (listsHaveNews(get().lists, rl)) listsDirty = true;
    }
    rebuildNow();
    persistLocal();
    noteSizes();
    if (rm !== 'unchanged' || (lm && lm !== 'unchanged')) void refreshCustomCovers(get().files);
    if (stateDirty) scheduleStateSave(1500);
    if (metaDirty) scheduleMetaSave(4000);
    if (collectionDirty) scheduleCollectionSave(1500);
    if (listsDirty) scheduleListsSave(1500);
    if (annotationsDirty) scheduleAnnotationsSave(1500);
  }

  async function refreshFromDropbox() {
    if (refreshing || !dropbox.signedIn || get().phase !== 'ready') return;
    if (Date.now() - lastPull < 15_000) return;
    refreshing = true;
    try {
      await pullRemote(true);
      resetRemoteCoverIndex();
      await get().rescan();
    } catch {
      /* offline: keep what we have */
    } finally {
      refreshing = false;
    }
  }

  async function flush() {
    if (stateSaveTimer) {
      clearTimeout(stateSaveTimer);
      stateSaveTimer = null;
    }
    if (metaSaveTimer) {
      clearTimeout(metaSaveTimer);
      metaSaveTimer = null;
    }
    if (collectionSaveTimer) {
      clearTimeout(collectionSaveTimer);
      collectionSaveTimer = null;
    }
    if (listsSaveTimer) {
      clearTimeout(listsSaveTimer);
      listsSaveTimer = null;
    }
    if (annotationsSaveTimer) {
      clearTimeout(annotationsSaveTimer);
      annotationsSaveTimer = null;
    }
    await Promise.all([saveState(), saveMeta(), saveCollection(), saveLists(), saveAnnotations()]);
  }

  return {
    rebuildNow,
    rebuildSoon,
    persistLocal,
    async persistIfPending() {
      // Only a change still waiting to be written goes to the device's copy: an idle tab being
      // hidden or closed must not write its older copy over what another tab saved meanwhile.
      if (persistTimer) await persistNow();
    },
    foldInDiskCopy,
    setSync,
    scheduleStateSave,
    scheduleMetaSave,
    scheduleCollectionSave,
    scheduleListsSave,
    scheduleAnnotationsSave,
    updateState,
    updateCollection,
    updateLists,
    updateAnnotations,
    pullRemote,
    refreshFromDropbox,
    flush,
    saveDirty() {
      if (stateDirty) void saveState();
      if (metaDirty) void saveMeta();
      if (collectionDirty) void saveCollection();
      if (listsDirty) void saveLists();
      if (annotationsDirty) void saveAnnotations();
    },
    markPrecious() {
      metaPreciousRev++;
    },
    hasUnsaved() {
      // Most metadata can be looked up again; reading state, corrections, ratings, bookmarks,
      // chosen covers and storylines can't.
      return stateDirty || collectionDirty || listsDirty || annotationsDirty || metaPreciousRev !== metaPreciousSaved;
    },
    session: () => sessionGen,
    blocked: () => blockedByNewer,
    settleReadingRebuild() {
      if (readingRebuildTimer) rebuildNow();
    },
    cacheLoaded(onDevice) {
      loaded = true;
      persisted = onDevice;
    },
    forget() {
      sessionGen++;
      for (const t of [rebuildTimer, persistTimer, stateSaveTimer, metaSaveTimer, collectionSaveTimer, listsSaveTimer, annotationsSaveTimer]) if (t) clearTimeout(t);
      rebuildTimer = persistTimer = stateSaveTimer = metaSaveTimer = collectionSaveTimer = listsSaveTimer = annotationsSaveTimer = null;
      stateDirty = metaDirty = collectionDirty = listsDirty = annotationsDirty = false;
      metaPreciousSaved = metaPreciousRev;
      blockedByNewer = false;
      lastPull = 0;
      stateFile.reset();
      metaFiles.reset();
      collectionFile.reset();
      listsFile.reset();
      annotationFiles.reset();
      persisted = {};
      if (readingRebuildTimer) clearTimeout(readingRebuildTimer);
      readingRebuildTimer = null;
    },
  };
}
