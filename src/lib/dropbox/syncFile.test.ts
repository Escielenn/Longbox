import { beforeEach, describe, expect, it, vi } from 'vitest';

const files = new Map<string, { body: string; rev: number }>();
const uploads: string[] = [];
const downloads: string[] = [];

vi.mock('./api', () => {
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
  }
  return {
    DropboxError,
    dropbox: {
      download: async (path: string) => {
        downloads.push(path);
        const f = files.get(path);
        if (!f) throw new DropboxError('nf', 409, 'path/not_found/');
        return { bytes: new TextEncoder().encode(f.body), meta: { rev: String(f.rev) } };
      },
      getMetadata: async (path: string) => {
        const f = files.get(path);
        return f ? { '.tag': 'file', rev: String(f.rev) } : null;
      },
      upload: async (path: string, body: string, mode: 'add' | { rev: string }) => {
        const f = files.get(path);
        const want = mode === 'add' ? null : mode.rev;
        if ((f ? String(f.rev) : null) !== want) throw new DropboxError('conflict', 409, 'path/conflict/');
        uploads.push(path);
        const rev = (f?.rev ?? 0) + 1;
        files.set(path, { body, rev });
        return { rev: String(rev) };
      },
    },
  };
});

const { SyncedJsonFile, NewerVersionError } = await import('./syncFile');
const { isSyncedState, mergeState } = await import('../merge');
const { emptyState } = await import('../types');

describe('SyncedJsonFile sizes', () => {
  beforeEach(() => {
    files.clear();
    uploads.length = 0;
  });

  it('knows how big the Dropbox copy is after a download, a save and a look', async () => {
    const body = JSON.stringify(emptyState());
    files.set('/sz.json', { body, rev: 1 });
    const file = new SyncedJsonFile('/sz.json', isSyncedState);
    expect(file.size).toBeNull();
    await file.fetch();
    expect(file.size).toBe(body.length);
    const bigger = { ...emptyState(), reading: { 'id:a': { read: true, page: 0, pages: 1, updatedAt: 1 } } };
    await file.save(bigger, mergeState);
    expect(file.size).toBe(JSON.stringify(bigger).length);
    expect(await file.fetchIfChanged()).toBe('unchanged');
    expect(file.size).toBe(JSON.stringify(bigger).length);
    files.delete('/sz.json');
    await file.fetch();
    expect(file.size).toBeNull();
  });
});

describe('SyncedJsonFile and newer versions (D7)', () => {
  beforeEach(() => {
    files.clear();
    uploads.length = 0;
  });

  it('reads a newer version’s file but won’t save over it', async () => {
    files.set('/s.json', { body: JSON.stringify({ ...emptyState(), version: 2, extra: true }), rev: 1 });
    const file = new SyncedJsonFile('/s.json', isSyncedState);
    const remote = await file.fetch();
    expect(remote?.version).toBe(2);
    expect(file.newer).toBe(2);
    await expect(file.save(emptyState(), mergeState)).rejects.toBeInstanceOf(NewerVersionError);
    expect(uploads).toEqual([]);
  });

  it('won’t save over a newer version that appeared while saving', async () => {
    files.set('/s.json', { body: JSON.stringify(emptyState()), rev: 1 });
    const file = new SyncedJsonFile('/s.json', isSyncedState);
    await file.fetch();
    files.set('/s.json', { body: JSON.stringify({ ...emptyState(), version: 2 }), rev: 2 });
    await expect(file.save(emptyState(), mergeState)).rejects.toBeInstanceOf(NewerVersionError);
    expect(uploads).toEqual([]);
  });

  it('refuses even a newer file it can’t make sense of', async () => {
    files.set('/s.json', { body: JSON.stringify({ version: 7, totallyDifferent: [] }), rev: 1 });
    const file = new SyncedJsonFile('/s.json', isSyncedState);
    expect(await file.fetch()).toBeNull();
    await expect(file.save(emptyState(), mergeState)).rejects.toBeInstanceOf(NewerVersionError);
  });

  it('saves normally over its own version', async () => {
    files.set('/s.json', { body: JSON.stringify(emptyState()), rev: 1 });
    const file = new SyncedJsonFile('/s.json', isSyncedState);
    await file.fetch();
    await file.save(emptyState(), mergeState);
    expect(uploads).toEqual(['/s.json']);
  });
});

describe('coming back to the tab (P4)', () => {
  it('downloads a file again only when Dropbox has a newer revision', async () => {
    const { SyncedJsonFile } = await import('./syncFile');
    const path = '/Apps/Longbox/rev-check.json';
    files.set(path, { body: JSON.stringify({ version: 1, n: 1 }), rev: 4 });
    const f = new SyncedJsonFile<{ version: number; n: number }>(path, (x): x is { version: number; n: number } => typeof x === 'object' && x !== null);
    downloads.length = 0;
    expect(await f.fetch()).toEqual({ version: 1, n: 1 });
    expect(await f.fetchIfChanged()).toBe('unchanged');
    expect(downloads).toEqual([path]);
    files.set(path, { body: JSON.stringify({ version: 1, n: 2 }), rev: 5 });
    expect(await f.fetchIfChanged()).toEqual({ version: 1, n: 2 });
    expect(downloads).toEqual([path, path]);
  });

  it('doesn’t try to download a file that isn’t there yet until it is', async () => {
    const path = '/Apps/Longbox/not-yet.json';
    const f = new SyncedJsonFile<{ version: number; n: number }>(path, (x): x is { version: number; n: number } => typeof x === 'object' && x !== null);
    downloads.length = 0;
    expect(await f.fetch()).toBeNull();
    expect(await f.fetchIfChanged()).toBe('unchanged');
    expect(await f.fetchIfChanged()).toBe('unchanged');
    expect(downloads).toEqual([path]);
    files.set(path, { body: JSON.stringify({ version: 1, n: 1 }), rev: 1 });
    expect(await f.fetchIfChanged()).toEqual({ version: 1, n: 1 });
    expect(downloads).toEqual([path, path]);
  });
});
