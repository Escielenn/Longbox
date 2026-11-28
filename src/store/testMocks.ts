/**
 * Stand-ins for IndexedDB and Dropbox shared by the store's sync tests. They
 * live on globalThis so a fresh page (vi.resetModules) sees the same device
 * and the same Dropbox.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
// Kept on globalThis so vi.resetModules() (a fresh page) shares the same stand-ins.
const g = globalThis as unknown as { __lbMocks?: Record<string, unknown> };
g.__lbMocks ??= {
  idb: new Map<string, unknown>(),
  remote: new Map<string, { body: string; rev: number }>(),
  uploads: [] as Array<{ path: string; body: string }>,
  account: { id: 'dbid:B', email: 'b@example.com', name: 'Account B' },
  tokens: { accountId: 'dbid:B' as string | null, signedIn: true },
  listings: new Map<string, Array<{ id: string; name: string; path: string; hash?: string }>>(),
  gates: new Map<string, Promise<void>>(),
  net: { offline: false },
};
const m = g.__lbMocks as any;
export const idb: Map<string, unknown> = m.idb;
export const remote: Map<string, { body: string; rev: number }> = m.remote;
export const uploads: Array<{ path: string; body: string }> = m.uploads;
export const account: { id: string; email: string; name: string } = m.account;
export const tokens: { accountId: string | null; signedIn: boolean } = m.tokens;
export const listings: Map<string, Array<{ id: string; name: string; path: string; hash?: string }>> = m.listings;
export const gates: Map<string, Promise<void>> = m.gates;
export const net: { offline: boolean } = m.net;

export function reset() {
  idb.clear();
  remote.clear();
  uploads.length = 0;
  listings.clear();
  gates.clear();
  account.id = 'dbid:B';
  account.email = 'b@example.com';
  tokens.accountId = 'dbid:B';
  tokens.signedIn = true;
  net.offline = false;
}

export const noteCrops = new Map<string, unknown>();

export const storageMock = () => ({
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
});

export function apiMock() {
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
  const offline = () => {
    if (net.offline) throw new TypeError('Failed to fetch');
  };
  const dropbox = {
    get signedIn() {
      return tokens.signedIn;
    },
    onSignedOut: null,
    get accountId() {
      return tokens.accountId;
    },
    setTokens: (t: unknown) => {
      tokens.signedIn = t != null;
    },
    accessToken: async () => 'token',
    account: async () => {
      offline();
      return { account_id: account.id, name: { display_name: account.name }, email: account.email };
    },
    download: async (path: string) => {
      await gates.get(path);
      offline();
      const f = remote.get(path);
      if (!f) throw new DropboxError('nf', 409, 'path/not_found/');
      return { bytes: new TextEncoder().encode(f.body), meta: { rev: String(f.rev) } };
    },
    getMetadata: async () => null,
    upload: async (path: string, body: string, mode: 'add' | 'overwrite' | { rev: string }) => {
      offline();
      const f = remote.get(path);
      if (mode !== 'overwrite' && (f ? String(f.rev) : null) !== (mode === 'add' ? null : mode.rev)) throw new DropboxError('conflict', 409, 'path/conflict/');
      const rev = (f?.rev ?? 0) + 1;
      remote.set(path, { body, rev });
      uploads.push({ path, body });
      return { rev: String(rev) };
    },
    listFolder: async (root: string) => {
      await gates.get(root);
      offline();
      return { entries: (listings.get(root) ?? []).map((e) => entry(root, e)), cursor: `cursor-${root}` };
    },
    listFolderContinue: async () => ({ entries: [], cursor: 'c' }),
    thumbnailBatch: async () => [],
  };
  return { DropboxError, dropbox };
}
