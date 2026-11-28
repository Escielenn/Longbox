import { describe, expect, it } from 'vitest';
import {
  isNewerVersion,
  isSyncedCollection,
  isSyncedMeta,
  isSyncedState,
  mergeComicMeta,
  mergeMeta,
  mergeSettings,
  mergeState,
  mergeVolume,
  metaHasNews,
  stateHasNews,
  SYNC_VERSION,
} from './merge';
import type { ComicMeta, CvVolume, SyncedMeta, SyncedSettings } from './types';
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

describe('your cover choice (D1)', () => {
  const info = { series: 'Saga', number: '1', creators: {} };
  const chosen: ComicMeta = { v: 1, info, pages: 24, scannedAt: 1000, customCover: 1000, customCoverAt: 1000 };

  it('survives the reader recording what it found inside the file', () => {
    const fromReader: ComicMeta = { v: 1, info, pages: 24, scannedAt: 2000 };
    const merged = mergeComicMeta(chosen, fromReader);
    expect(merged.customCover).toBe(1000);
    expect(merged.scannedAt).toBe(2000);
    // The other way round too (that record arriving from another device).
    expect(mergeComicMeta(fromReader, chosen).customCover).toBe(1000);
  });

  it('keeps a page count a later look didn’t count', () => {
    const fromEvent: ComicMeta = { v: 1, info, scannedAt: 3000 };
    const merged = mergeMeta({ version: 1, comics: { h1: chosen }, cv: {} }, { version: 1, comics: { h1: fromEvent }, cv: {} });
    expect(merged.comics.h1.pages).toBe(24);
    expect(merged.comics.h1.customCover).toBe(1000);
  });

  it('works for covers chosen before customCoverAt existed', () => {
    const old: ComicMeta = { v: 1, info, pages: 24, scannedAt: 1000, customCover: 1000 };
    expect(mergeComicMeta(old, { v: 1, info, pages: 24, scannedAt: 5000 }).customCover).toBe(1000);
  });

  it('lets going back to the comic’s own cover win over an older choice', () => {
    const cleared: ComicMeta = { v: 1, info, pages: 24, scannedAt: 1000, customCoverAt: 4000 };
    const merged = mergeComicMeta(chosen, cleared);
    expect(merged.customCover).toBeUndefined();
    expect(merged.customCoverAt).toBe(4000);
    expect(mergeComicMeta(cleared, chosen).customCover).toBeUndefined();
  });

  it('counts a cover choice as news for Dropbox, and a fresh look at the file as none', () => {
    const remote: SyncedMeta = { version: 1, comics: { h1: { v: 1, info, pages: 24, scannedAt: 1000 } }, cv: {} };
    expect(metaHasNews({ version: 1, comics: { h1: chosen }, cv: {} }, remote)).toBe(true);
    const synced: SyncedMeta = { version: 1, comics: { h1: chosen }, cv: {} };
    expect(metaHasNews({ version: 1, comics: { h1: chosen }, cv: {} }, synced)).toBe(false);
  });
});

describe('settings merge one by one (D6)', () => {
  const base = (patch: Partial<SyncedSettings>): SyncedSettings => ({ roots: ['/Comics'], gapStart: 'one', updatedAt: 0, ...patch });

  it('keeps a publisher merge from one device and a folder change from the other', () => {
    const laptop = base({ publisherNames: { atlas: 'Marvel' }, updatedAt: 100, changedAt: { publishers: { atlas: 100 } } });
    const phone = base({ roots: ['/Comics', '/Manga'], updatedAt: 200, changedAt: { roots: 200 } });
    for (const merged of [mergeSettings(laptop, phone), mergeSettings(phone, laptop)]) {
      expect(merged.roots).toEqual(['/Comics', '/Manga']);
      expect(merged.publisherNames).toEqual({ atlas: 'Marvel' });
      expect(merged.updatedAt).toBe(200);
    }
  });

  it('turning notes on on one device turns them on everywhere, and off again the same way', () => {
    const phone = base({ annotations: true, updatedAt: 100, changedAt: { annotations: 100 } });
    const laptop = base({ roots: ['/Other'], updatedAt: 50, changedAt: { roots: 50 } });
    for (const merged of [mergeSettings(laptop, phone), mergeSettings(phone, laptop)]) {
      expect(merged.annotations).toBe(true);
      expect(merged.roots).toEqual(['/Other']);
    }
    const off = base({ updatedAt: 200, changedAt: { annotations: 200 } });
    expect(mergeSettings(phone, off).annotations).toBeUndefined();
    expect(mergeSettings(off, phone).annotations).toBeUndefined();
  });

  it('the citation style chosen on one device is the style everywhere, and back to MLA the same way', () => {
    const phone = base({ citationStyle: 'chicago', updatedAt: 100, changedAt: { citationStyle: 100 } });
    const laptop = base({ annotations: true, updatedAt: 50, changedAt: { annotations: 50 } });
    for (const merged of [mergeSettings(laptop, phone), mergeSettings(phone, laptop)]) {
      expect(merged.citationStyle).toBe('chicago');
      expect(merged.annotations).toBe(true);
    }
    const mla = base({ updatedAt: 200, changedAt: { citationStyle: 200 } });
    expect(mergeSettings(phone, mla).citationStyle).toBeUndefined();
    expect(mergeSettings(mla, phone).citationStyle).toBeUndefined();
  });

  it('merges publisher names key by key, including ones taken back out', () => {
    const a = base({ publisherNames: { atlas: 'Marvel' }, updatedAt: 100, changedAt: { publishers: { atlas: 100 } } });
    const b = base({ publisherNames: { boom: 'BOOM! Studios' }, updatedAt: 150, changedAt: { publishers: { boom: 150 } } });
    expect(mergeSettings(a, b).publisherNames).toEqual({ atlas: 'Marvel', boom: 'BOOM! Studios' });
    // Separated on b after a merged it: b's later removal wins.
    const separated = base({ publisherNames: {}, updatedAt: 300, changedAt: { publishers: { atlas: 300 } } });
    expect(mergeSettings(a, separated).publisherNames).toEqual({});
    expect(mergeSettings(separated, a).publisherNames).toEqual({});
  });

  it('takes a removed ComicVine key from the device that removed it last', () => {
    const withKey = base({ comicvineKey: 'k'.repeat(40), updatedAt: 100, changedAt: { comicvineKey: 100 } });
    const removed = base({ updatedAt: 200, changedAt: { comicvineKey: 200 } });
    expect(mergeSettings(withKey, removed).comicvineKey).toBeUndefined();
    expect(mergeSettings(removed, withKey).comicvineKey).toBeUndefined();
  });

  it('treats settings saved before they had stamps as changed at updatedAt', () => {
    const old = base({ roots: ['/Old'], updatedAt: 50 });
    const stamped = base({ roots: ['/New'], updatedAt: 80, changedAt: { roots: 80 } });
    expect(mergeSettings(old, stamped).roots).toEqual(['/New']);
    expect(stateHasNews({ ...emptyState(), settings: stamped }, { ...emptyState(), settings: old })).toBe(true);
    expect(stateHasNews({ ...emptyState(), settings: old }, { ...emptyState(), settings: stamped })).toBe(false);
  });

  it('keeps settings a newer Longbox added', () => {
    const newer = { ...base({ updatedAt: 10 }), shelfOrder: ['a'] } as SyncedSettings;
    expect((mergeSettings(base({ updatedAt: 20 }), newer) as SyncedSettings & { shelfOrder?: string[] }).shelfOrder).toEqual(['a']);
  });
});

describe('files from a newer Longbox (D7)', () => {
  it('reads files with a higher version instead of treating them as missing', () => {
    expect(isSyncedState({ ...emptyState(), version: 2 })).toBe(true);
    expect(isSyncedMeta({ version: 3, comics: {}, cv: {} })).toBe(true);
    expect(isSyncedCollection({ version: 2, notes: {}, bookmarks: {} })).toBe(true);
    expect(isNewerVersion({ version: SYNC_VERSION + 1 })).toBe(true);
    expect(isNewerVersion({ version: SYNC_VERSION })).toBe(false);
  });

  it('still refuses things that aren’t Longbox files', () => {
    expect(isSyncedState({ version: 0, reading: {}, settings: {} })).toBe(false);
    expect(isSyncedState({ version: 1, reading: [] })).toBe(false);
    expect(isSyncedState(null)).toBe(false);
  });

  it('keeps top-level parts a newer version wrote', () => {
    const remote = { ...emptyState(), lists: { a: 1 } };
    expect((mergeState(emptyState(), remote) as unknown as { lists: unknown }).lists).toEqual({ a: 1 });
  });
});

describe('records that moved to a re-uploaded file (D9)', () => {
  it('drops pruned records from either side, but keeps one written after the pruning', () => {
    const here = emptyState();
    here.pruned = { 'id:old': 500 };
    here.reading['id:new'] = { read: true, page: 9, pages: 10, updatedAt: 400 };
    const there = emptyState();
    there.reading['id:old'] = { read: true, page: 9, pages: 10, updatedAt: 400 };
    there.comicOverrides['id:old'] = { number: '3', updatedAt: 300 };
    const merged = mergeState(here, there);
    expect(merged.reading['id:old']).toBeUndefined();
    expect(merged.comicOverrides['id:old']).toBeUndefined();
    expect(merged.reading['id:new']).toBeDefined();
    expect(merged.pruned).toEqual({ 'id:old': 500 });
    there.reading['id:old'] = { read: false, page: 2, pages: 10, updatedAt: 900 };
    expect(mergeState(here, there).reading['id:old']).toBeDefined();
  });

  it('counts a new pruning as news for Dropbox', () => {
    const here = { ...emptyState(), pruned: { 'id:old': 500 } };
    expect(stateHasNews(here, emptyState())).toBe(true);
    expect(stateHasNews(here, { ...emptyState(), pruned: { 'id:old': 500 } })).toBe(false);
  });
});

describe('the page a cover came from (S1)', () => {
  const rec = (scannedAt: number, extra: Partial<ComicMeta> = {}): ComicMeta => ({ v: 1, info: null, scannedAt, ...extra });

  it('keeps a cover put right over a quick one made since', () => {
    const fixed = rec(100, { coverFrom: 'p00.jpg', coverAt: 100 });
    const quick = rec(200, { coverFrom: 'p01.jpg' });
    expect(mergeComicMeta(fixed, quick)).toMatchObject({ coverFrom: 'p00.jpg', coverAt: 100 });
    expect(mergeComicMeta(quick, fixed)).toMatchObject({ coverFrom: 'p00.jpg', coverAt: 100 });
  });

  it('takes the later of two put right, and fills in a page the other record lacks', () => {
    expect(mergeComicMeta(rec(1, { coverFrom: 'a.jpg', coverAt: 5 }), rec(1, { coverFrom: 'b.jpg', coverAt: 9 }))).toMatchObject({ coverFrom: 'b.jpg', coverAt: 9 });
    expect(mergeComicMeta(rec(5, { info: { series: 'Saga' } as ComicMeta['info'] }), rec(9, { coverFrom: 'p00.jpg' })).coverFrom).toBe('p00.jpg');
    expect('coverFrom' in mergeComicMeta(rec(1), rec(2))).toBe(false);
  });
});

describe('the day-by-day reading log (F9)', () => {
  it('adds up devices, and takes each device’s own count as far as it got', () => {
    const phone = { ...emptyState(), days: { '2026-10-19': { phone: { pages: 10, finished: 1 } }, '2026-10-20': { phone: { pages: 3, finished: 0 } } } };
    const laptop = { ...emptyState(), days: { '2026-10-19': { phone: { pages: 6, finished: 0 }, laptop: { pages: 20, finished: 1 } } } };
    const merged = mergeState(phone, laptop);
    expect(merged.days).toEqual({
      '2026-10-19': { phone: { pages: 10, finished: 1 }, laptop: { pages: 20, finished: 1 } },
      '2026-10-20': { phone: { pages: 3, finished: 0 } },
    });
    expect(mergeState(laptop, phone).days).toEqual(merged.days);
    expect(stateHasNews(phone, laptop)).toBe(true);
    expect(stateHasNews(laptop, merged)).toBe(false);
  });
});
