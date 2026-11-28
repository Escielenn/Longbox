/**
 * The store against stand-ins for IndexedDB and Dropbox: switching accounts,
 * changing folders mid-scan, overlapping folders, saving before the page goes,
 * and a re-uploaded comic keeping its corrections.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileEntry, SyncedCollection, SyncedState } from '../lib/types';

const idb = new Map<string, unknown>();
const remote = new Map<string, { body: string; rev: number }>();
const uploads: Array<{ path: string; body: string }> = [];
const account = { id: 'dbid:B', email: 'b@example.com', name: 'Account B' };
const tokens = { accountId: 'dbid:B' as string | null };
const listings = new Map<string, Array<{ id: string; name: string; path: string; hash?: string }>>();
const gates = new Map<string, Promise<void>>();
const noteCrops = new Map<string, unknown>();

vi.mock('../lib/storage', () => ({
  kvGet: async (k: string) => structuredClone(idb.get(k)),
  kvSet: async (k: string, v: unknown) => void idb.set(k, structuredClone(v)),
  kvSetMany: async (items: Array<[string, unknown]>) => items.forEach(([k, v]) => idb.set(k, structuredClone(v))),
  kvDelMany: async (keys: string[]) => keys.forEach((k) => idb.delete(k)),
  kvClear: async () => idb.clear(),
  getCoverBlob: async () => undefined,
  putCoverBlob: async () => {},
  removeCoverBlob: async () => {},
  listCoverHashes: async () => new Set(),
  getCachedArchive: async () => null,
  getNoteCrop: async (id: string) => noteCrops.get(id),
  putNoteCrop: async (id: string, c: unknown) => void noteCrops.set(id, c),
  clearNoteCrops: async () => noteCrops.clear(),
}));

vi.mock('../lib/dropbox/auth', async (orig) => ({
  ...(await orig<typeof import('../lib/dropbox/auth')>()),
  getAppKey: () => 'appkey',
  completeSignInFromUrl: async () => null,
  revokeToken: async () => {},
}));

vi.mock('../lib/dropbox/api', () => {
  class DropboxError extends Error {
    constructor(
      message: string,
      readonly status: number,
      readonly summary = '',
    ) {
      super(message);
    }
    get isNotFound() {
      return this.status === 409 && this.summary.includes('not_found');
    }
    get isConflict() {
      return this.status === 409 && this.summary.includes('conflict');
    }
    get isReset() {
      return false;
    }
  }
  const entry = (root: string, e: { id: string; name: string; path: string; hash?: string }) => ({
    '.tag': 'file',
    id: e.id,
    name: e.name,
    path_display: e.path,
    path_lower: e.path.toLowerCase(),
    size: 10,
    content_hash: e.hash ?? `hash-${e.id}`,
    server_modified: '2026-01-01T00:00:00Z',
    rev: '1',
    root,
  });
  const dropbox = {
    signedIn: true,
    onSignedOut: null,
    get accountId() {
      return tokens.accountId;
    },
    setTokens: () => {},
    accessToken: async () => 'token',
    account: async () => ({ account_id: account.id, name: { display_name: account.name }, email: account.email }),
    download: async (path: string) => {
      const f = remote.get(path);
      if (!f) throw new DropboxError('nf', 409, 'path/not_found/');
      return { bytes: new TextEncoder().encode(f.body), meta: { rev: String(f.rev) } };
    },
    getMetadata: async (path: string) => {
      const f = remote.get(path);
      return f ? { '.tag': 'file', rev: String(f.rev), size: f.body.length } : null;
    },
    upload: async (path: string, body: string, mode: 'add' | 'overwrite' | { rev: string }) => {
      const f = remote.get(path);
      if (mode !== 'overwrite' && (f ? String(f.rev) : null) !== (mode === 'add' ? null : mode.rev)) throw new DropboxError('conflict', 409, 'path/conflict/');
      const rev = (f?.rev ?? 0) + 1;
      remote.set(path, { body, rev });
      uploads.push({ path, body });
      return { rev: String(rev) };
    },
    listFolder: async (root: string) => {
      await gates.get(root);
      return { entries: (listings.get(root) ?? []).map((e) => entry(root, e)), cursor: `cursor-${root}` };
    },
    listFolderContinue: async () => ({ entries: [], cursor: 'c' }),
  };
  return { DropboxError, dropbox };
});

async function freshStore() {
  vi.resetModules();
  return (await import('./store')).useStore;
}

function cachedLibrary(owner: string | null, email: string) {
  if (owner) idb.set('owner', owner);
  idb.set('account', { name: 'Someone', email });
  idb.set('files', [{ id: 'id:a1', path: '/Comics/Saga 001.cbz', pathLower: '/comics/saga 001.cbz', name: 'Saga 001.cbz', size: 1, hash: 'hA', modified: '', root: '/Comics' }] satisfies FileEntry[]);
  idb.set('state', {
    version: 1,
    settings: { roots: ['/Comics'], gapStart: 'one', comicvineKey: 'a'.repeat(40), updatedAt: 5 },
    reading: { 'id:a1': { read: true, page: 20, pages: 21, updatedAt: 5 } },
    comicOverrides: {},
    seriesOverrides: {},
  } satisfies SyncedState);
  idb.set('collection', { version: 1, notes: { 'saga||#1': { rating: 5, updatedAt: 5 } }, bookmarks: {} } satisfies SyncedCollection);
}

function uploaded(path: string) {
  const last = [...uploads].reverse().find((u) => u.path === path);
  return last ? JSON.parse(last.body) : null;
}

/** The metadata parts as last uploaded, put together. */
function uploadedMeta() {
  const out: { comics: Record<string, unknown>; pruned: Record<string, number>; cv: Record<string, unknown> } = { comics: {}, pruned: {}, cv: {} };
  for (const k of '0123456789abcdef') {
    const part = uploaded(`/Apps/Longbox/metadata/comics-${k}.json`);
    Object.assign(out.comics, part?.comics ?? {});
    Object.assign(out.pruned, part?.pruned ?? {});
  }
  Object.assign(out.cv, uploaded('/Apps/Longbox/metadata/comicvine.json')?.cv ?? {});
  return out;
}

beforeEach(() => {
  idb.clear();
  remote.clear();
  uploads.length = 0;
  listings.clear();
  gates.clear();
  account.id = 'dbid:B';
  account.email = 'b@example.com';
  tokens.accountId = 'dbid:B';
});

describe('switching Dropbox accounts (D2)', () => {
  it('never writes the last account’s library into a different one', async () => {
    cachedLibrary(null, 'a@example.com'); // cached by 1.0, which didn't note the account id
    tokens.accountId = null;
    const useStore = await freshStore();
    await useStore.getState().boot();
    await useStore.getState().flush();
    expect(useStore.getState().account?.email).toBe('b@example.com');
    expect(useStore.getState().state.reading['id:a1']).toBeUndefined();
    expect(useStore.getState().state.settings.comicvineKey).toBeUndefined();
    for (const u of uploads) {
      expect(u.body).not.toContain('id:a1');
      expect(u.body).not.toContain('a'.repeat(40));
      expect(u.body).not.toContain('saga||#1');
    }
    expect(idb.get('owner')).toBe('dbid:B');
  });

  it('clears the cached library before showing it when the signed-in account differs', async () => {
    cachedLibrary('dbid:A', 'a@example.com');
    const useStore = await freshStore();
    const seen: number[] = [];
    const unsub = useStore.subscribe((s) => seen.push(s.files.length));
    await useStore.getState().boot();
    unsub();
    expect(seen.every((n) => n === 0)).toBe(true);
    expect(idb.get('files') ?? []).toEqual([]);
  });

  it('keeps the library, and sends what Dropbox lacks, for the same account', async () => {
    cachedLibrary('dbid:B', 'b@example.com');
    const useStore = await freshStore();
    await useStore.getState().boot();
    await useStore.getState().flush();
    expect(useStore.getState().state.reading['id:a1']?.read).toBe(true);
    expect(uploaded('/Apps/Longbox/state.json')?.reading['id:a1']?.read).toBe(true);
  });

  it('clears this account’s library from the device on Disconnect', async () => {
    cachedLibrary('dbid:B', 'b@example.com');
    const useStore = await freshStore();
    await useStore.getState().boot();
    expect(await useStore.getState().signOut()).toBe('done');
    expect(useStore.getState().phase).toBe('signed-out');
    expect(useStore.getState().files).toEqual([]);
    expect(idb.has('state')).toBe(false);
    expect(idb.has('owner')).toBe(false);
  });
});

describe('scanning (D4, D5)', () => {
  it('scans the new folders when they change during a scan, and drops the old one', async () => {
    listings.set('/A', [{ id: 'id:a', name: 'A 001.cbz', path: '/A/A 001.cbz' }]);
    listings.set('/B', [{ id: 'id:b', name: 'B 001.cbz', path: '/B/B 001.cbz' }]);
    let release!: () => void;
    gates.set('/A', new Promise<void>((r) => (release = r)));
    idb.set('owner', 'dbid:B');
    idb.set('state', { version: 1, settings: { roots: ['/A'], gapStart: 'one', updatedAt: 1 }, reading: {}, comicOverrides: {}, seriesOverrides: {} });
    const useStore = await freshStore();
    const booting = useStore.getState().boot(); // starts scanning /A, which waits
    await vi.waitFor(() => expect(useStore.getState().scan.running).toBe(true));
    const changing = useStore.getState().setRoots(['/B']);
    release();
    await Promise.all([booting, changing]);
    await vi.waitFor(() => expect(useStore.getState().scan.running).toBe(false));
    expect(useStore.getState().files.map((f) => f.id)).toEqual(['id:b']);
    expect(useStore.getState().state.settings.roots).toEqual(['/B']);
  });

  it('lists each comic once when the whole Dropbox and a folder in it are both chosen', async () => {
    listings.set('/', [{ id: 'id:a', name: 'A 001.cbz', path: '/Comics/A 001.cbz' }]);
    listings.set('/Comics', [{ id: 'id:a', name: 'A 001.cbz', path: '/Comics/A 001.cbz' }]);
    idb.set('owner', 'dbid:B');
    idb.set('state', { version: 1, settings: { roots: ['/', '/Comics'], gapStart: 'one', updatedAt: 1 }, reading: {}, comicOverrides: {}, seriesOverrides: {} });
    const useStore = await freshStore();
    await useStore.getState().boot();
    await vi.waitFor(() => expect(useStore.getState().scan.running).toBe(false));
    expect(useStore.getState().files.map((f) => f.id)).toEqual(['id:a']);
    expect(useStore.getState().state.settings.roots).toEqual(['/']);
    expect(useStore.getState().library.comics).toHaveLength(1);
  });
});

describe('saving before the page goes (D8)', () => {
  it('writes the local copy at once', async () => {
    idb.set('owner', 'dbid:B');
    const useStore = await freshStore();
    await useStore.getState().boot();
    useStore.getState().setSettings({ comicvineKey: 'c'.repeat(40) });
    await useStore.getState().saveNow();
    expect((idb.get('state') as SyncedState).settings.comicvineKey).toBe('c'.repeat(40));
  });

  it('never writes an empty copy over the cache before it has been read', async () => {
    cachedLibrary('dbid:B', 'b@example.com');
    const useStore = await freshStore();
    await useStore.getState().saveNow(); // the page hid before boot finished reading the cache
    expect((idb.get('state') as SyncedState).reading['id:a1']).toBeDefined();
  });
});

describe('a re-uploaded comic (D9)', () => {
  it('keeps its corrections and reading, and prunes the old id', async () => {
    idb.set('owner', 'dbid:B');
    idb.set('files', [{ id: 'id:old', path: '/C/Saga 001.cbz', pathLower: '/c/saga 001.cbz', name: 'Saga 001.cbz', size: 1, hash: 'h1', modified: '', root: '/C' }]);
    idb.set('state', {
      version: 1,
      settings: { roots: ['/C'], gapStart: 'one', updatedAt: 1 },
      reading: { 'id:old': { read: true, page: 5, pages: 6, updatedAt: 3 } },
      comicOverrides: { 'id:old': { title: 'Chapter One', updatedAt: 2 } },
      seriesOverrides: {},
    });
    listings.set('/C', [{ id: 'id:new', name: 'Saga 001.cbz', path: '/C/Saga 001.cbz', hash: 'h2' }]);
    const useStore = await freshStore();
    await useStore.getState().boot();
    await vi.waitFor(() => expect(useStore.getState().scan.running).toBe(false));
    const s = useStore.getState().state;
    expect(s.comicOverrides['id:new']?.title).toBe('Chapter One');
    expect(s.reading['id:new']?.read).toBe(true);
    expect(s.comicOverrides['id:old']).toBeUndefined();
    expect(s.pruned?.['id:old']).toBeGreaterThan(0);
    expect(useStore.getState().library.byId.get('id:new')?.title).toBe('Chapter One');
  });
});

describe('metadata for files gone a month (P4a)', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const setup = () => {
    idb.set('owner', 'dbid:B');
    idb.set('state', { version: 1, settings: { roots: ['/C'], gapStart: 'one', updatedAt: 1 }, reading: {}, comicOverrides: {}, seriesOverrides: {} });
    idb.set('meta', { version: 1, comics: { 'hash-id:here': { v: 3, info: null, scannedAt: 1 }, gone: { v: 3, info: null, scannedAt: 1 } }, cv: {} });
    listings.set('/C', [{ id: 'id:here', name: 'Saga 001.cbz', path: '/C/Saga 001.cbz' }]);
  };

  it('notes a file the scan didn’t find, and keeps what’s known about it for now', async () => {
    setup();
    const useStore = await freshStore();
    await useStore.getState().boot();
    await vi.waitFor(() => expect(idb.get('missingSince')).toEqual({ gone: expect.any(Number) }));
    expect(useStore.getState().meta.comics.gone).toBeDefined();
    expect(useStore.getState().meta.pruned).toBeUndefined();
  });

  it('drops it a month on, and tells the other devices', async () => {
    setup();
    idb.set('missingSince', { gone: Date.now() - 31 * DAY });
    const useStore = await freshStore();
    await useStore.getState().boot();
    await vi.waitFor(() => expect(useStore.getState().meta.comics.gone).toBeUndefined());
    expect(useStore.getState().meta.comics['hash-id:here']).toBeDefined();
    expect(useStore.getState().meta.pruned?.gone).toBeGreaterThan(0);
    expect(idb.get('missingSince')).toEqual({});
    await useStore.getState().flush();
    const saved = uploadedMeta();
    expect(saved.comics.gone).toBeUndefined();
    expect(saved.comics['hash-id:here']).toBeDefined();
    expect(saved.pruned.gone).toBeGreaterThan(0);
    expect(uploads.some((u) => u.path === '/Apps/Longbox/metadata.json')).toBe(false);
    expect(useStore.getState().sync.sizes?.meta).toBeGreaterThan(0);
  });
});

describe('metadata in parts, from Longbox 1.5’s metadata.json (P4b)', () => {
  it('merges 1.5’s file in once, saves it as parts, and doesn’t download it again', async () => {
    idb.set('owner', 'dbid:B');
    idb.set('state', { version: 1, settings: { roots: ['/C'], gapStart: 'one', updatedAt: 1 }, reading: {}, comicOverrides: {}, seriesOverrides: {} });
    listings.set('/C', [{ id: 'id:here', name: 'Saga 001.cbz', path: '/C/Saga 001.cbz' }]);
    const legacy = { version: 1, comics: { 'hash-id:here': { v: 1, info: null, scannedAt: 5, customCover: 9, customCoverAt: 9 } }, cv: { '91': { id: 91, name: 'Saga', fetchedAt: 3, issues: [] } } };
    remote.set('/Apps/Longbox/metadata.json', { body: JSON.stringify(legacy), rev: 4 });
    const useStore = await freshStore();
    await useStore.getState().boot();
    await vi.waitFor(() => expect(useStore.getState().meta.comics['hash-id:here']?.customCover).toBe(9));
    expect(useStore.getState().meta.legacyRev).toBe('4');
    await useStore.getState().flush();
    const saved = uploadedMeta();
    expect(saved.comics['hash-id:here']).toMatchObject({ customCover: 9 });
    expect(saved.cv['91']).toBeDefined();
    expect(uploads.some((u) => u.path === '/Apps/Longbox/metadata.json')).toBe(false);
    await useStore.getState().saveNow();

    // The next visit: 1.5's file hasn't changed, so it isn't downloaded again.
    const downloadsBefore = remote.get('/Apps/Longbox/metadata.json')!.rev;
    const again = await freshStore();
    let legacyDownloads = 0;
    const api = await import('../lib/dropbox/api');
    const download = api.dropbox.download.bind(api.dropbox);
    api.dropbox.download = (async (path: string, ...rest: unknown[]) => {
      if (path === '/Apps/Longbox/metadata.json') legacyDownloads++;
      return (download as (p: string, ...r: unknown[]) => unknown)(path, ...rest);
    }) as typeof api.dropbox.download;
    await again.getState().boot();
    await vi.waitFor(() => expect(again.getState().scan.running).toBe(false));
    expect(again.getState().meta.comics['hash-id:here']?.customCover).toBe(9);
    expect(legacyDownloads).toBe(0);
    expect(remote.get('/Apps/Longbox/metadata.json')!.rev).toBe(downloadsBefore);
  });
});

describe('notes and marginalia', () => {
  it('saves a new note to its part in Dropbox and keeps it on the device', async () => {
    cachedLibrary('dbid:B', 'b@example.com');
    const useStore = await freshStore();
    await useStore.getState().boot();
    const id = useStore.getState().addAnnotation({ kind: 'issue', key: 'saga||#1', f: 'id:a1' }, 'The splash page *frames* the whole run.', ['Framing'], 'Saga #1');
    await useStore.getState().saveNow();
    const part = uploaded(`/Apps/Longbox/annotations/notes-${id[0]}.json`);
    expect(part?.notes[id]).toMatchObject({ text: 'The splash page *frames* the whole run.', tags: ['framing'], label: 'Saga #1' });
    expect((idb.get('annotations') as { notes: Record<string, unknown> }).notes[id]).toBeTruthy();
    // Only the part holding the note is written.
    expect(uploads.filter((u) => u.path.startsWith('/Apps/Longbox/annotations/'))).toHaveLength(1);
  });

  it('brings in notes written on another device', async () => {
    cachedLibrary('dbid:B', 'b@example.com');
    const path = '/Apps/Longbox/annotations/notes-a.json';
    remote.set(path, { body: JSON.stringify({ version: 1, notes: { a1b2: { anchor: { kind: 'series', key: 'saga||' }, text: 'From the laptop', createdAt: 1, updatedAt: 1 } } }), rev: 1 });
    listings.set('/Apps/Longbox/annotations', [{ id: 'id:n', name: 'notes-a.json', path }]);
    const useStore = await freshStore();
    await useStore.getState().boot();
    await useStore.getState().flush();
    expect(useStore.getState().annotations.notes.a1b2?.text).toBe('From the laptop');
    // Nothing new to send back.
    expect(uploads.filter((u) => u.path.startsWith('/Apps/Longbox/annotations/'))).toHaveLength(0);
  });

  it('deleting keeps a tombstone that syncs, and Undo brings the note back', async () => {
    cachedLibrary('dbid:B', 'b@example.com');
    const useStore = await freshStore();
    await useStore.getState().boot();
    const id = useStore.getState().addAnnotation({ kind: 'series', key: 'saga||' }, 'Temporary');
    useStore.getState().deleteAnnotation(id);
    await useStore.getState().saveNow();
    expect(uploaded(`/Apps/Longbox/annotations/notes-${id[0]}.json`)?.notes[id].deleted).toBe(true);
    useStore.getState().restoreAnnotation(id);
    expect(useStore.getState().annotations.notes[id].deleted).toBeUndefined();
    expect(useStore.getState().annotations.notes[id].text).toBe('Temporary');
  });

  it('sends the image of a box to Dropbox, by the note’s id', async () => {
    cachedLibrary('dbid:B', 'b@example.com');
    const useStore = await freshStore();
    await useStore.getState().boot();
    const { saveCrop, flushCrops } = await import('../lib/annotationImages');
    await saveCrop('0abc', 7, new Blob(['jpeg']));
    await flushCrops();
    expect(uploads.some((u) => u.path === '/Apps/Longbox/annotation-images/0abc.jpg')).toBe(true);
    expect(idb.get('pendingCrops')).toEqual([]);
  });

  it('keeps an issue’s printed page numbering when its details go back to the file’s', async () => {
    cachedLibrary('dbid:B', 'b@example.com');
    const useStore = await freshStore();
    await useStore.getState().boot();
    useStore.getState().setComicOverride('id:a1', { pageOne: 2, title: 'Chapter One' });
    useStore.getState().setComicOverride('id:a1', null);
    expect(useStore.getState().state.comicOverrides['id:a1']).toMatchObject({ pageOne: 2 });
    expect(useStore.getState().state.comicOverrides['id:a1'].title).toBeUndefined();
  });

  it('are cleared from the device on Disconnect', async () => {
    cachedLibrary('dbid:B', 'b@example.com');
    const useStore = await freshStore();
    await useStore.getState().boot();
    useStore.getState().addAnnotation({ kind: 'series', key: 'saga||' }, 'Private');
    noteCrops.set('0abc', { at: 1, blob: new Blob(['jpeg']) });
    idb.set('pendingCrops', ['0abc']);
    await useStore.getState().saveNow();
    expect(await useStore.getState().signOut()).toBe('done');
    expect(idb.has('annotations')).toBe(false);
    expect(Object.keys(useStore.getState().annotations.notes)).toHaveLength(0);
    expect(noteCrops.size).toBe(0);
    expect(idb.has('pendingCrops')).toBe(false);
  });
});
