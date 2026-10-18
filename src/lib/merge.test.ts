import { describe, expect, it } from 'vitest';
import { mergeMeta, mergeState, mergeVolume, metaHasNews, stateHasNews } from './merge';
import type { CvVolume } from './types';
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

describe('ComicVine covers', () => {
  const vol: CvVolume = { id: 7, name: 'Saga', startYear: 2012, publisher: 'Image', countOfIssues: 4, issues: ['1', '2', '3', '4'], people: [], url: null, image: null, fetchedAt: 10 };

  it('keeps covers when the newer record is a fresh match without them', () => {
    const withCovers = { ...vol, covers: { '3': 'scale_medium/3.jpg' }, coversAt: 10 };
    const rematched = { ...vol, countOfIssues: 5, fetchedAt: 20 };
    for (const m of [mergeVolume(withCovers, rematched), mergeVolume(rematched, withCovers)]) {
      expect(m.countOfIssues).toBe(5);
      expect(m.covers).toEqual({ '3': 'scale_medium/3.jpg' });
    }
  });

  it('takes the more recently fetched covers', () => {
    const older = { ...vol, fetchedAt: 30, covers: { '3': 'old.jpg' }, coversAt: 5 };
    const newer = { ...vol, fetchedAt: 10, covers: { '3': 'new.jpg' }, coversAt: 50 };
    expect(mergeVolume(older, newer).covers).toEqual({ '3': 'new.jpg' });
    expect(mergeVolume(newer, older).covers).toEqual({ '3': 'new.jpg' });
    expect(mergeVolume(older, newer).fetchedAt).toBe(30);
  });

  it('syncs covers fetched after the volume itself', () => {
    const local = emptyMeta();
    const remote = emptyMeta();
    remote.cv['7'] = vol;
    local.cv['7'] = { ...vol, covers: { '3': 'scale_medium/3.jpg' }, coversAt: 40 };
    expect(metaHasNews(local, remote)).toBe(true);
    expect(metaHasNews(local, mergeMeta(remote, local))).toBe(false);
  });
});

describe('storylines and issue details', () => {
  const arc = { id: 5, name: 'Secret Wars', publisher: 'Marvel', deck: null, description: '', image: null, url: null, issues: [], fetchedAt: 10, updatedAt: 10 };

  it('takes the newer storyline change, including taking it off', () => {
    const a = { ...emptyMeta(), arcs: { '5': arc } };
    const b = { ...emptyMeta(), arcs: { '5': { ...arc, hidden: true, updatedAt: 20 } } };
    expect(mergeMeta(a, b).arcs?.['5'].hidden).toBe(true);
    expect(mergeMeta(b, a).arcs?.['5'].hidden).toBe(true);
    expect(metaHasNews(b, a)).toBe(true);
    expect(metaHasNews(a, b)).toBe(false);
  });

  it('keeps issue details from both devices and syncs new ones', () => {
    const detail = { id: 1, volumeId: 2, number: '1', name: null, deck: null, description: '', coverDate: null, characters: [], teams: [], arcs: [], url: null, fetchedAt: 5 };
    const a = { ...emptyMeta(), cvIssues: { '1': detail } };
    const b = { ...emptyMeta(), cvIssues: { '2': { ...detail, id: 2 } } };
    const m = mergeMeta(a, b);
    expect(Object.keys(m.cvIssues ?? {}).sort()).toEqual(['1', '2']);
    expect(metaHasNews(a, b)).toBe(true);
    expect(metaHasNews(m, m)).toBe(false);
  });

  it('keeps parts of metadata.json this version doesn’t know about', () => {
    const remote = { ...emptyMeta(), future: { x: 1 } } as unknown as ReturnType<typeof emptyMeta>;
    expect((mergeMeta(emptyMeta(), remote) as unknown as { future: unknown }).future).toEqual({ x: 1 });
  });
});
