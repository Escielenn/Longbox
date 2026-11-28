/** Backups (F10): what goes in, reading one back, and restoring by merging or by replacing everything. */
import { describe, expect, it } from 'vitest';
import { BackupError, decodeBackup, encodeBackup, makeBackup, restoreBackup, summarizeBackup, type Kept } from './backup';
import { mergeCollection, mergeLists, mergeMeta, mergeState } from './merge';
import { emptyAnnotations, emptyCollection, emptyLists, emptyMeta, emptyState, type ReadingList } from './types';

const T0 = 1_000_000;

function list(name: string, ids: string[], at = T0): ReadingList {
  return {
    name,
    items: ids.map((id, i) => ({ id, series: 'Saga', number: String(i + 1), pos: i, at })),
    createdAt: at,
    updatedAt: at,
    nameAt: at,
  };
}

/** A library as it stood when the backup was made. */
function then(): Kept {
  const state = emptyState();
  state.settings = { roots: ['/Comics'], gapStart: 'one', comicvineKey: 'k'.repeat(40), updatedAt: T0, changedAt: { roots: T0, gapStart: T0, comicvineKey: T0 } };
  state.reading = { 'id:1': { read: true, page: 20, pages: 21, updatedAt: T0, readAt: T0 }, 'id:2': { read: false, page: 4, pages: 21, updatedAt: T0 } };
  state.comicOverrides = { 'id:1': { title: 'Chapter One', updatedAt: T0 } };
  state.seriesOverrides = { saga: { ranges: '1-54', updatedAt: T0 } };
  const collection = emptyCollection();
  collection.notes = { 'saga#1': { rating: 5, updatedAt: T0 }, 'saga#3': { print: true, updatedAt: T0 } };
  collection.bookmarks = { 'id:1@3': { f: 'id:1', page: 3, createdAt: T0, updatedAt: T0 } };
  const lists = emptyLists();
  lists.lists = { L1: list('Favourites', ['a', 'b']) };
  lists.orders = { 'arc:9': { keys: ['x', 'y'], updatedAt: T0 } };
  const meta = emptyMeta();
  meta.comics = { h1: { v: 1, info: null, scannedAt: T0, customCover: T0, customCoverAt: T0 }, h2: { v: 1, info: null, scannedAt: T0 } };
  meta.arcs = { '9': { id: 9, name: 'Secret Wars', publisher: null, deck: null, description: '', image: null, url: null, issues: [], fetchedAt: T0, updatedAt: T0 } };
  const annotations = emptyAnnotations();
  annotations.notes = { a1: { anchor: { kind: 'issue', key: 'saga#1', f: 'id:1' }, text: 'Opening splash', createdAt: T0, updatedAt: T0 } };
  return { state, collection, lists, annotations, meta };
}

describe('making a backup (F10)', () => {
  it('keeps everything you made, and never the ComicVine key', () => {
    const b = makeBackup(then(), '1.6.0', T0 + 5);
    expect(b.state.settings.comicvineKey).toBeUndefined();
    expect(b.state.settings.changedAt?.comicvineKey).toBeUndefined();
    expect(JSON.stringify(b)).not.toContain('k'.repeat(40));
    expect(b.meta.covers).toEqual({ h1: { customCover: T0, customCoverAt: T0 } });
    expect(b.meta.arcs['9']).toBeDefined();
    expect(summarizeBackup(b)).toMatchObject({ read: 1, started: 1, ratings: 1, print: 1, bookmarks: 1, lists: 1, listIssues: 2, orders: 1, corrections: 2, storylines: 1, covers: 1 });
  });

  it('reads back what it wrote, compressed or not', async () => {
    const b = makeBackup(then(), '1.6.0', T0 + 5);
    const file = await encodeBackup(b);
    const bytes = new Uint8Array(await file.arrayBuffer());
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
    expect(await decodeBackup(bytes)).toEqual(b);
    expect(await decodeBackup(new TextEncoder().encode(JSON.stringify(b)))).toEqual(b);
  });

  it('says plainly when a file isn’t a backup it can use', async () => {
    const enc = (x: unknown) => new TextEncoder().encode(typeof x === 'string' ? x : JSON.stringify(x));
    await expect(decodeBackup(enc('not json'))).rejects.toThrow(BackupError);
    await expect(decodeBackup(enc({ hello: 1 }))).rejects.toThrow('This isn’t a Longbox backup.');
    const b = makeBackup(then(), '1.6.0');
    await expect(decodeBackup(enc({ ...b, version: 99 }))).rejects.toThrow(/newer Longbox/);
    await expect(decodeBackup(enc({ ...b, lists: null }))).rejects.toThrow(/missing parts/);
    await expect(decodeBackup(new Uint8Array([0x1f, 0x8b, 1, 2, 3]))).rejects.toThrow(/damaged/);
  });
});

describe('restoring a backup (F10)', () => {
  /** The library since: changes made after the backup, on this device. */
  function since(): Kept {
    const k = structuredClone(then());
    k.state.reading['id:1'] = { read: false, page: 0, pages: 21, updatedAt: T0 + 100 };
    k.state.reading['id:3'] = { read: true, page: 9, pages: 10, updatedAt: T0 + 100, readAt: T0 + 100 };
    k.state.comicOverrides['id:3'] = { title: 'Added later', updatedAt: T0 + 100 };
    k.collection.notes['saga#1'] = { rating: 2, updatedAt: T0 + 100 };
    k.collection.notes['saga#7'] = { rating: 4, updatedAt: T0 + 100 };
    k.collection.bookmarks['id:3@1'] = { f: 'id:3', page: 1, createdAt: T0 + 100, updatedAt: T0 + 100 };
    k.lists.lists.L1 = { ...k.lists.lists.L1, items: [...k.lists.lists.L1.items, { id: 'c', series: 'Saga', number: '9', pos: 2, at: T0 + 100 }], updatedAt: T0 + 100 };
    k.lists.lists.L2 = list('After the backup', ['z'], T0 + 100);
    k.lists.orders['arc:10'] = { keys: ['q'], updatedAt: T0 + 100 };
    k.meta.comics.h2 = { ...k.meta.comics.h2, customCover: T0 + 100, customCoverAt: T0 + 100 };
    k.state.settings = { ...k.state.settings, comicvineKey: 'n'.repeat(40), roots: ['/Other'], changedAt: { ...k.state.settings.changedAt, roots: T0 + 100, comicvineKey: T0 + 100 } };
    return k;
  }

  it('merging keeps the newer change of each thing, and adds what only the backup has', () => {
    const b = makeBackup(then(), '1.6.0');
    const now = since();
    delete now.state.reading['id:2'];
    const r = restoreBackup(now, b, 'merge');
    expect(r.state.reading['id:1'].read).toBe(false); // changed since: stays
    expect(r.state.reading['id:2']).toBeDefined(); // only in the backup: comes back
    expect(r.collection.notes['saga#1'].rating).toBe(2);
    expect(r.lists.lists.L2).toBeDefined();
    expect(r.state.settings.comicvineKey).toBe('n'.repeat(40));
    expect(r.state.settings.roots).toEqual(['/Other']);
  });

  it('replacing makes it exactly the backup, keeping this device’s folders and key', () => {
    const b = makeBackup(then(), '1.6.0');
    const r = restoreBackup(since(), b, 'replace', T0 + 1000);
    expect(r.state.reading['id:1']).toMatchObject({ read: true, page: 20 });
    expect(r.state.reading['id:3']).toBeUndefined();
    expect(r.state.pruned?.['id:3']).toBe(T0 + 1000);
    expect(r.state.comicOverrides['id:1'].title).toBe('Chapter One');
    expect(r.collection.notes['saga#1'].rating).toBe(5);
    expect(r.collection.notes['saga#7']).toEqual({ updatedAt: T0 + 1001 });
    expect(r.collection.bookmarks['id:3@1'].deleted).toBe(true);
    expect(r.lists.lists.L2.deleted).toBe(true);
    expect(r.lists.lists.L1.removed).toEqual({ c: T0 + 1001 });
    expect(r.lists.orders['arc:10']).toEqual({ keys: [], updatedAt: T0 + 1001 });
    expect(r.meta.comics.h1.customCover).toBe(T0);
    expect(r.meta.comics.h2.customCover).toBeUndefined();
    expect(r.state.settings.comicvineKey).toBe('n'.repeat(40));
    expect(r.state.settings.roots).toEqual(['/Other']);
  });

  it('a replacement wins when it meets another device’s copy from before it', () => {
    const b = makeBackup(then(), '1.6.0');
    const other = since(); // another device still holds everything changed since the backup
    const r = restoreBackup(since(), b, 'replace', T0 + 1000);
    for (const [mine, theirs] of [
      [r, other],
      [other, r],
    ] as const) {
      const state = mergeState(mine.state, theirs.state);
      expect(state.reading['id:1']).toMatchObject({ read: true, page: 20 });
      expect(state.reading['id:3']).toBeUndefined();
      expect(state.comicOverrides['id:3']).toBeUndefined();
      const collection = mergeCollection(mine.collection, theirs.collection);
      expect(collection.notes['saga#1'].rating).toBe(5);
      expect(collection.notes['saga#7'].rating).toBeUndefined();
      expect(collection.bookmarks['id:3@1'].deleted).toBe(true);
      const lists = mergeLists(mine.lists, theirs.lists);
      expect(lists.lists.L2.deleted).toBe(true);
      expect(lists.lists.L1.items.map((i) => i.id)).toEqual(['a', 'b']);
      expect(lists.orders['arc:10'].keys).toEqual([]);
      const meta = mergeMeta(mine.meta, theirs.meta);
      expect(meta.comics.h2.customCover).toBeUndefined();
      expect(meta.comics.h1.customCover).toBe(T0);
    }
  });

  it('keeps the day-by-day reading log whichever way it restores', () => {
    const old = then();
    old.state.days = { '2026-10-01': { phone: { pages: 30, finished: 1 } } };
    const b = makeBackup(old, '1.6.0');
    const now = since();
    now.state.days = { '2026-10-01': { phone: { pages: 12, finished: 0 } }, '2026-10-02': { laptop: { pages: 8, finished: 0 } } };
    for (const mode of ['merge', 'replace'] as const) {
      expect(restoreBackup(now, b, mode, T0 + 1000).state.days).toEqual({ '2026-10-01': { phone: { pages: 30, finished: 1 } }, '2026-10-02': { laptop: { pages: 8, finished: 0 } } });
    }
  });

  it('replacing brings back storylines and lists the backup had, and takes off the rest', () => {
    const b = makeBackup(then(), '1.6.0');
    const now = since();
    now.lists.lists.L1 = { ...now.lists.lists.L1, deleted: true, deletedAt: T0 + 100 };
    now.meta.arcs = { '9': { ...now.meta.arcs!['9'], hidden: true, updatedAt: T0 + 100 }, '10': { ...now.meta.arcs!['9'], id: 10, updatedAt: T0 + 100 } };
    const r = restoreBackup(now, b, 'replace', T0 + 1000);
    expect(r.lists.lists.L1.deleted).toBeUndefined();
    expect(mergeLists(r.lists, now.lists).lists.L1.deleted).toBeUndefined();
    expect(r.meta.arcs?.['9'].hidden).toBeFalsy();
    expect(r.meta.arcs?.['10'].hidden).toBe(true);
  });
  it('carries your notes: merging adds them, replacing deletes the ones the backup lacks', () => {
    const b = makeBackup(then(), '1.7.0');
    expect(b.annotations?.notes.a1.text).toBe('Opening splash');
    expect(summarizeBackup(b).annotations).toBe(1);
    const now = then();
    now.annotations = { version: 1, notes: { z9: { anchor: { kind: 'series', key: 'saga' }, text: 'Written later', createdAt: T0 + 100, updatedAt: T0 + 100 } } };
    const merged = restoreBackup(now, b, 'merge');
    expect(Object.keys(merged.annotations.notes).sort()).toEqual(['a1', 'z9']);
    const replaced = restoreBackup(now, b, 'replace', T0 + 1000);
    expect(replaced.annotations.notes.a1.deleted).toBeUndefined();
    expect(replaced.annotations.notes.z9.deleted).toBe(true);
    // A backup from before Longbox had notes leaves them as they are.
    const old = { ...b };
    delete old.annotations;
    expect(restoreBackup(now, old, 'replace', T0 + 1000).annotations).toEqual(now.annotations);
  });
});
