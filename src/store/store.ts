/**
 * App state: the Dropbox session, the file list, synced reading state and the
 * derived library. Changes are applied locally first (instant, offline-safe),
 * cached in IndexedDB, and saved to Dropbox shortly after.
 */
import { create } from 'zustand';
import { configureCovers, resetRemoteCoverIndex, META_VERSION } from '../lib/covers';
import { AuthError, beginSignIn, completeSignInFromUrl, getAppKey, revokeToken, setAppKey } from '../lib/dropbox/auth';
import { dropbox, DropboxError } from '../lib/dropbox/api';
import { applyScan, scanRoot } from '../lib/dropbox/scan';
import { SyncedJsonFile } from '../lib/dropbox/syncFile';
import { buildLibrary, relinkReading, type Library } from '../lib/library';
import { isSyncedMeta, isSyncedState, mergeMeta, mergeState, metaHasNews, stateHasNews } from '../lib/merge';
import { kvGet, kvSet, kvSetMany } from '../lib/storage';
import {
  emptyMeta,
  emptyState,
  type ComicMeta,
  type ComicOverride,
  type CvVolume,
  type FileEntry,
  type ReadingRecord,
  type SeriesOverride,
  type SyncedSettings,
  type SyncedMeta,
  type SyncedState,
  type ThemeChoice,
} from '../lib/types';

export const STATE_DIR = '/Apps/Longbox';
const stateFile = new SyncedJsonFile<SyncedState>(`${STATE_DIR}/state.json`, isSyncedState);
const metaFile = new SyncedJsonFile<SyncedMeta>(`${STATE_DIR}/metadata.json`, isSyncedMeta);

export type Phase = 'boot' | 'setup' | 'signed-out' | 'folders' | 'ready';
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
  setSeriesOverride(key: string, patch: Partial<Omit<SeriesOverride, 'updatedAt'>> | null): void;
  setSettings(patch: Partial<Omit<SyncedSettings, 'updatedAt'>>): void;
  setLocal(patch: Partial<LocalSettings>): void;
  setReaderPrefs(patch: Partial<ReaderPrefs>): void;
  recordMeta(hash: string, meta: ComicMeta): void;
  setCvVolume(volume: CvVolume): void;
  flush(): Promise<void>;
}

export type Store = StoreData & StoreActions;

const emptyLibrary: Library = { comics: [], byId: new Map(), series: [], seriesByKey: new Map(), creators: [], creatorsByKey: new Map() };

let rebuildTimer: ReturnType<typeof setTimeout> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let stateSaveTimer: ReturnType<typeof setTimeout> | null = null;
let metaSaveTimer: ReturnType<typeof setTimeout> | null = null;
let stateDirty = false;
let metaDirty = false;
let savingState: Promise<void> | null = null;
let savingMeta: Promise<void> | null = null;
let scanning: Promise<void> | null = null;
let lastPull = 0;
let refreshing = false;

export const useStore = create<Store>()((set, get) => {
  function rebuildNow() {
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = null;
    const { files, meta, state } = get();
    set({
      library: buildLibrary({
        files,
        meta: meta.comics,
        reading: state.reading,
        comicOverrides: state.comicOverrides,
        seriesOverrides: state.seriesOverrides,
        cv: meta.cv,
        gapStart: state.settings.gapStart,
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
      const { files, cursors, state, meta } = get();
      void kvSetMany([
        ['files', files],
        ['cursors', cursors],
        ['state', state],
        ['meta', meta],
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
        setSync({ status: stateDirty || metaDirty ? 'pending' : 'idle', lastSaved: Date.now(), error: null });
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
    if (metaSaveTimer) return;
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
    const [remoteState, remoteMeta] = await Promise.all([stateFile.fetch(), metaFile.fetch()]);
    lastPull = Date.now();
    if (remoteState) set({ state: mergeState(get().state, remoteState) });
    if (remoteMeta) set({ meta: mergeMeta(get().meta, remoteMeta) });
    // Push anything this device changed while it was offline or away.
    if (stateHasNews(get().state, remoteState)) stateDirty = true;
    if (metaHasNews(get().meta, remoteMeta)) metaDirty = true;
    rebuildNow();
    persistLocal();
    if (stateDirty) scheduleStateSave(1500);
    if (metaDirty) scheduleMetaSave(4000);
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

  configureCovers({
    coversDir: `${STATE_DIR}/covers`,
    onMeta: (hash, meta) => get().recordMeta(hash, meta),
    hasMeta: (hash) => !!get().meta.comics[hash],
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
    library: emptyLibrary,
    scan: { running: false, seen: 0, error: null, lastScan: null },
    sync: { status: 'idle', error: null, lastSaved: null },
    local: loadLocal(),

    async boot() {
      const [files, cursors, state, meta, account, lastScan] = await Promise.all([
        kvGet<FileEntry[]>('files'),
        kvGet<Record<string, string>>('cursors'),
        kvGet<SyncedState>('state'),
        kvGet<SyncedMeta>('meta'),
        kvGet<Account>('account'),
        kvGet<number>('lastScan'),
      ]);
      set({
        files: files ?? [],
        cursors: cursors ?? {},
        state: state && isSyncedState(state) ? state : emptyState(),
        meta: meta && isSyncedMeta(meta) ? meta : emptyMeta(),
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
      set({ meta: { ...get().meta, cv: { ...get().meta.cv, [String(volume.id)]: volume } } });
      rebuildNow();
      persistLocal();
      scheduleMetaSave(1000);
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
      await Promise.all([saveState(), saveMeta()]);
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
