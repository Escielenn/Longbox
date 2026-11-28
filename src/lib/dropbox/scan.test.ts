import { describe, expect, it } from 'vitest';
import type { FileEntry } from '../types';
import { applyScan, normalizeRoots, tidyFiles } from './scan';
import { fileAddedAt } from '../library/shared';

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

describe('applyScan date added', () => {
  const at = (file: FileEntry, modified: string, added?: string): FileEntry => ({ ...file, modified, ...(added ? { added } : {}) });

  it('stamps new files with when they were saved to Dropbox', () => {
    const next = applyScan([], { root: '/Comics', cursor: 'c', added: [at(f('a', '/Comics/A.cbz'), '2026-03-01T00:00:00Z')] });
    expect(next[0].added).toBe('2026-03-01T00:00:00Z');
  });

  it('keeps the first date when a known file is rewritten or moved', () => {
    const files = [at(f('a', '/Comics/A.cbz'), '2026-05-01T00:00:00Z', '2025-01-01T00:00:00Z'), at(f('b', '/Comics/B.cbz'), '2025-06-01T00:00:00Z')];
    const next = applyScan(files, {
      root: '/Comics',
      cursor: 'c',
      added: [at(f('a', '/Comics/Moved/A.cbz'), '2026-11-27T00:00:00Z'), at(f('b', '/Comics/B.cbz'), '2026-11-27T00:00:00Z')],
    });
    const byId = Object.fromEntries(next.map((x) => [x.id, x]));
    expect(byId.a.added).toBe('2025-01-01T00:00:00Z');
    // An entry from before dates were kept falls back to its old save date.
    expect(byId.b.added).toBe('2025-06-01T00:00:00Z');
    expect(byId.b.modified).toBe('2026-11-27T00:00:00Z');
  });

  it('keeps dates through a full rescan too', () => {
    const files = [at(f('a', '/Comics/A.cbz'), '2026-05-01T00:00:00Z', '2025-01-01T00:00:00Z')];
    const next = applyScan(files, { root: '/Comics', cursor: 'c', files: [at(f('a', '/Comics/A.cbz'), '2026-11-27T00:00:00Z')] });
    expect(next[0].added).toBe('2025-01-01T00:00:00Z');
  });
});

describe('fileAddedAt', () => {
  it('prefers the first-seen date and falls back to the save date', () => {
    expect(fileAddedAt({ modified: '2026-01-02T00:00:00Z', added: '2025-01-01T00:00:00Z' })).toBe(Date.parse('2025-01-01T00:00:00Z'));
    expect(fileAddedAt({ modified: '2026-01-02T00:00:00Z' })).toBe(Date.parse('2026-01-02T00:00:00Z'));
    expect(fileAddedAt({ modified: '' })).toBe(0);
  });
});
