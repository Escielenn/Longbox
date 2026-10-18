import { describe, expect, it } from 'vitest';
import { computeRun } from './gaps';
import { bookmarkKey, buildLibrary, noteKey, relinkBookmarks, type LibraryInput } from './library';
import { collectionHasNews, mergeCollection, mergeState } from './merge';
import { emptyCollection, emptyState, type Bookmark, type FileEntry, type SyncedState } from './types';

function file(path: string, id = `id:${path}`): FileEntry {
  return { id, path, pathLower: path.toLowerCase(), name: path.split('/').pop()!, size: 1000, hash: `hash:${path}`, modified: '2026-01-01T00:00:00Z', root: '/Comics' };
}

function lib(files: FileEntry[], extra: Partial<LibraryInput> = {}) {
  return buildLibrary({ files, meta: {}, reading: {}, comicOverrides: {}, seriesOverrides: {}, cv: {}, gapStart: 'one', ...extra });
}

const SAGA = [file('/Comics/Saga (2012)/Saga 001 (2012).cbz'), file('/Comics/Saga (2012)/Saga 002 (2012).cbz'), file('/Comics/Saga (2012)/Saga 005 (2012).cbz')];

describe('runs with print copies', () => {
  it('marks missing issues you own in print and keeps them apart from the true wants', () => {
    const run = computeRun(
      [
        { number: '1', value: 1, status: 'read' },
        { number: '4', value: 4, status: 'unread' },
      ],
      { startFrom: 'one', printed: new Set(['2']) },
    );
    expect(run.cells.map((c) => c.status)).toEqual(['read', 'print', 'missing', 'unread']);
    expect(run.missing.map((c) => c.label)).toEqual(['2', '3']);
    expect(run.printOnly.map((c) => c.label)).toEqual(['2']);
    expect(run.wanted.map((c) => c.label)).toEqual(['3']);
    expect(run.ownedInRun).toBe(2);
  });

  it('stretches an automatic run to the print copies you own', () => {
    const run = computeRun([{ number: '1', value: 1, status: 'read' }], { startFrom: 'one', printed: new Set(['3', '1A']) });
    expect(run.cells.map((c) => c.label)).toEqual(['1', '2', '3']);
    expect(run.printOnly.map((c) => c.label)).toEqual(['3']);
  });
});

describe('issue notes in the library', () => {
  it('files ratings, print copies and outside reads by series and issue number', () => {
    const base = lib(SAGA);
    const series = base.series[0];
    const notes = {
      [noteKey(series.key, '1')]: { rating: 5, print: true, updatedAt: 10 },
      [noteKey(series.key, '2')]: { read: true, updatedAt: 10 },
      [noteKey(series.key, '3')]: { print: true, read: true, rating: 4, updatedAt: 10 },
    };
    const l = lib(SAGA, { notes });
    const s = l.series[0];
    const [one, two, five] = s.comics;
    expect(one.rating).toBe(5);
    expect(one.print).toBe(true);
    expect(one.noteKey).toBe(noteKey(s.key, '1'));
    expect(two.status).toBe('read');
    expect(five.status).toBe('unread');
    expect(s.run.cells.map((c) => c.status)).toEqual(['unread', 'read', 'print', 'missing', 'unread']);
    expect(s.notes.get('3')?.rating).toBe(4);
    expect(s.printCount).toBe(2);
    expect(s.rating).toEqual({ average: 4.5, count: 2 });
    expect(s.nextUp?.number).toBe('5');
  });

  it('keeps a note with its file when the series is renamed', () => {
    const before = lib(SAGA);
    const s = before.series[0];
    const notes = { [noteKey(s.key, '2')]: { rating: 3, f: SAGA[1].id, updatedAt: 10 } };
    const after = lib(SAGA, { notes, comicOverrides: { [SAGA[1].id]: { series: 'Saga Deluxe', updatedAt: 5 } } });
    const moved = after.byId.get(SAGA[1].id)!;
    expect(moved.seriesKey).not.toBe(s.key);
    expect(moved.rating).toBe(3);
  });

  it('prefers the newer of two notes about the same comic', () => {
    const s = lib(SAGA).series[0];
    const notes = {
      [noteKey(s.key, '1')]: { rating: 2, updatedAt: 5 },
      [noteKey('saga deluxe||', '1')]: { rating: 4, f: SAGA[0].id, updatedAt: 9 },
    };
    expect(lib(SAGA, { notes }).byId.get(SAGA[0].id)!.rating).toBe(4);
  });
});

describe('bookmarks', () => {
  const mark = (f: FileEntry, page: number, at: number, extra: Partial<Bookmark> = {}): [string, Bookmark] => [
    bookmarkKey(f.id, page),
    { f: f.id, page, createdAt: at, updatedAt: at, h: f.hash, p: f.path, ...extra },
  ];

  it('attaches live bookmarks to their comic and lists the newest first', () => {
    const bookmarks = Object.fromEntries([mark(SAGA[0], 9, 3), mark(SAGA[0], 2, 1), mark(SAGA[2], 4, 5), mark(SAGA[1], 1, 9, { deleted: true })]);
    const l = lib(SAGA, { bookmarks });
    expect(l.byId.get(SAGA[0].id)!.bookmarks.map((b) => b.page)).toEqual([2, 9]);
    expect(l.byId.get(SAGA[1].id)!.bookmarks).toEqual([]);
    expect(l.bookmarks.map((b) => [b.comic.number, b.bookmark.page])).toEqual([
      ['5', 4],
      ['1', 9],
      ['1', 2],
    ]);
  });

  it('follows a file that was uploaded again under a new id', () => {
    const [key, b] = mark(SAGA[0], 7, 1);
    const reuploaded = { ...SAGA[0], id: 'id:new' };
    const patch = relinkBookmarks([reuploaded, SAGA[1]], { [key]: b })!;
    expect(Object.keys(patch)).toEqual([bookmarkKey('id:new', 7)]);
    expect(patch[bookmarkKey('id:new', 7)].f).toBe('id:new');
    expect(relinkBookmarks(SAGA, { [key]: b })).toBeNull();
  });
});

describe('syncing the collection', () => {
  it('merges notes and bookmarks per record, and removals win when they are newer', () => {
    const a = emptyCollection();
    const b = emptyCollection();
    a.notes['saga||#1'] = { rating: 5, updatedAt: 10 };
    b.notes['saga||#1'] = { rating: 3, updatedAt: 5 };
    b.notes['saga||#2'] = { print: true, updatedAt: 7 };
    a.bookmarks['x@3'] = { f: 'x', page: 3, createdAt: 1, updatedAt: 1 };
    b.bookmarks['x@3'] = { f: 'x', page: 3, createdAt: 1, updatedAt: 4, deleted: true };
    const m = mergeCollection(a, b);
    expect(m.notes['saga||#1'].rating).toBe(5);
    expect(m.notes['saga||#2'].print).toBe(true);
    expect(m.bookmarks['x@3'].deleted).toBe(true);
    expect(collectionHasNews(m, b)).toBe(true);
    expect(collectionHasNews(b, m)).toBe(false);
    expect(collectionHasNews(emptyCollection(), null)).toBe(false);
  });

  it('keeps fields from newer versions of the state file', () => {
    const remote = { ...emptyState(), futureThing: { keep: true } } as SyncedState & { futureThing: unknown };
    const merged = mergeState(emptyState(), remote) as SyncedState & { futureThing?: unknown };
    expect(merged.futureThing).toEqual({ keep: true });
  });
});
