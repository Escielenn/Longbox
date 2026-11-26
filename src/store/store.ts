/**
 * App state: the Dropbox session, the file list, synced reading state and the
 * derived library. Changes are applied locally first (instant, offline-safe),
 * cached in IndexedDB, and saved to Dropbox shortly after.
 */
import { checkForUpdate, setSaver } from '../lib/appUpdate';
import { taggedCvIssueId } from '../lib/comicInfo';
import { configureCovers, forgetCustomCovers, META_VERSION, refreshCustomCovers, resetRemoteCoverIndex, stopFindingCovers } from '../lib/covers';
import { configureDetails, stopLookups } from '../lib/cvDetails';
import { dropbox, DropboxError } from '../lib/dropbox/api';
import { AuthError, beginSignIn, completeSignInFromUrl, getAppKey, loadTokens, revokeToken, setAppKey } from '../lib/dropbox/auth';
import { readCode } from '../lib/account/codes';
import { hasAccountSession } from '../lib/account/config';
import { applyScan, normalizeRoots, scanRoot, tidyFiles } from '../lib/dropbox/scan';
import { MetaFiles } from '../lib/dropbox/metaFiles';
import { NewerVersionError, SyncedJsonFile } from '../lib/dropbox/syncFile';
import { buildLibrary, relinkBookmarks, relinkMovedFiles, type Library } from '../lib/library';
import { collectionHasNews, isSyncedCollection, isSyncedLists, isSyncedMeta, isSyncedState, listsHaveNews, mergeCollection, mergeLists, mergeMeta, mergeState, metaHasNews, seedStamps, stateHasNews } from '../lib/merge';
import { deviceId } from '../lib/device';
import { pruneMeta, sameMarks } from '../lib/metaPrune';
import { dayStamp } from '../lib/saveFile';
import { clearOffline } from '../lib/offline';
import { kvDelMany, kvGet, kvSet, kvSetMany } from '../lib/storage';
import { emptyCollection, emptyLists, emptyMeta, emptyState, type ComicOverride, type FileEntry, type ReadingRecord, type SeriesOverride, type SettingsStamps, type SyncedCollection, type SyncedLists, type SyncedMeta, type SyncedSettings, type SyncedState } from '../lib/types';
import { loadLocal, LOCAL_KEY } from './parts/local';
import { collectionActions } from './parts/collectionActions';
import { backupPart } from './parts/backupActions';
import { comicvinePart } from './parts/comicvineActions';
import { listActions } from './parts/listActions';
import type { Account, Member, OverrideSnapshot, Store, SyncStatus } from './parts/types';
import { create } from 'zustand';

export { storeEvents } from './parts/events';
export type { Phase, OverrideSnapshot, NoteTarget, NotePatch, FitMode, LayoutMode, ReaderPrefs, LocalSettings, ScanStatus, SyncStatus, Account, Store } from './parts/types';

export const STATE_DIR = '/Apps/Longbox';

/** IndexedDB key holding the Dropbox account id the cached library belongs to. */
const OWNER_KEY = 'owner';

/** Everything cached on this device that belongs to one Dropbox account. */
const ACCOUNT_CACHE_KEYS = ['files', 'cursors', 'state', 'meta', 'collection', 'lists', 'account', 'lastScan', 'customCovers', 'remoteCovers', 'fixedCovers', 'missingSince', 'backupLook', OWNER_KEY];

const stateFile = new SyncedJsonFile<SyncedState>(`${STATE_DIR}/state.json`, isSyncedState);

/** What Longbox learned about comics and from ComicVine, in 17 parts (Longbox 1.5's single metadata.json is still read). */
const metaFiles = new MetaFiles(`${STATE_DIR}/metadata`, `${STATE_DIR}/metadata.json`);

const collectionFile = new SyncedJsonFile<SyncedCollection>(`${STATE_DIR}/collection.json`, isSyncedCollection);

const listsFile = new SyncedJsonFile<SyncedLists>(`${STATE_DIR}/lists.json`, isSyncedLists);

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

/** The furthest page reached in each issue since the reader last closed: pages past it count as read today. */
const reached = new Map<string, number>();

/** One device's reading on one day, added to. */
function addToDay(days: SyncedState['days'], day: string, device: string, pages: number, finished: number): NonNullable<SyncedState['days']> {
  const all = days ?? {};
  const mine = all[day]?.[device] ?? { pages: 0, finished: 0 };
  return { ...all, [day]: { ...all[day], [device]: { pages: mine.pages + pages, finished: mine.finished + finished } } };
}

/** Since when this device's scans haven't found each file on record (by content hash), read in at the first scan. */
let missingSince: Record<string, number> | null = null;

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
    set({ sync: { ...get().sync, ...patch, sizes: syncedSizes() } });
  }

  /** How big Longbox's own files in Dropbox are, as last seen. */
  function syncedSizes(): NonNullable<SyncStatus['sizes']> {
    return { state: stateFile.size, meta: metaFiles.size, metaLargest: metaFiles.largest, collection: collectionFile.size, lists: listsFile.size };
  }

  /** Note the sizes after a download, when nothing else touched the sync status. */
  function noteSizes() {
    const now = syncedSizes();
    const was = get().sync.sizes;
    if (!was || (Object.keys(now) as Array<keyof typeof now>).some((k) => was[k] !== now[k])) set({ sync: { ...get().sync, sizes: now } });
  }

  /**
   * After a complete scan: what's known about files gone from your folders a
   * month goes, here and (through a tombstone) on every device.
   */
  async function pruneGone(files: FileEntry[]) {
    const session = sessionGen;
    missingSince ??= (await kvGet<Record<string, number>>('missingSince')) ?? {};
    if (session !== sessionGen) return;
    const before = missingSince;
    const r = pruneMeta(get().meta, new Set(files.map((f) => f.hash)), before, Date.now());
    missingSince = r.missing;
    if (!sameMarks(before, r.missing)) void kvSet('missingSince', r.missing);
    if (r.meta === get().meta) return;
    set({ meta: r.meta });
    persistLocal();
    scheduleMetaSave(10000);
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
    metaFiles.reset();
    collectionFile.reset();
    listsFile.reset();
    missingSince = null;
    forgetCustomCovers();
    resetRemoteCoverIndex();
    // Comics kept for offline reading came from this account's Dropbox.
    void clearOffline().catch(() => undefined);
    cv.forget();
    backups.forget();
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
    const [rs, rm, rc, rl, lm] = onlyChanged
      ? await Promise.all([stateFile.fetchIfChanged(), metaFiles.fetch(true), collectionFile.fetchIfChanged(), listsFile.fetchIfChanged(), legacy])
      : await Promise.all([stateFile.fetch(), metaFiles.fetch(), collectionFile.fetch(), listsFile.fetch(), legacy]);
    // Disconnected (or another account connected) while this was on its way.
    if (gen !== sessionGen) return;
    lastPull = Date.now();
    if (rs === 'unchanged' && rm === 'unchanged' && rc === 'unchanged' && rl === 'unchanged' && (!lm || lm === 'unchanged')) {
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

  /** The account code, loaded only on a device that uses an account. */
  const accountCode = () => import('../lib/account/client');

  /**
   * Read the Dropbox the signed-in Longbox account keeps. False when it has
   * none yet, or the account can't be reached (authError says why).
   */
  async function takeAccountDropbox(): Promise<boolean> {
    const acct = await accountCode();
    try {
      const t = await acct.dropboxToken();
      dropbox.setTokens({ accessToken: t.accessToken, expiresAt: t.expiresAt, refreshToken: '', accountId: t.accountId, viaAccount: true });
      return true;
    } catch (err) {
      if (err instanceof acct.AccountError && err.code === 'dropbox_not_linked') return false;
      if (err instanceof acct.AccountError && err.signedOut) {
        await acct.signOutHere();
        set({ member: null, authError: 'Your Longbox account was signed out on this device. Sign in again, with a sign-in code from a device that’s still signed in.' });
        return false;
      }
      set({ authError: messageOf(err) });
      return false;
    }
  }

  /** Hand this device's own Dropbox connection to the account; the device then reads it through the account. */
  async function linkThisDropbox(): Promise<void> {
    const tokens = loadTokens();
    const appKey = getAppKey();
    if (!tokens?.refreshToken || !appKey) throw new Error('This device isn’t connected to Dropbox itself, so there’s nothing to keep.');
    const acct = await accountCode();
    const t = await acct.linkDropbox(tokens.refreshToken, appKey);
    dropbox.setTokens({ accessToken: t.accessToken, expiresAt: t.expiresAt, refreshToken: '', accountId: t.accountId, viaAccount: true });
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
      // A week since the last backup in Dropbox: another, once this device has caught up.
      if (roots.length) backups.scheduleWeekly();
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

  const cv = comicvinePart({
    get,
    set,
    updateState,
    rebuildNow,
    rebuildSoon,
    persistLocal,
    scheduleMetaSave,
    markPrecious: () => {
      metaPreciousRev++;
    },
    session: () => sessionGen,
  });

  const backups = backupPart({
    get,
    set,
    changedAll() {
      rebuildNow();
      persistLocal();
      scheduleStateSave(800);
      scheduleCollectionSave(800);
      scheduleListsSave(800);
      scheduleMetaSave(1500);
      void refreshCustomCovers(get().files);
    },
    markPrecious: () => {
      metaPreciousRev++;
    },
    session: () => sessionGen,
    blocked: () => blockedByNewer,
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
    library: emptyLibrary,
    scan: { running: false, seen: 0, error: null, lastScan: null },
    sync: { status: 'idle', error: null, lastSaved: null },
    local: loadLocal(),

    ...cv.actions,
    ...backups.actions,
    ...collectionActions({ get, updateCollection }),
    ...listActions({ get, updateLists }),

    async boot() {
      try {
        const tokens = await completeSignInFromUrl();
        if (tokens) {
          dropbox.setTokens(tokens);
          // Connected for a Longbox account: the account keeps the connection, for every device.
          if (hasAccountSession()) await linkThisDropbox();
        }
      } catch (err) {
        set({ authError: messageOf(err) });
      }
      // Signed in to a Longbox account but not connected here: read the account's Dropbox.
      if (!dropbox.signedIn && hasAccountSession()) await takeAccountDropbox();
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

      if (!dropbox.signedIn) {
        // Without an app key (or an account to give one), the first screen offers both.
        set({ phase: getAppKey() || hasAccountSession() ? 'signed-out' : 'setup' });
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
      // A device signed in to a Longbox account connects with the account's app key.
      let key = getAppKey() ?? get().member?.appKey ?? null;
      if (!key && hasAccountSession()) key = (await get().loadMember())?.appKey ?? null;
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
      // A connection the Longbox account keeps serves its other devices too: only this one lets go.
      if (!dropbox.viaAccount) {
        try {
          await revokeToken(await dropbox.accessToken());
        } catch {
          /* already invalid */
        }
      }
      dropbox.setTokens(null);
      await forgetLocalLibrary();
      if (hasAccountSession()) await (await accountCode()).signOutHere();
      set({ phase: getAppKey() ? 'signed-out' : 'setup', account: null, member: null, authError: null });
      return 'done';
    },

    async loadMember() {
      if (!hasAccountSession()) {
        if (get().member) set({ member: null });
        return null;
      }
      const acct = await accountCode();
      try {
        const me = await acct.me();
        const member: Member = { name: me.member.name, email: me.user.email, role: me.member.role, dropbox: me.dropbox, appKey: me.appKey };
        set({ member });
        return member;
      } catch (err) {
        if (err instanceof acct.AccountError && err.signedOut) {
          await acct.signOutHere();
          set({ member: null });
          return null;
        }
        throw err;
      }
    },

    async signInWithPasskey() {
      set({ authError: null });
      await (await accountCode()).signInWithPasskey();
      await get().accountSignedIn();
    },

    async signInWithCode(input) {
      const read = readCode(input);
      if (!read) throw new Error('That isn’t a whole sign-in code. A code has 8 letters and numbers, like K7QM-4XWD.');
      set({ authError: null });
      const acct = await accountCode();
      if ((await acct.checkInvite(read.code)).kind === 'join') return 'join';
      await acct.acceptInvite(read.code);
      await get().accountSignedIn();
      return 'signed-in';
    },

    async accountSignedIn() {
      const member = await get().loadMember();
      if (!member) return;
      // Connected here already: that stays until the person chooses to keep it with the account.
      if (dropbox.signedIn) return;
      if (member.dropbox && (await takeAccountDropbox())) {
        await get().boot();
        return;
      }
      set({ phase: getAppKey() || member.appKey ? 'signed-out' : 'setup' });
    },

    async keepDropboxWithAccount() {
      await linkThisDropbox();
      await get().loadMember();
    },

    async useAccountDropbox() {
      await get().flush();
      const own = loadTokens();
      if (own && !own.viaAccount) {
        try {
          await revokeToken(await dropbox.accessToken());
        } catch {
          /* already invalid */
        }
      }
      dropbox.setTokens(null);
      if (await takeAccountDropbox()) await get().boot();
      else set({ phase: 'signed-out' });
    },

    async removeDropboxFromAccount() {
      await get().flush();
      await (await accountCode()).unlinkDropbox();
      if (dropbox.viaAccount) {
        dropbox.setTokens(null);
        await forgetLocalLibrary();
        set({ phase: 'signed-out', account: null });
      }
      await get().loadMember();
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
          cv.scheduleTagMatch(4000);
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

    recordPage(fileId, page, pages) {
      const file = get().files.find((f) => f.id === fileId);
      const prev = get().state.reading[fileId];
      const now = Date.now();
      const finished = pages > 0 && page >= pages - 1;
      if (prev && prev.page === page && prev.pages === pages && (prev.read || !finished)) {
        if (now - (prev.openedAt ?? 0) < 60_000) return;
      }
      const finishedNow = finished && !prev?.read;
      const rec: ReadingRecord = {
        read: prev?.read || finished,
        page,
        pages,
        updatedAt: now,
        openedAt: now,
        readAt: finishedNow ? now : prev?.readAt,
        h: file?.hash ?? prev?.h,
        p: file?.path ?? prev?.p,
      };
      // Read in the reader now; an issue marked read earlier and only re-read stays counted as marked.
      if (prev?.marked && !finishedNow) rec.marked = true;
      // Pages read today: the page it opened on, then each page past the furthest one reached since.
      // A jump of more than a spread (the slider, a thumbnail) counts only the page it lands on.
      const before = reached.get(fileId);
      const turned = before == null ? 1 : page <= before ? 0 : page - before <= 2 ? page - before : 1;
      if (before == null || page > before) reached.set(fileId, page);
      // Page turns don't need the library rebuilt on the spot; finishing an issue does.
      updateState(
        (s) => ({
          ...s,
          reading: { ...s.reading, [fileId]: rec },
          days: turned || finishedNow ? addToDay(s.days, dayStamp(now), deviceId(), turned, finishedNow ? 1 : 0) : s.days,
        }),
        finishedNow ? 'now' : 'reading',
      );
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
          // Already read: it keeps when, and whether it was finished in the reader.
          if (read && prev?.read) continue;
          const file = get().library.byId.get(id);
          const pages = prev?.pages || file?.pages || 0;
          reading[id] = {
            read,
            page: read ? Math.max(0, pages - 1) : 0,
            pages,
            updatedAt: now,
            readAt: read ? now : undefined,
            openedAt: prev?.openedAt,
            // Marked from a menu: reading stats count it apart from issues finished in the reader.
            marked: read ? true : undefined,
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

    setSeriesOverrides(keys, patch) {
      if (!keys.length) return;
      const now = Date.now();
      updateState((s) => {
        const seriesOverrides = { ...s.seriesOverrides };
        for (const key of keys) seriesOverrides[key] = { ...seriesOverrides[key], ...patch, updatedAt: now };
        return { ...s, seriesOverrides };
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
        if ('weeklyBackups' in patch) changedAt.weeklyBackups = now;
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
      // Opened again, an issue counts from the page it opens on.
      reached.clear();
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
