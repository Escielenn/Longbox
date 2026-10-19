/**
 * App state: the Dropbox session, the file list, synced reading state and the
 * derived library. Changes are applied locally first (instant, offline-safe),
 * cached in IndexedDB, and saved to Dropbox shortly after.
 */
import { create } from 'zustand';
import { checkForUpdate, setSaver } from '../lib/appUpdate';
import { CV_DETAIL_VERSION, fetchArc, fetchIssueCovers, fetchVolume } from '../lib/comicvine';
import { configureDetails, LookupLimitError, lookUpIssue, lookupBudget, stopLookups } from '../lib/cvDetails';
import { matchTaggedSeries, taggedUnmatched, type TagMatchResult } from '../lib/autoMatch';
import { taggedCvIssueId } from '../lib/comicInfo';
import { configureCovers, forgetCustomCovers, refreshCustomCovers, resetRemoteCoverIndex, stopFindingCovers, META_VERSION } from '../lib/covers';
import { AuthError, beginSignIn, completeSignInFromUrl, getAppKey, revokeToken, setAppKey } from '../lib/dropbox/auth';
import { dropbox, DropboxError } from '../lib/dropbox/api';
import { applyScan, normalizeRoots, scanRoot, tidyFiles } from '../lib/dropbox/scan';
import { NewerVersionError, SyncedJsonFile } from '../lib/dropbox/syncFile';
import { bookmarkKey, buildLibrary, relinkBookmarks, relinkMovedFiles, type Library } from '../lib/library';
import { freshItems, newId, newItems, placeItem, sortItems, withPlaces, type NewListItem } from '../lib/lists';
import { phoneLike } from '../lib/device';
import { clearOffline, defaultOfflineMB } from '../lib/offline';
import {
  collectionHasNews,
  isSyncedCollection,
  isSyncedLists,
  listsHaveNews,
  mergeLists,
  isSyncedMeta,
  isSyncedState,
  mergeCollection,
  mergeMeta,
  mergeState,
  metaHasNews,
  seedStamps,
  stateHasNews,
} from '../lib/merge';
import { kvDelMany, kvGet, kvSet, kvSetMany } from '../lib/storage';
import {
  emptyCollection,
  emptyLists,
  emptyMeta,
  emptyState,
  type Bookmark,
  type ComicMeta,
  type ComicOverride,
  type CvArc,
  type CvIssueDetail,
  type CvVolume,
  type FileEntry,
  type IssueNote,
  type ReadingRecord,
  type SeriesOverride,
  type SettingsStamps,
  type SyncedCollection,
  type SyncedLists,
  type SyncedSettings,
  type ReadingList,
  type ReadingListItem,
  type SyncedMeta,
  type SyncedState,
  type ThemeChoice,
} from '../lib/types';

export const STATE_DIR = '/Apps/Longbox';
/** IndexedDB key holding the Dropbox account id the cached library belongs to. */
const OWNER_KEY = 'owner';
/** Everything cached on this device that belongs to one Dropbox account. */
const ACCOUNT_CACHE_KEYS = ['files', 'cursors', 'state', 'meta', 'collection', 'lists', 'account', 'lastScan', 'customCovers', 'remoteCovers', OWNER_KEY];
const stateFile = new SyncedJsonFile<SyncedState>(`${STATE_DIR}/state.json`, isSyncedState);
const metaFile = new SyncedJsonFile<SyncedMeta>(`${STATE_DIR}/metadata.json`, isSyncedMeta);
const collectionFile = new SyncedJsonFile<SyncedCollection>(`${STATE_DIR}/collection.json`, isSyncedCollection);
const listsFile = new SyncedJsonFile<SyncedLists>(`${STATE_DIR}/lists.json`, isSyncedLists);

export type Phase = 'boot' | 'setup' | 'signed-out' | 'folders' | 'ready';

/** Which issue a note is about: its note key, plus the file when there is a digital copy. */
/** Comic corrections as they were before a change, for Undo (null: there were none). */
export type OverrideSnapshot = Record<string, Omit<ComicOverride, 'updatedAt'> | null>;

export interface NoteTarget {
  key: string;
  fileId?: string;
  /** The note as currently shown, so a change keeps the rest of it. */
  current?: IssueNote | null;
}

export interface NotePatch {
  rating?: number | null;
  print?: boolean;
  read?: boolean;
}
export type FitMode = 'page' | 'width' | 'height' | 'original';
export type LayoutMode = 'auto' | 'single' | 'double';

export interface ReaderPrefs {
  fit: FitMode;
  layout: LayoutMode;
  direction: 'ltr' | 'rtl';
  continuous: boolean;
  background: 'ink' | 'slate' | 'paper';
}

export interface LocalSettings {
  theme: ThemeChoice;
  archiveCacheMB: number;
  /** Space for comics downloaded for offline reading. */
  offlineMB: number;
  shareCovers: boolean;
  reader: ReaderPrefs;
}

const LOCAL_KEY = 'longbox.local';
const defaultLocal: LocalSettings = {
  theme: 'system',
  archiveCacheMB: 600,
  offlineMB: defaultOfflineMB(phoneLike()),
  shareCovers: true,
  reader: { fit: 'page', layout: 'auto', direction: 'ltr', continuous: false, background: 'ink' },
};

function loadLocal(): LocalSettings {
  try {
    const raw = window.localStorage.getItem(LOCAL_KEY);
    if (!raw) return defaultLocal;
    const parsed = JSON.parse(raw) as Partial<LocalSettings>;
    return { ...defaultLocal, ...parsed, reader: { ...defaultLocal.reader, ...(parsed.reader ?? {}) } };
  } catch {
    return defaultLocal;
  }
}

export interface ScanStatus {
  running: boolean;
  seen: number;
  error: string | null;
  lastScan: number | null;
}

export interface SyncStatus {
  status: 'idle' | 'pending' | 'saving' | 'error' | 'offline';
  error: string | null;
  lastSaved: number | null;
}

export interface Account {
  name: string;
  email: string;
}

interface StoreData {
  phase: Phase;
  authError: string | null;
  account: Account | null;
  files: FileEntry[];
  cursors: Record<string, string>;
  state: SyncedState;
  meta: SyncedMeta;
  collection: SyncedCollection;
  /** Reading lists and your storyline orders (lists.json). */
  lists: SyncedLists;
  library: Library;
  scan: ScanStatus;
  sync: SyncStatus;
  local: LocalSettings;
}

interface StoreActions {
  boot(): Promise<void>;
  saveAppKey(key: string): void;
  connect(): Promise<void>;
  /**
   * Disconnect Dropbox and clear this account's library from the device.
   * Resolves 'unsaved' (and stays connected) when recent changes couldn't
   * reach Dropbox, unless `force` says to go ahead anyway.
   */
  signOut(force?: boolean): Promise<'done' | 'unsaved'>;
  setRoots(roots: string[]): Promise<void>;
  rescan(full?: boolean): Promise<void>;
  recordPage(fileId: string, page: number, pages: number): void;
  markRead(fileIds: string[], read: boolean): void;
  setComicOverride(fileId: string, patch: Omit<ComicOverride, 'updatedAt'> | null): void;
  /** Change some fields of several comics' corrections, keeping the rest. Returns what to restore for Undo. */
  patchComicOverrides(fileIds: string[], patch: Partial<Omit<ComicOverride, 'updatedAt'>>): OverrideSnapshot;
  /** File comics under an existing series (by key), or a new one (by name). Returns what to restore for Undo. */
  moveComics(fileIds: string[], target: { key: string; name: string } | { name: string }): OverrideSnapshot;
  restoreComicOverrides(snapshot: OverrideSnapshot): void;
  /** Show these publishers (and every spelling of them) under one name. */
  mergePublishers(keys: string[], name: string): void;
  /** Undo a merge: let these publisher keys show under their own names again. */
  separatePublishers(keys: string[]): void;
  setSeriesOverride(key: string, patch: Partial<Omit<SeriesOverride, 'updatedAt'>> | null): void;
  setSettings(patch: Partial<Omit<SyncedSettings, 'updatedAt'>>): void;
  setLocal(patch: Partial<LocalSettings>): void;
  setReaderPrefs(patch: Partial<ReaderPrefs>): void;
  recordMeta(hash: string, meta: ComicMeta): void;
  setCvVolume(volume: CvVolume): void;
  /** Fetch the cover of every issue in a matched ComicVine volume (for missing issues). Resolves to how many it found. */
  loadCvCovers(volumeId: number, fresh?: boolean): Promise<number>;
  /** Fetch a matched volume again: its issue list, credits and covers. */
  refreshCvVolume(volumeId: number): Promise<{ issues: number; covers: number }>;
  /** Fetch a matched volume's description, cast and issue ids if this record predates them. */
  ensureCvDetails(volumeId: number): Promise<void>;
  /** Keep one issue's ComicVine details. */
  recordCvIssue(detail: CvIssueDetail): void;
  /** Fetch a ComicVine storyline with all its issues and add it to your storylines. */
  addStoryline(arcId: number, fresh?: boolean): Promise<CvArc>;
  /** Take a storyline off your storylines, or put it back. */
  setStorylineHidden(arcId: number, hidden: boolean): void;
  setIssueNotes(targets: NoteTarget[], patch: NotePatch): void;
  /** Adds a bookmark, or removes it if the page already has one. Resolves to true when added. */
  toggleBookmark(fileId: string, page: number): boolean;
  removeBookmark(fileId: string, page: number): void;
  setBookmarkNote(fileId: string, page: number, note: string): void;
  /** A new reading list, empty or with these issues. Returns its id. */
  createList(name: string, items?: NewListItem[], source?: string): string;
  renameList(id: string, name: string): void;
  /** Delete a list; it stays as a tombstone so the deletion syncs, and restoreList brings it back. */
  deleteList(id: string): void;
  restoreList(id: string): void;
  /** Add issues to the end of a list, leaving out ones it has already. Returns how many went in. */
  addToList(id: string, items: NewListItem[]): number;
  /** Move an issue in a list to sit between two others (null: the start or the end). */
  moveListItem(id: string, itemId: string, place: { after: string | null; before: string | null }): void;
  /** Take an issue out of a list; putBackListItem undoes it. */
  removeListItem(id: string, itemId: string): void;
  putBackListItem(id: string, item: ReadingListItem): void;
  /** Your own order for a storyline, by entry key; null goes back to the usual order. */
  setStorylineOrder(key: string, keys: string[] | null): void;
  /** Link a series to a ComicVine volume (one of many, perhaps: the library catches up a moment later). */
  matchSeries(seriesKey: string, volume: CvVolume): void;
  /** Match every series whose files' tags name its ComicVine issue. */
  matchTagged(opts?: { stop?: () => boolean; onStep?: (done: number, total: number) => void }): Promise<TagMatchResult>;
  flush(): Promise<void>;
  /** Write the local copy now and send pending changes to Dropbox (before the page goes away). */
  saveNow(): Promise<void>;
  /** The reader closed: bring the library up to date with the pages just read. */
  settleReading(): void;
}

export type Store = StoreData & StoreActions;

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
};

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
type ScanJob = Promise<void> & { gen?: number };
let scanning: ScanJob | null = null;
/** Bumped when the folders change (or the account does): a scan started before then is thrown away. */
let scanGen = 0;
/** A newer Longbox wrote the copy in Dropbox; nothing is saved over it until this page updates. */
let blockedByNewer = false;
/** The cached library has been read in, so writing the local copy can't overwrite it with an empty one. */
let cacheLoaded = false;
type PersistedPart = 'files' | 'cursors' | 'state' | 'meta' | 'collection' | 'lists';
const PERSISTED_PARTS: PersistedPart[] = ['files', 'cursors', 'state', 'meta', 'collection', 'lists'];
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
/** Content hashes of the current files, for ignoring news about files that aren't in the library. */
let hashIndex: { files: FileEntry[]; hashes: Set<string> } | null = null;
let lastPull = 0;
let refreshing = false;
/** Matching series from their files' tags: running now, and waiting to run (after a scan or new tags). */
let tagMatching: Promise<TagMatchResult> | null = null;
let tagMatchTimer: ReturnType<typeof setTimeout> | null = null;
/** Tagged ComicVine issue ids that couldn't be placed this session. */
const tagMisses = new Set<number>();
/** Told how many series matched on their own from their tags. */
export const storeEvents = new EventTarget();
/** ComicVine cover lookups in flight, by volume id, so one series isn't fetched twice at once. */
const coverFetches = new Map<number, Promise<number>>();
/** Volume detail and storyline lookups in flight, the same way. */
const detailFetches = new Map<number, Promise<void>>();
const arcFetches = new Map<number, Promise<CvArc>>();

export const useStore = create<Store>()((set, get) => {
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
    if (!cacheLoaded) return;
    const gen = sessionGen;
    const [disk, diskCollection, diskLists, diskOwner] = await Promise.all([
      kvGet<SyncedState>('state'),
      kvGet<SyncedCollection>('collection'),
      kvGet<SyncedLists>('lists'),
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
    if (changed) rebuildSoon();
  }

  async function persistNow(): Promise<void> {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = null;
    if (!cacheLoaded) return;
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

  /** Has this device's library anything in it worth keeping apart from another account's? */
  function holdsLibrary(): boolean {
    const { files, state, meta, collection, lists } = get();
    return (
      Object.keys(lists.lists).length > 0 ||
      files.length > 0 ||
      Object.keys(state.reading).length > 0 ||
      Object.keys(state.comicOverrides).length > 0 ||
      Object.keys(meta.comics).length > 0 ||
      Object.keys(collection.notes).length > 0
    );
  }

  function persistLocal() {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => void persistNow(), 600);
  }

  function setSync(patch: Partial<SyncStatus>) {
    set({ sync: { ...get().sync, ...patch } });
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
        setSync({ status: stateDirty || metaDirty || collectionDirty || listsDirty ? 'pending' : 'idle', lastSaved: Date.now(), error: null });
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
        const written = await metaFile.save(get().meta, mergeMeta);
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
        setSync({ status: stateDirty || collectionDirty || listsDirty ? 'pending' : 'idle', lastSaved: Date.now(), error: null });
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
        setSync({ status: stateDirty || collectionDirty || listsDirty ? 'pending' : 'idle', lastSaved: Date.now(), error: null });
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

  function knownHash(hash: string): boolean {
    const files = get().files;
    if (hashIndex?.files !== files) hashIndex = { files, hashes: new Set(files.map((f) => f.hash)) };
    return hashIndex.hashes.has(hash);
  }

  /** Drop everything cached for the Dropbox account this device was using. */
  async function forgetLocalLibrary() {
    sessionGen++;
    stopLookups();
    stopFindingCovers();
    for (const t of [rebuildTimer, persistTimer, stateSaveTimer, metaSaveTimer, collectionSaveTimer, listsSaveTimer]) if (t) clearTimeout(t);
    rebuildTimer = persistTimer = stateSaveTimer = metaSaveTimer = collectionSaveTimer = listsSaveTimer = null;
    stateDirty = metaDirty = collectionDirty = listsDirty = false;
    metaPreciousSaved = metaPreciousRev;
    blockedByNewer = false;
    scanGen++;
    lastPull = 0;
    stateFile.reset();
    metaFile.reset();
    collectionFile.reset();
    listsFile.reset();
    forgetCustomCovers();
    resetRemoteCoverIndex();
    // Comics kept for offline reading came from this account's Dropbox.
    void clearOffline().catch(() => undefined);
    tagMisses.clear();
    persisted = {};
    if (readingRebuildTimer) clearTimeout(readingRebuildTimer);
    readingRebuildTimer = null;
    // Memory first, then the device's copy: nothing can save the old library back in between.
    set({
      files: [],
      cursors: {},
      state: emptyState(),
      meta: emptyMeta(),
      collection: emptyCollection(),
      lists: emptyLists(),
      library: emptyLibrary,
      account: null,
      scan: { running: false, seen: 0, error: null, lastScan: null },
      sync: { status: 'idle', error: null, lastSaved: null },
    });
    await kvDelMany(ACCOUNT_CACHE_KEYS);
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

  /** Link a series to a ComicVine volume without rebuilding at once: many may come in a row. */
  function linkVolume(seriesKey: string, volume: CvVolume) {
    const prev = get().meta.cv[String(volume.id)];
    const next = volume.covers || !prev?.covers ? volume : { ...volume, covers: prev.covers, coversAt: prev.coversAt };
    set({ meta: { ...get().meta, cv: { ...get().meta.cv, [String(volume.id)]: next } } });
    scheduleMetaSave(4000);
    updateState(
      (s) => ({
        ...s,
        seriesOverrides: { ...s.seriesOverrides, [seriesKey]: { ...s.seriesOverrides[seriesKey], cvId: volume.id, noAutoMatch: undefined, updatedAt: Date.now() } },
      }),
      'later',
    );
  }

  /** Match series from their files' tags a little after new tags arrive (they come in a trickle as covers load). */
  function scheduleTagMatch(delay = 8000) {
    if (tagMatchTimer) clearTimeout(tagMatchTimer);
    tagMatchTimer = setTimeout(() => {
      tagMatchTimer = null;
      if (tagMatching || !get().state.settings.comicvineKey || get().phase !== 'ready') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (!taggedUnmatched(get().library.series, tagMisses).length) return;
      void get()
        .matchTagged()
        .then((r) => {
          if (r.matched.length) storeEvents.dispatchEvent(new CustomEvent('automatched', { detail: r.matched.length }));
        })
        .catch(() => undefined);
    }, delay);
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

  /** Change one reading list, stamping it. */
  function updateList(id: string, mutate: (list: ReadingList, now: number) => ReadingList) {
    const saved = get().lists.lists[id];
    if (!saved) return;
    const list = { ...saved, items: withPlaces(saved.items) };
    const now = Date.now();
    const next = mutate(list, now);
    if (next === list) return;
    updateLists((l) => ({ ...l, lists: { ...l.lists, [id]: { ...next, updatedAt: now } } }));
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
    const [rs, rm, rc, rl] = onlyChanged
      ? await Promise.all([stateFile.fetchIfChanged(), metaFile.fetchIfChanged(), collectionFile.fetchIfChanged(), listsFile.fetchIfChanged()])
      : await Promise.all([stateFile.fetch(), metaFile.fetch(), collectionFile.fetch(), listsFile.fetch()]);
    // Disconnected (or another account connected) while this was on its way.
    if (gen !== sessionGen) return;
    lastPull = Date.now();
    if (rs === 'unchanged' && rm === 'unchanged' && rc === 'unchanged' && rl === 'unchanged') return;
    if (rs !== 'unchanged') {
      if (rs) set({ state: mergeState(get().state, rs) });
      // Push anything this device changed while it was offline or away.
      if (stateHasNews(get().state, rs)) stateDirty = true;
    }
    if (rm !== 'unchanged') {
      if (rm) set({ meta: mergeMeta(get().meta, rm) });
      if (metaHasNews(get().meta, rm)) metaDirty = true;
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
    if (rm !== 'unchanged') void refreshCustomCovers(get().files);
    if (stateDirty) scheduleStateSave(1500);
    if (metaDirty) scheduleMetaSave(4000);
    if (collectionDirty) scheduleCollectionSave(1500);
    if (listsDirty) scheduleListsSave(1500);
  }

  /** Coming back to Longbox (another tab, another app): pick up what other devices did. */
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

  async function startSession() {
    let gen = sessionGen;
    try {
      const acct = await dropbox.account();
      if (gen !== sessionGen) return;
      // The library cached here belongs to one account. Connecting a different one starts
      // from that account's own Dropbox copy, never this device's leftovers.
      const owner = await kvGet<string>(OWNER_KEY);
      const cached = get().account ?? (await kvGet<Account>('account'));
      // No owner and no account on record but a library cached anyway: nothing proves it's this
      // account's, so it's treated as someone else's (the Dropbox copy is the one to trust).
      const different = owner
        ? owner !== acct.account_id
        : cached?.email
          ? cached.email.toLowerCase() !== acct.email.toLowerCase()
          : holdsLibrary();
      if (different) {
        await forgetLocalLibrary();
        set({ phase: 'boot' });
      }
      gen = sessionGen;
      const account = { name: acct.name.display_name, email: acct.email };
      set({ account });
      void kvSet('account', account);
      void kvSet(OWNER_KEY, acct.account_id);
      await pullRemote();
      if (gen !== sessionGen) return;
      const roots = get().state.settings.roots;
      set({ phase: roots.length ? 'ready' : 'folders' });
      if (roots.length) await get().rescan();
    } catch (err) {
      if (gen !== sessionGen) return;
      if (err instanceof AuthError) {
        set({ phase: 'signed-out', authError: err.message });
        return;
      }
      setSync({ status: 'offline', error: null });
      if (get().phase === 'boot') set({ phase: get().state.settings.roots.length ? 'ready' : 'folders' });
    }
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

  dropbox.onSignedOut = () => set({ phase: 'signed-out', authError: 'Your Dropbox connection expired. Connect again to keep syncing.' });

  setSaver(() => get().saveNow());

  if (typeof window !== 'undefined') {
    // Leaving the page: write the local copy at once (a save to Dropbox may not finish before
    // the page goes), so a change made a moment before reloading or closing isn't lost.
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void get().saveNow();
      else {
        // Another tab may have read on (offline, even) while this one sat in the background.
        void foldInDiskCopy();
        void refreshFromDropbox();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', () => void get().saveNow());
    window.addEventListener('online', () => {
      if (stateDirty) void saveState();
      if (metaDirty) void saveMeta();
      if (collectionDirty) void saveCollection();
      if (listsDirty) void saveLists();
    });
  }

  return {
    phase: 'boot',
    authError: null,
    account: null,
    files: [],
    cursors: {},
    state: emptyState(),
    meta: emptyMeta(),
    collection: emptyCollection(),
    lists: emptyLists(),
    library: emptyLibrary,
    scan: { running: false, seen: 0, error: null, lastScan: null },
    sync: { status: 'idle', error: null, lastSaved: null },
    local: loadLocal(),

    async boot() {
      try {
        const tokens = await completeSignInFromUrl();
        if (tokens) dropbox.setTokens(tokens);
      } catch (err) {
        set({ authError: messageOf(err) });
      }
      // Signed in to a different account than the one this library was cached for: start clean.
      const owner = await kvGet<string>(OWNER_KEY);
      if (owner && dropbox.accountId && owner !== dropbox.accountId) await forgetLocalLibrary();

      const [files, cursors, state, meta, account, lastScan, collection, lists] = await Promise.all([
        kvGet<FileEntry[]>('files'),
        kvGet<Record<string, string>>('cursors'),
        kvGet<SyncedState>('state'),
        kvGet<SyncedMeta>('meta'),
        kvGet<Account>('account'),
        kvGet<number>('lastScan'),
        kvGet<SyncedCollection>('collection'),
        kvGet<SyncedLists>('lists'),
      ]);
      set({
        files: files ?? [],
        cursors: cursors ?? {},
        state: state && isSyncedState(state) ? state : emptyState(),
        meta: meta && isSyncedMeta(meta) ? meta : emptyMeta(),
        collection: collection && isSyncedCollection(collection) ? collection : emptyCollection(),
        lists: lists && isSyncedLists(lists) ? lists : emptyLists(),
        account: account ?? null,
        scan: { ...get().scan, lastScan: lastScan ?? null },
      });
      cacheLoaded = true;
      {
        const loaded = get();
        // Only what came from the device counts as saved there; a fresh start writes everything once.
        persisted = {
          files: files ? loaded.files : undefined,
          cursors: cursors ? loaded.cursors : undefined,
          state: state && isSyncedState(state) ? loaded.state : undefined,
          meta: meta && isSyncedMeta(meta) ? loaded.meta : undefined,
          collection: collection && isSyncedCollection(collection) ? loaded.collection : undefined,
          lists: lists && isSyncedLists(lists) ? loaded.lists : undefined,
        };
      }
      rebuildNow();

      if (!getAppKey()) {
        set({ phase: 'setup' });
        return;
      }
      if (!dropbox.signedIn) {
        set({ phase: 'signed-out' });
        return;
      }
      // Show the cached library straight away; Dropbox catches up in the background.
      if (get().files.length && get().state.settings.roots.length) set({ phase: 'ready' });
      await startSession();
    },

    saveAppKey(key) {
      setAppKey(key);
      set({ phase: dropbox.signedIn ? 'ready' : 'signed-out', authError: null });
    },

    async connect() {
      const key = getAppKey();
      if (!key) {
        set({ phase: 'setup' });
        return;
      }
      set({ authError: null });
      await beginSignIn(key);
    },

    async signOut(force = false) {
      await get().flush();
      // Most metadata can be looked up again; reading state, corrections, ratings, bookmarks,
      // chosen covers and storylines can't.
      if (!force && (stateDirty || collectionDirty || listsDirty || metaPreciousRev !== metaPreciousSaved)) return 'unsaved';
      try {
        await revokeToken(await dropbox.accessToken());
      } catch {
        /* already invalid */
      }
      dropbox.setTokens(null);
      await forgetLocalLibrary();
      set({ phase: 'signed-out', account: null, authError: null });
      return 'done';
    },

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
          scheduleTagMatch(4000);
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

    recordPage(fileId, page, pages) {
      const file = get().files.find((f) => f.id === fileId);
      const prev = get().state.reading[fileId];
      const now = Date.now();
      const finished = pages > 0 && page >= pages - 1;
      if (prev && prev.page === page && prev.pages === pages && (prev.read || !finished)) {
        if (now - (prev.openedAt ?? 0) < 60_000) return;
      }
      const rec: ReadingRecord = {
        read: prev?.read || finished,
        page,
        pages,
        updatedAt: now,
        openedAt: now,
        readAt: finished && !prev?.read ? now : prev?.readAt,
        h: file?.hash ?? prev?.h,
        p: file?.path ?? prev?.p,
      };
      // Page turns don't need the library rebuilt on the spot; finishing an issue does.
      updateState((s) => ({ ...s, reading: { ...s.reading, [fileId]: rec } }), finished && !prev?.read ? 'now' : 'reading');
    },

    markRead(fileIds, read) {
      const now = Date.now();
      if (!read) {
        // Unread means unread: clear "read elsewhere" too, or the issue would stay ticked.
        const elsewhere = fileIds
          .map((id) => get().library.byId.get(id))
          .filter((c) => !!c?.note?.read)
          .map((c) => ({ key: c!.noteKey, fileId: c!.id, current: c!.note }));
        if (elsewhere.length) get().setIssueNotes(elsewhere, { read: false });
      }
      updateState((s) => {
        const reading = { ...s.reading };
        for (const id of fileIds) {
          const prev = reading[id];
          const file = get().library.byId.get(id);
          const pages = prev?.pages || file?.pages || 0;
          reading[id] = {
            read,
            page: read ? Math.max(0, pages - 1) : 0,
            pages,
            updatedAt: now,
            readAt: read ? now : undefined,
            openedAt: prev?.openedAt,
            h: file?.file.hash ?? prev?.h,
            p: file?.file.path ?? prev?.p,
          };
        }
        return { ...s, reading };
      });
    },

    setComicOverride(fileId, patch) {
      // A patch changes only the fields it names (an issue moved to another series stays there);
      // null goes back to what the file says, an empty record that wins on every device.
      if (patch) get().patchComicOverrides([fileId], patch);
      else updateState((s) => ({ ...s, comicOverrides: { ...s.comicOverrides, [fileId]: { updatedAt: Date.now() } } }));
    },

    patchComicOverrides(fileIds, patch) {
      const snapshot: OverrideSnapshot = {};
      const now = Date.now();
      const byId = get().library.byId;
      updateState((s) => {
        const comicOverrides = { ...s.comicOverrides };
        for (const id of fileIds) {
          const prev = comicOverrides[id];
          snapshot[id] = prev ? { ...prev } : null;
          // Where the file is, so the corrections can follow it if it's uploaded again.
          const file = byId.get(id)?.file;
          const next: ComicOverride = { ...(prev ?? {}), ...patch, updatedAt: now, h: file?.hash ?? prev?.h, p: file?.path ?? prev?.p };
          for (const k of Object.keys(next) as Array<keyof ComicOverride>) if (next[k] === undefined) delete next[k];
          comicOverrides[id] = next;
        }
        return { ...s, comicOverrides };
      });
      return snapshot;
    },

    moveComics(fileIds, target) {
      return get().patchComicOverrides(
        fileIds,
        'key' in target ? { seriesKey: target.key, series: target.name, volumeYear: undefined } : { seriesKey: undefined, series: target.name.trim(), volumeYear: undefined },
      );
    },

    restoreComicOverrides(snapshot) {
      const now = Date.now();
      updateState((s) => {
        const comicOverrides = { ...s.comicOverrides };
        // A newer record, even an empty one, so the undo wins on every device.
        for (const [id, prev] of Object.entries(snapshot)) comicOverrides[id] = { ...(prev ?? {}), updatedAt: now };
        return { ...s, comicOverrides };
      });
    },

    mergePublishers(keys, name) {
      const chosen = { ...(get().state.settings.publisherNames ?? {}) };
      for (const k of keys) chosen[k] = name.trim();
      get().setSettings({ publisherNames: chosen });
    },

    separatePublishers(keys) {
      const chosen = { ...(get().state.settings.publisherNames ?? {}) };
      for (const k of keys) delete chosen[k];
      get().setSettings({ publisherNames: chosen });
    },

    setSeriesOverride(key, patch) {
      updateState((s) => {
        const prev = s.seriesOverrides[key];
        const next: SeriesOverride = patch == null ? { updatedAt: Date.now() } : { ...prev, ...patch, updatedAt: Date.now() };
        return { ...s, seriesOverrides: { ...s.seriesOverrides, [key]: next } };
      });
    },

    setSettings(patch) {
      const now = Date.now();
      updateState((s) => {
        // Stamp what changed, so it merges on its own with settings changed on another device.
        const changedAt: SettingsStamps = { ...seedStamps(s.settings) };
        if ('roots' in patch) changedAt.roots = now;
        if ('gapStart' in patch) changedAt.gapStart = now;
        if ('comicvineKey' in patch) changedAt.comicvineKey = now;
        if ('publisherNames' in patch) {
          const before = s.settings.publisherNames ?? {};
          const after = patch.publisherNames ?? {};
          const publishers = { ...changedAt.publishers };
          for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) if (before[k] !== after[k]) publishers[k] = now;
          changedAt.publishers = publishers;
        }
        const settings: SyncedSettings = { ...s.settings, ...patch, changedAt, updatedAt: now };
        if ('comicvineKey' in patch && !patch.comicvineKey) delete settings.comicvineKey;
        return { ...s, settings };
      });
    },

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
      if (meta.customCoverAt && meta.customCoverAt > (get().meta.comics[hash]?.customCoverAt ?? 0)) metaPreciousRev++;
      const merged = mergeMeta(get().meta, { version: 1, comics: { [hash]: { ...meta, v: meta.v ?? META_VERSION } }, cv: {} });
      set({ meta: merged });
      rebuildSoon(250);
      persistLocal();
      scheduleMetaSave();
      if (taggedCvIssueId(meta.info)) scheduleTagMatch();
    },

    setCvVolume(volume) {
      // A fresh match of the same volume keeps the issue covers already fetched.
      const prev = get().meta.cv[String(volume.id)];
      const next = volume.covers || !prev?.covers ? volume : { ...volume, covers: prev.covers, coversAt: prev.coversAt };
      set({ meta: { ...get().meta, cv: { ...get().meta.cv, [String(volume.id)]: next } } });
      rebuildNow();
      persistLocal();
      scheduleMetaSave(1000);
    },

    loadCvCovers(volumeId, fresh) {
      const running = coverFetches.get(volumeId);
      if (running) return running;
      const gen = sessionGen;
      const job = (async () => {
        const key = get().state.settings.comicvineKey;
        if (!key || !get().meta.cv[String(volumeId)]) return 0;
        const covers = await fetchIssueCovers(key, volumeId, fresh);
        const vol = get().meta.cv[String(volumeId)];
        if (!vol || gen !== sessionGen) return 0;
        get().setCvVolume({ ...vol, covers, coversAt: Date.now() });
        return Object.keys(covers).length;
      })().finally(() => coverFetches.delete(volumeId));
      coverFetches.set(volumeId, job);
      return job;
    },

    ensureCvDetails(volumeId) {
      const vol = get().meta.cv[String(volumeId)];
      if (!vol || (vol.detailV ?? 0) >= CV_DETAIL_VERSION) return Promise.resolve();
      const running = detailFetches.get(volumeId);
      if (running) return running;
      const gen = sessionGen;
      const job = (async () => {
        const key = get().state.settings.comicvineKey;
        if (!key) return;
        const volume = await fetchVolume(key, volumeId);
        if (gen === sessionGen) get().setCvVolume(volume);
      })().finally(() => detailFetches.delete(volumeId));
      detailFetches.set(volumeId, job);
      return job;
    },

    recordCvIssue(detail) {
      const meta = get().meta;
      set({ meta: { ...meta, cvIssues: { ...(meta.cvIssues ?? {}), [String(detail.id)]: detail } } });
      rebuildSoon(400);
      persistLocal();
      scheduleMetaSave(10000);
    },

    addStoryline(arcId, fresh) {
      const running = arcFetches.get(arcId);
      if (running) return running;
      const gen = sessionGen;
      const job = (async () => {
        const key = get().state.settings.comicvineKey;
        if (!key) throw new Error('Add a ComicVine key in Settings first.');
        const arc = await fetchArc(key, arcId, fresh);
        if (gen !== sessionGen) return arc;
        metaPreciousRev++;
        const meta = get().meta;
        set({ meta: { ...meta, arcs: { ...(meta.arcs ?? {}), [String(arc.id)]: { ...arc, hidden: false } } } });
        rebuildNow();
        persistLocal();
        scheduleMetaSave(1000);
        return arc;
      })().finally(() => arcFetches.delete(arcId));
      arcFetches.set(arcId, job);
      return job;
    },

    setStorylineHidden(arcId, hidden) {
      const meta = get().meta;
      const arc = meta.arcs?.[String(arcId)];
      if (!arc) return;
      metaPreciousRev++;
      set({ meta: { ...meta, arcs: { ...meta.arcs, [String(arcId)]: { ...arc, hidden, updatedAt: Date.now() } } } });
      rebuildNow();
      persistLocal();
      scheduleMetaSave(1000);
    },

    async refreshCvVolume(volumeId) {
      const key = get().state.settings.comicvineKey;
      if (!key) throw new Error('Add a ComicVine key in Settings first.');
      const gen = sessionGen;
      const volume = await fetchVolume(key, volumeId, true);
      if (gen !== sessionGen) return { issues: 0, covers: 0 };
      get().setCvVolume(volume);
      const covers = await get().loadCvCovers(volumeId, true);
      return { issues: get().meta.cv[String(volumeId)]?.issues.length ?? 0, covers };
    },

    setIssueNotes(targets, patch) {
      if (!targets.length) return;
      const now = Date.now();
      updateCollection((c) => {
        const notes = { ...c.notes };
        for (const t of targets) {
          const next: IssueNote = { ...(t.current ?? notes[t.key] ?? {}), updatedAt: now };
          if ('rating' in patch) {
            const r = Math.round(Number(patch.rating) || 0);
            if (r >= 1 && r <= 5) next.rating = r;
            else delete next.rating;
          }
          if ('print' in patch) {
            if (patch.print) next.print = true;
            else delete next.print;
          }
          if ('read' in patch) {
            if (patch.read) next.read = true;
            else delete next.read;
          }
          if (t.fileId) next.f = t.fileId;
          notes[t.key] = next;
        }
        return { ...c, notes };
      });
    },

    toggleBookmark(fileId, page) {
      const key = bookmarkKey(fileId, page);
      const prev = get().collection.bookmarks[key];
      const live = !!prev && !prev.deleted;
      const now = Date.now();
      const file = get().files.find((f) => f.id === fileId);
      const next: Bookmark = live
        ? { ...prev, deleted: true, updatedAt: now }
        : { f: fileId, page, createdAt: now, updatedAt: now, h: file?.hash, p: file?.path };
      updateCollection((c) => ({ ...c, bookmarks: { ...c.bookmarks, [key]: next } }));
      return !live;
    },

    removeBookmark(fileId, page) {
      const key = bookmarkKey(fileId, page);
      const prev = get().collection.bookmarks[key];
      if (!prev || prev.deleted) return;
      updateCollection((c) => ({ ...c, bookmarks: { ...c.bookmarks, [key]: { ...prev, deleted: true, updatedAt: Date.now() } } }));
    },

    setBookmarkNote(fileId, page, note) {
      const key = bookmarkKey(fileId, page);
      const prev = get().collection.bookmarks[key];
      if (!prev || prev.deleted) return;
      const text = note.trim().slice(0, 200);
      if ((prev.note ?? '') === text) return;
      const next: Bookmark = { ...prev, updatedAt: Date.now() };
      if (text) next.note = text;
      else delete next.note;
      updateCollection((c) => ({ ...c, bookmarks: { ...c.bookmarks, [key]: next } }));
    },

    async flush() {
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
      await Promise.all([saveState(), saveMeta(), saveCollection(), saveLists()]);
    },

    settleReading() {
      if (readingRebuildTimer) rebuildNow();
    },

    createList(name, items = [], source) {
      const id = newId();
      const now = Date.now();
      const list: ReadingList = { name: name.trim() || 'Reading list', items: newItems(freshItems(items), null, now), createdAt: now, updatedAt: now, nameAt: now };
      if (source) list.source = source;
      updateLists((l) => ({ ...l, lists: { ...l.lists, [id]: list } }));
      return id;
    },

    renameList(id, name) {
      if (!name.trim()) return;
      updateList(id, (list, now) => ({ ...list, name: name.trim(), nameAt: now }));
    },

    deleteList(id) {
      updateList(id, (list, now) => ({ ...list, deleted: true, deletedAt: now }));
    },

    restoreList(id) {
      updateList(id, (list, now) => {
        const { deleted: _gone, ...rest } = list;
        return { ...rest, deletedAt: now };
      });
    },

    addToList(id, items) {
      const list = get().lists.lists[id];
      if (!list) return 0;
      const fresh = freshItems(items, list.items);
      if (fresh.length) updateList(id, (l, now) => ({ ...l, items: [...sortItems(l.items), ...newItems(fresh, l, now)] }));
      return fresh.length;
    },

    moveListItem(id, itemId, place) {
      updateList(id, (list, now) => ({ ...list, items: placeItem(list.items, itemId, place, now) }));
    },

    removeListItem(id, itemId) {
      updateList(id, (list, now) =>
        list.items.some((i) => i.id === itemId) ? { ...list, items: list.items.filter((i) => i.id !== itemId), removed: { ...list.removed, [itemId]: now } } : list,
      );
    },

    putBackListItem(id, item) {
      updateList(id, (list, now) => {
        if (list.items.some((i) => i.id === item.id)) return list;
        const { [item.id]: _gone, ...removed } = list.removed ?? {};
        const next: ReadingList = { ...list, items: sortItems([...list.items, { ...item, at: now }]) };
        if (Object.keys(removed).length) next.removed = removed;
        else delete next.removed;
        return next;
      });
    },

    matchSeries(seriesKey, volume) {
      linkVolume(seriesKey, volume);
    },

    matchTagged(opts) {
      if (tagMatching) return tagMatching;
      const key = get().state.settings.comicvineKey;
      if (!key) return Promise.resolve({ matched: [], failed: 0, limitedUntil: null });
      const gen = sessionGen;
      tagMatching = matchTaggedSeries(
        {
          library: () => get().library,
          skip: tagMisses,
          issueDetail: (id) => get().meta.cvIssues?.[String(id)],
          lookUpIssue: (id) => {
            // The rest of the hour's issue lookups stay for the issue cards you open.
            const budget = lookupBudget();
            if (budget.used >= 150 && budget.freesAt) return Promise.reject(new LookupLimitError(budget.freesAt));
            return lookUpIssue(id);
          },
          volume: (id) => get().meta.cv[String(id)],
          fetchVolume: (id) => fetchVolume(key, id),
          match: (seriesKey, volume) => {
            // Matched (or unmatched) by hand while this ran: that choice stands.
            const own = get().state.seriesOverrides[seriesKey];
            if (gen !== sessionGen || own?.cvId || own?.noAutoMatch) return false;
            linkVolume(seriesKey, volume);
            return true;
          },
        },
        { stop: () => gen !== sessionGen || opts?.stop?.() === true, onStep: opts?.onStep },
      ).finally(() => {
        tagMatching = null;
        if (gen === sessionGen) rebuildNow();
      });
      return tagMatching;
    },

    setStorylineOrder(key, keys) {
      updateLists((l) => ({ ...l, orders: { ...l.orders, [key]: { keys: keys ?? [], updatedAt: Date.now() } } }));
    },

    async saveNow() {
      // Only a change still waiting to be written goes to the device's copy: an idle tab being
      // hidden or closed must not write its older copy over what another tab saved meanwhile.
      if (persistTimer) await persistNow();
      await get().flush();
    },
  };
});

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function networkish(err: unknown): boolean {
  if (err instanceof DropboxError) return err.status >= 500;
  return err instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false);
}
