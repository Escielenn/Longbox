/**
 * App state: the Dropbox session, the file list, synced reading state and the
 * derived library. Changes are applied locally first (instant, offline-safe),
 * cached in IndexedDB, and saved to Dropbox shortly after.
 */
import { create } from 'zustand';
import { CV_DETAIL_VERSION, fetchArc, fetchIssueCovers, fetchVolume } from '../lib/comicvine';
import { configureDetails } from '../lib/cvDetails';
import { configureCovers, refreshCustomCovers, resetRemoteCoverIndex, META_VERSION } from '../lib/covers';
import { AuthError, beginSignIn, completeSignInFromUrl, getAppKey, revokeToken, setAppKey } from '../lib/dropbox/auth';
import { dropbox, DropboxError } from '../lib/dropbox/api';
import { applyScan, scanRoot } from '../lib/dropbox/scan';
import { SyncedJsonFile } from '../lib/dropbox/syncFile';
import { bookmarkKey, buildLibrary, relinkBookmarks, relinkReading, type Library } from '../lib/library';
import {
  collectionHasNews,
  isSyncedCollection,
  isSyncedMeta,
  isSyncedState,
  mergeCollection,
  mergeMeta,
  mergeState,
  metaHasNews,
  stateHasNews,
} from '../lib/merge';
import { kvGet, kvSet, kvSetMany } from '../lib/storage';
import {
  emptyCollection,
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
  type SyncedCollection,
  type SyncedSettings,
  type SyncedMeta,
  type SyncedState,
  type ThemeChoice,
} from '../lib/types';

export const STATE_DIR = '/Apps/Longbox';
const stateFile = new SyncedJsonFile<SyncedState>(`${STATE_DIR}/state.json`, isSyncedState);
const metaFile = new SyncedJsonFile<SyncedMeta>(`${STATE_DIR}/metadata.json`, isSyncedMeta);
const collectionFile = new SyncedJsonFile<SyncedCollection>(`${STATE_DIR}/collection.json`, isSyncedCollection);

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
  shareCovers: boolean;
  reader: ReaderPrefs;
}

const LOCAL_KEY = 'longbox.local';
const defaultLocal: LocalSettings = {
  theme: 'system',
  archiveCacheMB: 600,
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
  library: Library;
  scan: ScanStatus;
  sync: SyncStatus;
  local: LocalSettings;
}

interface StoreActions {
  boot(): Promise<void>;
  saveAppKey(key: string): void;
  connect(): Promise<void>;
  signOut(): Promise<void>;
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
  flush(): Promise<void>;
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
  bookmarks: [],
  publishers: [],
};

let rebuildTimer: ReturnType<typeof setTimeout> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let stateSaveTimer: ReturnType<typeof setTimeout> | null = null;
let metaSaveTimer: ReturnType<typeof setTimeout> | null = null;
let metaSaveDue = 0;
let collectionSaveTimer: ReturnType<typeof setTimeout> | null = null;
let stateDirty = false;
let metaDirty = false;
let collectionDirty = false;
let savingState: Promise<void> | null = null;
let savingMeta: Promise<void> | null = null;
let savingCollection: Promise<void> | null = null;
let scanning: Promise<void> | null = null;
let lastPull = 0;
let refreshing = false;
/** ComicVine cover lookups in flight, by volume id, so one series isn't fetched twice at once. */
const coverFetches = new Map<number, Promise<number>>();
/** Volume detail and storyline lookups in flight, the same way. */
const detailFetches = new Map<number, Promise<void>>();
const arcFetches = new Map<number, Promise<CvArc>>();

export const useStore = create<Store>()((set, get) => {
  function rebuildNow() {
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = null;
    const { files, meta, state, collection } = get();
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
      }),
    });
  }

  function rebuildSoon(delay = 30) {
    if (rebuildTimer) return;
    rebuildTimer = setTimeout(rebuildNow, delay);
  }

  function persistLocal() {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistTimer = null;
      const { files, cursors, state, meta, collection } = get();
      void kvSetMany([
        ['files', files],
        ['cursors', cursors],
        ['state', state],
        ['meta', meta],
        ['collection', collection],
      ]);
    }, 600);
  }

  function setSync(patch: Partial<SyncStatus>) {
    set({ sync: { ...get().sync, ...patch } });
  }

  async function saveState(): Promise<void> {
    if (savingState) return savingState;
    if (!stateDirty || !dropbox.signedIn) return;
    stateDirty = false;
    setSync({ status: 'saving', error: null });
    savingState = (async () => {
      try {
        const written = await stateFile.save(get().state, mergeState);
        set({ state: mergeState(get().state, written) });
        setSync({ status: stateDirty || metaDirty || collectionDirty ? 'pending' : 'idle', lastSaved: Date.now(), error: null });
        rebuildSoon();
        persistLocal();
      } catch (err) {
        stateDirty = true;
        setSync(networkish(err) ? { status: 'offline', error: null } : { status: 'error', error: messageOf(err) });
      } finally {
        savingState = null;
      }
      if (stateDirty) scheduleStateSave(5000);
    })();
    return savingState;
  }

  async function saveMeta(): Promise<void> {
    if (savingMeta) return savingMeta;
    if (!metaDirty || !dropbox.signedIn) return;
    metaDirty = false;
    savingMeta = (async () => {
      try {
        const written = await metaFile.save(get().meta, mergeMeta);
        set({ meta: mergeMeta(get().meta, written) });
        if (get().sync.status !== 'saving') setSync({ status: stateDirty ? 'pending' : 'idle', lastSaved: Date.now() });
      } catch (err) {
        metaDirty = true;
        if (!networkish(err)) setSync({ status: 'error', error: messageOf(err) });
      } finally {
        savingMeta = null;
      }
      if (metaDirty) scheduleMetaSave(15000);
    })();
    return savingMeta;
  }

  async function saveCollection(): Promise<void> {
    if (savingCollection) return savingCollection;
    if (!collectionDirty || !dropbox.signedIn) return;
    collectionDirty = false;
    setSync({ status: 'saving', error: null });
    savingCollection = (async () => {
      try {
        const written = await collectionFile.save(get().collection, mergeCollection);
        set({ collection: mergeCollection(get().collection, written) });
        setSync({ status: stateDirty || collectionDirty ? 'pending' : 'idle', lastSaved: Date.now(), error: null });
        rebuildSoon();
        persistLocal();
      } catch (err) {
        collectionDirty = true;
        setSync(networkish(err) ? { status: 'offline', error: null } : { status: 'error', error: messageOf(err) });
      } finally {
        savingCollection = null;
      }
      if (collectionDirty) scheduleCollectionSave(5000);
    })();
    return savingCollection;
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

  function updateState(mutate: (s: SyncedState) => SyncedState, rebuild: 'now' | 'later' = 'now') {
    set({ state: mutate(get().state) });
    if (rebuild === 'now') rebuildNow();
    else rebuildSoon(1500);
    persistLocal();
    scheduleStateSave(rebuild === 'now' ? 2500 : 6000);
  }

  async function pullRemote() {
    const [remoteState, remoteMeta, remoteCollection] = await Promise.all([stateFile.fetch(), metaFile.fetch(), collectionFile.fetch()]);
    lastPull = Date.now();
    if (remoteState) set({ state: mergeState(get().state, remoteState) });
    if (remoteMeta) set({ meta: mergeMeta(get().meta, remoteMeta) });
    if (remoteCollection) set({ collection: mergeCollection(get().collection, remoteCollection) });
    // Push anything this device changed while it was offline or away.
    if (stateHasNews(get().state, remoteState)) stateDirty = true;
    if (metaHasNews(get().meta, remoteMeta)) metaDirty = true;
    if (collectionHasNews(get().collection, remoteCollection)) collectionDirty = true;
    rebuildNow();
    persistLocal();
    void refreshCustomCovers(get().files);
    if (stateDirty) scheduleStateSave(1500);
    if (metaDirty) scheduleMetaSave(4000);
    if (collectionDirty) scheduleCollectionSave(1500);
  }

  /** Coming back to Longbox (another tab, another app): pick up what other devices did. */
  async function refreshFromDropbox() {
    if (refreshing || !dropbox.signedIn || get().phase !== 'ready') return;
    if (Date.now() - lastPull < 15_000) return;
    refreshing = true;
    try {
      await pullRemote();
      resetRemoteCoverIndex();
      await get().rescan();
    } catch {
      /* offline: keep what we have */
    } finally {
      refreshing = false;
    }
  }

  async function startSession() {
    try {
      const acct = await dropbox.account();
      const account = { name: acct.name.display_name, email: acct.email };
      set({ account });
      void kvSet('account', account);
      await pullRemote();
      const roots = get().state.settings.roots;
      set({ phase: roots.length ? 'ready' : 'folders' });
      if (roots.length) await get().rescan();
    } catch (err) {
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

  if (typeof window !== 'undefined') {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void get().flush();
      else void refreshFromDropbox();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', () => void get().flush());
    window.addEventListener('online', () => {
      if (stateDirty) void saveState();
      if (metaDirty) void saveMeta();
      if (collectionDirty) void saveCollection();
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
    library: emptyLibrary,
    scan: { running: false, seen: 0, error: null, lastScan: null },
    sync: { status: 'idle', error: null, lastSaved: null },
    local: loadLocal(),

    async boot() {
      const [files, cursors, state, meta, account, lastScan, collection] = await Promise.all([
        kvGet<FileEntry[]>('files'),
        kvGet<Record<string, string>>('cursors'),
        kvGet<SyncedState>('state'),
        kvGet<SyncedMeta>('meta'),
        kvGet<Account>('account'),
        kvGet<number>('lastScan'),
        kvGet<SyncedCollection>('collection'),
      ]);
      set({
        files: files ?? [],
        cursors: cursors ?? {},
        state: state && isSyncedState(state) ? state : emptyState(),
        meta: meta && isSyncedMeta(meta) ? meta : emptyMeta(),
        collection: collection && isSyncedCollection(collection) ? collection : emptyCollection(),
        account: account ?? null,
        scan: { ...get().scan, lastScan: lastScan ?? null },
      });
      rebuildNow();

      try {
        const tokens = await completeSignInFromUrl();
        if (tokens) dropbox.setTokens(tokens);
      } catch (err) {
        set({ authError: messageOf(err) });
      }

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

    async signOut() {
      await get().flush();
      try {
        await revokeToken(await dropbox.accessToken());
      } catch {
        /* already invalid */
      }
      dropbox.setTokens(null);
      set({ phase: 'signed-out', account: null });
    },

    async setRoots(roots) {
      const clean = [...new Set(roots.map((r) => (r === '' ? '/' : r)))];
      const removed = get().state.settings.roots.filter((r) => !clean.includes(r));
      const cursors = { ...get().cursors };
      for (const r of removed) delete cursors[r];
      set({ files: get().files.filter((f) => clean.includes(f.root)), cursors });
      updateState((s) => ({ ...s, settings: { ...s.settings, roots: clean, updatedAt: Date.now() } }));
      set({ phase: clean.length ? 'ready' : 'folders' });
      await get().rescan();
    },

    async rescan(full = false) {
      if (scanning) return scanning;
      const roots = get().state.settings.roots;
      if (!roots.length || !dropbox.signedIn) return;
      set({ scan: { ...get().scan, running: true, seen: 0, error: null } });
      scanning = (async () => {
        try {
          let files = get().files;
          const cursors = { ...get().cursors };
          for (const root of roots) {
            const result = await scanRoot(root, full ? null : (cursors[root] ?? null), (seen) => set({ scan: { ...get().scan, seen } }));
            files = applyScan(files, result);
            cursors[root] = result.cursor;
          }
          const lastScan = Date.now();
          set({ files, cursors, scan: { running: false, seen: files.length, error: null, lastScan } });
          void kvSet('lastScan', lastScan);
          const relinked = relinkReading(files, get().state.reading);
          if (relinked) updateState((s) => ({ ...s, reading: { ...s.reading, ...relinked } }));
          const movedMarks = relinkBookmarks(files, get().collection.bookmarks);
          if (movedMarks) updateCollection((c) => ({ ...c, bookmarks: { ...c.bookmarks, ...movedMarks } }));
          rebuildNow();
          persistLocal();
          resetRemoteCoverIndex();
        } catch (err) {
          set({ scan: { ...get().scan, running: false, error: networkish(err) ? 'Offline. Showing your last scan.' : messageOf(err) } });
          if (err instanceof AuthError) set({ phase: 'signed-out', authError: err.message });
        } finally {
          scanning = null;
        }
      })();
      return scanning;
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
      updateState((s) => ({ ...s, reading: { ...s.reading, [fileId]: rec } }), finished && !prev?.read ? 'now' : 'later');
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
      updateState((s) => ({
        ...s,
        comicOverrides: { ...s.comicOverrides, [fileId]: { ...(patch ?? {}), updatedAt: Date.now() } },
      }));
    },

    patchComicOverrides(fileIds, patch) {
      const snapshot: OverrideSnapshot = {};
      const now = Date.now();
      updateState((s) => {
        const comicOverrides = { ...s.comicOverrides };
        for (const id of fileIds) {
          const prev = comicOverrides[id];
          snapshot[id] = prev ? { ...prev } : null;
          const next: ComicOverride = { ...(prev ?? {}), ...patch, updatedAt: now };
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
      updateState((s) => ({ ...s, settings: { ...s.settings, ...patch, updatedAt: Date.now() } }));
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
      const merged = mergeMeta(get().meta, { version: 1, comics: { [hash]: { ...meta, v: meta.v ?? META_VERSION } }, cv: {} });
      set({ meta: merged });
      rebuildSoon(250);
      persistLocal();
      scheduleMetaSave();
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
      const job = (async () => {
        const key = get().state.settings.comicvineKey;
        if (!key || !get().meta.cv[String(volumeId)]) return 0;
        const covers = await fetchIssueCovers(key, volumeId, fresh);
        const vol = get().meta.cv[String(volumeId)];
        if (!vol) return 0;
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
      const job = (async () => {
        const key = get().state.settings.comicvineKey;
        if (!key) return;
        get().setCvVolume(await fetchVolume(key, volumeId));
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
      const job = (async () => {
        const key = get().state.settings.comicvineKey;
        if (!key) throw new Error('Add a ComicVine key in Settings first.');
        const arc = await fetchArc(key, arcId, fresh);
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
      set({ meta: { ...meta, arcs: { ...meta.arcs, [String(arcId)]: { ...arc, hidden, updatedAt: Date.now() } } } });
      rebuildNow();
      persistLocal();
      scheduleMetaSave(1000);
    },

    async refreshCvVolume(volumeId) {
      const key = get().state.settings.comicvineKey;
      if (!key) throw new Error('Add a ComicVine key in Settings first.');
      get().setCvVolume(await fetchVolume(key, volumeId, true));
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
      await Promise.all([saveState(), saveMeta(), saveCollection()]);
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
