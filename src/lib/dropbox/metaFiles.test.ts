/** Metadata in parts (P4b): only changed parts are saved, only changed parts are fetched, and 1.5's metadata.json is read. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComicMeta, SyncedMeta } from '../types';

const files = new Map<string, { body: string; rev: number }>();
const uploads: string[] = [];
const downloads: string[] = [];
let nextRev = 100;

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
        return { bytes: new TextEncoder().encode(f.body), meta: { rev: String(f.rev), size: f.body.length } };
      },
      getMetadata: async (path: string) => {
        const f = files.get(path);
        return f ? { '.tag': 'file', rev: String(f.rev), size: f.body.length } : null;
      },
      listFolder: async (dir: string) => {
        const entries = [...files.entries()]
          .filter(([p]) => p.startsWith(`${dir}/`))
          .map(([p, f]) => ({ '.tag': 'file', name: p.slice(dir.length + 1), rev: String(f.rev) }));
        if (!entries.length) throw new DropboxError('nf', 409, 'path/not_found/');
        return { entries, cursor: '' };
      },
      upload: async (path: string, body: string, mode: 'add' | { rev: string }) => {
        const f = files.get(path);
        const want = mode === 'add' ? null : mode.rev;
        if ((f ? String(f.rev) : null) !== want) throw new DropboxError('conflict', 409, 'path/conflict/');
        uploads.push(path);
        const rev = ++nextRev;
        files.set(path, { body, rev });
        return { rev: String(rev), size: body.length };
      },
    },
  };
});

const { MetaFiles, joinMeta, partOf, splitMeta } = await import('./metaFiles');
const { emptyMeta } = await import('../types');

const DIR = '/Apps/Longbox/metadata';
const rec = (scannedAt: number, extra: Partial<ComicMeta> = {}): ComicMeta => ({ v: 1, info: null, pages: 20, scannedAt, ...extra });
const meta = (comics: Record<string, ComicMeta>, extra: Partial<SyncedMeta> = {}): SyncedMeta => ({ ...emptyMeta(), comics, ...extra });
const fresh = () => new MetaFiles(DIR, '/Apps/Longbox/metadata.json');

beforeEach(() => {
  files.clear();
  uploads.length = 0;
  downloads.length = 0;
});

describe('splitting the metadata into parts (P4b)', () => {
  it('files each comic by the first character of its content hash, and puts them back together', () => {
    expect(partOf('a1b2')).toBe('a');
    expect(partOf('F00d')).toBe('f');
    expect(partOf('hash-id:x')).toMatch(/^[0-9a-f]$/);
    const m = meta({ a1: rec(1), a2: rec(2), '7f': rec(3) }, { pruned: { a9: 5 }, cv: { '91': { id: 91 } as never }, arcs: {}, cvIssues: {} });
    const parts = splitMeta(m);
    expect(Object.keys(parts.comics.a.comics)).toEqual(['a1', 'a2']);
    expect(parts.comics.a.pruned).toEqual({ a9: 5 });
    expect(Object.keys(parts.comics['7'].comics)).toEqual(['7f']);
    expect(parts.comicvine.cv).toHaveProperty('91');
    const back = joinMeta(Object.values(parts.comics), parts.comicvine);
    expect(back.comics).toEqual(m.comics);
    expect(back.pruned).toEqual({ a9: 5 });
    expect(back.cv).toEqual(m.cv);
  });
});

describe('saving and fetching parts (P4b)', () => {
  it('saves only the parts with something new, and nothing when nothing changed', async () => {
    const mf = fresh();
    await mf.fetch();
    await mf.save(meta({ a1: rec(1), b1: rec(1) }));
    expect(uploads.sort()).toEqual([`${DIR}/comics-a.json`, `${DIR}/comics-b.json`]);
    uploads.length = 0;
    await mf.save(meta({ a1: rec(1), b1: rec(1) }));
    expect(uploads).toEqual([]);
    await mf.save(meta({ a1: rec(1), b1: rec(5) }));
    expect(uploads).toEqual([`${DIR}/comics-b.json`]);
    uploads.length = 0;
    await mf.save(meta({ a1: rec(1), b1: rec(5) }, { cv: { '91': { id: 91, fetchedAt: 1 } as never } }));
    expect(uploads).toEqual([`${DIR}/comicvine.json`]);
    expect(mf.size).toBeGreaterThan(0);
    expect(mf.largest).toBeLessThanOrEqual(mf.size!);
  });

  it('merges a part another device saved meanwhile', async () => {
    const here = fresh();
    const there = fresh();
    await here.fetch();
    await there.fetch();
    await there.save(meta({ a1: rec(1) }));
    const written = await here.save(meta({ a2: rec(2) }));
    expect(Object.keys(written.comics).sort()).toEqual(['a1', 'a2']);
    expect(Object.keys(JSON.parse(files.get(`${DIR}/comics-a.json`)!.body).comics).sort()).toEqual(['a1', 'a2']);
  });

  it('fetches only the parts that changed when coming back, and says when none did', async () => {
    const there = fresh();
    await there.fetch();
    await there.save(meta({ a1: rec(1), b1: rec(1) }));
    const here = fresh();
    const first = await here.fetch();
    expect(Object.keys(first === 'unchanged' ? {} : first.comics).sort()).toEqual(['a1', 'b1']);
    downloads.length = 0;
    expect(await here.fetch(true)).toBe('unchanged');
    expect(downloads).toEqual([]);
    await there.save(meta({ a1: rec(1), b1: rec(9) }));
    const again = await here.fetch(true);
    expect(downloads).toEqual([`${DIR}/comics-b.json`]);
    expect(again !== 'unchanged' && again.comics.b1.scannedAt).toBe(9);
    expect(again !== 'unchanged' && again.comics.a1).toBeDefined();
  });

  it('reads Longbox 1.5’s metadata.json once per change, and never writes it', async () => {
    files.set('/Apps/Longbox/metadata.json', { body: JSON.stringify(meta({ c1: rec(1) })), rev: 7 });
    const mf = fresh();
    const legacy = await mf.fetchLegacy(undefined);
    expect(legacy !== 'unchanged' && legacy?.meta.comics.c1).toBeDefined();
    expect(legacy !== 'unchanged' && legacy?.rev).toBe('7');
    downloads.length = 0;
    expect(await mf.fetchLegacy('7')).toBe('unchanged');
    expect(downloads).toEqual([]);
    files.delete('/Apps/Longbox/metadata.json');
    expect(await mf.fetchLegacy('7')).toBeNull();
    await mf.save(meta({ c1: rec(1) }));
    expect(uploads).toEqual([`${DIR}/comics-c.json`]);
  });

  it('won’t save over a part a newer Longbox wrote', async () => {
    files.set(`${DIR}/comics-a.json`, { body: JSON.stringify({ version: 9, comics: {} }), rev: 3 });
    const mf = fresh();
    await mf.fetch();
    expect(mf.newer).toBe(9);
    await expect(mf.save(meta({ b1: rec(1) }))).rejects.toThrow(/updated on another device/);
    expect(uploads).toEqual([]);
  });
});
