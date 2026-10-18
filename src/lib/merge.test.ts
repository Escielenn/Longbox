import { describe, expect, it } from 'vitest';
import { mergeMeta, mergeState, metaHasNews, stateHasNews } from './merge';
import { emptyMeta, emptyState } from './types';

describe('mergeState', () => {
  it('keeps the newest record per comic from either device', () => {
    const a = emptyState();
    const b = emptyState();
    a.reading['id:1'] = { read: true, page: 20, pages: 21, updatedAt: 100 };
    b.reading['id:1'] = { read: false, page: 3, pages: 21, updatedAt: 50 };
    b.reading['id:2'] = { read: true, page: 10, pages: 11, updatedAt: 70 };
    a.seriesOverrides['saga||'] = { ranges: '1-54', updatedAt: 5 };
    b.seriesOverrides['saga||'] = { ranges: '1-66', updatedAt: 9 };
    const m = mergeState(a, b);
    expect(m.reading['id:1'].read).toBe(true);
    expect(m.reading['id:2'].read).toBe(true);
    expect(m.seriesOverrides['saga||'].ranges).toBe('1-66');
  });

  it('takes settings from whichever side changed them last', () => {
    const a = emptyState();
    const b = emptyState();
    a.settings = { roots: ['/Comics'], gapStart: 'one', updatedAt: 10 };
    b.settings = { roots: ['/Comics', '/Manga'], gapStart: 'first-owned', updatedAt: 20 };
    expect(mergeState(a, b).settings.roots).toEqual(['/Comics', '/Manga']);
    expect(mergeState(b, a).settings.roots).toEqual(['/Comics', '/Manga']);
  });
});

describe('mergeMeta', () => {
  it('prefers metadata that found ComicInfo and newer ComicVine lookups', () => {
    const a = emptyMeta();
    const b = emptyMeta();
    a.comics.h1 = { v: 1, scannedAt: 5, info: null };
    b.comics.h1 = { v: 1, scannedAt: 2, info: { series: 'Saga', creators: {} } };
    a.cv['1'] = { id: 1, name: 'Saga', startYear: 2012, publisher: 'Image', countOfIssues: 54, issues: [], people: [], url: null, image: null, fetchedAt: 1 };
    b.cv['1'] = { ...a.cv['1'], countOfIssues: 66, fetchedAt: 2 };
    const m = mergeMeta(a, b);
    expect(m.comics.h1.info?.series).toBe('Saga');
    expect(m.cv['1'].countOfIssues).toBe(66);
  });
});

describe('stateHasNews / metaHasNews', () => {
  it('spots local records that are newer than Dropbox', () => {
    const remote = emptyState();
    remote.reading.a = { read: false, page: 2, pages: 20, updatedAt: 5 };
    const local = mergeState(emptyState(), remote);
    expect(stateHasNews(local, remote)).toBe(false);
    local.reading.a = { ...local.reading.a, page: 3, updatedAt: 6 };
    expect(stateHasNews(local, remote)).toBe(true);
    expect(stateHasNews(emptyState(), null)).toBe(true);
  });

  it('ignores metadata Dropbox already has', () => {
    const remote = emptyMeta();
    remote.comics.h = { v: 1, scannedAt: 1, info: null, pages: 10 };
    const local = mergeMeta(emptyMeta(), remote);
    expect(metaHasNews(local, remote)).toBe(false);
    local.comics.h2 = { v: 1, scannedAt: 2, info: null };
    expect(metaHasNews(local, remote)).toBe(true);
  });
});
