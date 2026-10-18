import { describe, expect, it } from 'vitest';
import type { FileEntry } from '../types';
import { applyScan } from './scan';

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
