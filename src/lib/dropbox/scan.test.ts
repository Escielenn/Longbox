import { describe, expect, it } from 'vitest';
import type { FileEntry } from '../types';
import { applyScan, normalizeRoots, tidyFiles } from './scan';

const f = (id: string, path: string, root = '/Comics'): FileEntry => ({
  id,
  path,
  pathLower: path.toLowerCase(),
  name: path.split('/').pop()!,
  size: 1,
  hash: id,
  modified: '',
  root,
});

describe('applyScan', () => {
  it('replaces a root wholesale on a full scan and leaves other roots alone', () => {
    const files = [f('a', '/Comics/A.cbz'), f('m', '/Manga/M.cbz', '/Manga')];
    const next = applyScan(files, { root: '/Comics', cursor: 'c', files: [f('b', '/Comics/B.cbz')] });
    expect(next.map((x) => x.id).sort()).toEqual(['b', 'm']);
  });

  it('removes deleted files and whole deleted folders', () => {
    const files = [f('a', '/Comics/Saga/A.cbz'), f('b', '/Comics/Saga/B.cbz'), f('c', '/Comics/C.cbz')];
    const next = applyScan(files, { root: '/Comics', cursor: 'c', removedPaths: ['/comics/saga'], added: [] });
    expect(next.map((x) => x.id)).toEqual(['c']);
  });

  it('updates renamed and replaced files', () => {
    const files = [f('a', '/Comics/A.cbz'), f('b', '/Comics/B.cbz')];
    const next = applyScan(files, {
      root: '/Comics',
      cursor: 'c',
      removedPaths: ['/comics/a.cbz'],
      added: [f('a', '/Comics/Renamed.cbz'), f('z', '/Comics/B.cbz')],
    });
    expect(next.map((x) => `${x.id}:${x.path}`).sort()).toEqual(['a:/Comics/Renamed.cbz', 'z:/Comics/B.cbz']);
  });
});

describe('normalizeRoots (D5)', () => {
  it('drops folders inside other chosen folders, and repeats', () => {
    expect(normalizeRoots(['/', '/Comics'])).toEqual(['/']);
    expect(normalizeRoots(['/Comics/Marvel', '/Comics', '/Manga'])).toEqual(['/Comics', '/Manga']);
    expect(normalizeRoots(['/Comics', '/comics', '/Comics/'])).toEqual(['/Comics']);
    expect(normalizeRoots([''])).toEqual(['/']);
  });

  it('keeps folders that only share the start of a name', () => {
    expect(normalizeRoots(['/Comics', '/Comics Extra'])).toEqual(['/Comics', '/Comics Extra']);
  });
});

describe('tidyFiles (D4, D5)', () => {
  it('keeps one entry per file, only under the folders being scanned', () => {
    const files = [f('a', '/Comics/A.cbz', '/'), f('a', '/Comics/A.cbz', '/Comics'), f('m', '/Manga/M.cbz', '/Manga')];
    expect(tidyFiles(files, ['/']).map((x) => `${x.id}@${x.root}`)).toEqual(['a@/', 'm@/']);
    expect(tidyFiles(files, ['/Comics']).map((x) => `${x.id}@${x.root}`)).toEqual(['a@/Comics']);
  });

  it('moves a file listed only under a folder inside another chosen folder to the outer one', () => {
    // Longbox 1.0 with ['/', '/Comics'] could file a newer comic under /Comics alone.
    const files = [f('x', '/Comics/X.cbz', '/'), f('x', '/Comics/X.cbz', '/Comics'), f('y', '/Comics/Y.cbz', '/Comics')];
    expect(tidyFiles(files, ['/']).map((x) => `${x.id}@${x.root}`)).toEqual(['x@/', 'y@/']);
  });

  it('hands back the same list when nothing changes', () => {
    const files = [f('a', '/Comics/A.cbz')];
    expect(tidyFiles(files, ['/Comics'])).toBe(files);
  });
});
