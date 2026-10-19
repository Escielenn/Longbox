import { describe, expect, it } from 'vitest';
import { buildLibrary, type LibraryInput } from './library';
import { searchLibrary } from './search';
import type { FileEntry } from './types';

function file(path: string, root = '/Comics'): FileEntry {
  return {
    id: `id:${path}`,
    path,
    pathLower: path.toLowerCase(),
    name: path.split('/').pop()!,
    size: 1000,
    hash: `hash:${path}`,
    modified: '2026-01-01T00:00:00Z',
    root,
  };
}

function lib(files: FileEntry[], extra: Partial<LibraryInput> = {}) {
  return buildLibrary({ files, meta: {}, reading: {}, comicOverrides: {}, seriesOverrides: {}, cv: {}, gapStart: 'one', ...extra });
}

const saga = [1, 2].map((n) => file(`/Comics/Image/Saga (2012)/Saga 00${n} (2012).cbz`));
const hellboy = file('/Comics/Dark Horse/Hellboy (1994)/Hellboy 001 (1994).cbz');

describe('search, kept up to date as the library changes', () => {
  it('finds a comic added after the first search, and stops finding one that went', () => {
    const first = lib(saga);
    expect(searchLibrary(first, 'saga').series).toHaveLength(1);
    expect(searchLibrary(first, 'hellboy').series).toEqual([]);

    const added = lib([...saga, hellboy]);
    expect(searchLibrary(added, 'hellboy').series).toHaveLength(1);
    expect(searchLibrary(added, 'saga').comics).toHaveLength(2);

    const removed = lib([saga[0], hellboy]);
    expect(searchLibrary(removed, 'saga').comics).toEqual([saga[0].id]);
    expect(searchLibrary(removed, 'hellboy').comics).toEqual([hellboy.id]);
  });

  it('picks up a corrected title without a rebuild', () => {
    const before = lib(saga);
    expect(searchLibrary(before, 'prologue').comics).toEqual([]);
    const after = lib(saga, { comicOverrides: { [saga[0].id]: { title: 'Prologue', updatedAt: 5 } } });
    expect(searchLibrary(after, 'prologue').comics).toEqual([saga[0].id]);
    // And forgets the old one when the correction is undone.
    expect(searchLibrary(lib(saga), 'prologue').comics).toEqual([]);
  });

  it('a change that touches nothing searched leaves results as they were', () => {
    const before = lib(saga);
    const hits = searchLibrary(before, 'saga 2');
    const rated = lib(saga, { reading: { [saga[1].id]: { page: 3, pages: 20, read: false, updatedAt: 9 } } });
    expect(searchLibrary(rated, 'saga 2')).toEqual(hits);
  });
});
