import { describe, expect, it } from 'vitest';
import { mergeMeta, metaHasNews } from './merge';
import { GONE_FOR, pruneMeta, sameMarks, TOMBSTONE_FOR } from './metaPrune';
import { emptyMeta, type ComicMeta, type SyncedMeta } from './types';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 9, 19);

function rec(scannedAt: number, extra: Partial<ComicMeta> = {}): ComicMeta {
  return { v: 3, info: null, pages: 20, scannedAt, ...extra };
}

function meta(comics: Record<string, ComicMeta>, pruned?: Record<string, number>): SyncedMeta {
  return { ...emptyMeta(), comics, ...(pruned ? { pruned } : {}) };
}

describe('pruning metadata for files gone from your folders (P4a)', () => {
  it('notes files a scan didn’t find, and keeps their records for a month', () => {
    const m = meta({ here: rec(1), gone: rec(1) });
    const r = pruneMeta(m, new Set(['here']), {}, NOW);
    expect(r.meta).toBe(m);
    expect(r.dropped).toBe(0);
    expect(r.missing).toEqual({ gone: NOW });
    // Still within the month: kept, and the date it went missing stays the first one seen.
    const later = pruneMeta(m, new Set(['here']), r.missing, NOW + GONE_FOR - DAY);
    expect(later.meta).toBe(m);
    expect(later.missing).toEqual({ gone: NOW });
  });

  it('drops the record a month on, with a tombstone so other devices drop it too', () => {
    const m = meta({ here: rec(1), gone: rec(1, { customCover: 5, customCoverAt: 5 }) });
    const r = pruneMeta(m, new Set(['here']), { gone: NOW - GONE_FOR }, NOW);
    expect(r.dropped).toBe(1);
    expect(Object.keys(r.meta.comics)).toEqual(['here']);
    expect(r.meta.pruned).toEqual({ gone: NOW });
    expect(r.missing).toEqual({});
    expect(m.comics.gone).toBeDefined(); // the original isn't changed
  });

  it('forgets a file that came back, so its month starts again if it goes', () => {
    const m = meta({ back: rec(1) });
    const r = pruneMeta(m, new Set(['back']), { back: NOW - GONE_FOR - DAY, other: NOW - DAY }, NOW);
    expect(r.meta).toBe(m);
    expect(r.missing).toEqual({});
  });

  it('lets old tombstones go', () => {
    const m = meta({ here: rec(1) }, { old: NOW - TOMBSTONE_FOR - DAY, recent: NOW - DAY });
    const r = pruneMeta(m, new Set(['here']), {}, NOW);
    expect(r.meta.pruned).toEqual({ recent: NOW - DAY });
    const none = pruneMeta(meta({ here: rec(1) }, { old: NOW - TOMBSTONE_FOR - DAY }), new Set(['here']), {}, NOW);
    expect(none.meta.pruned).toBeUndefined();
  });

  it('compares marks', () => {
    expect(sameMarks({ a: 1 }, { a: 1 })).toBe(true);
    expect(sameMarks({ a: 1 }, { a: 2 })).toBe(false);
    expect(sameMarks({ a: 1 }, { a: 1, b: 1 })).toBe(false);
  });
});

describe('merging tombstones (P4a)', () => {
  it('drops a record another device pruned, rather than putting it back', () => {
    const here = meta({ gone: rec(100), kept: rec(100) });
    const there = meta({ kept: rec(100) }, { gone: 500 });
    const merged = mergeMeta(here, there);
    expect(Object.keys(merged.comics)).toEqual(['kept']);
    expect(merged.pruned).toEqual({ gone: 500 });
    // Either way round.
    expect(Object.keys(mergeMeta(there, here).comics)).toEqual(['kept']);
  });

  it('keeps a record written after the pruning (the file came back), and lets its tombstone go', () => {
    const here = meta({ back: rec(900) });
    const there = meta({}, { back: 500 });
    const merged = mergeMeta(here, there);
    expect(Object.keys(merged.comics)).toEqual(['back']);
    expect(merged.pruned).toBeUndefined();
  });

  it('counts a cover chosen after the pruning as written after it', () => {
    const merged = mergeMeta(meta({ chosen: rec(100, { customCover: 600, customCoverAt: 600 }) }), meta({}, { chosen: 500 }));
    expect(merged.comics.chosen?.customCover).toBe(600);
  });

  it('has news to save while Dropbox lacks a tombstone this device made', () => {
    const remote = meta({ kept: rec(100), gone: rec(100) });
    const local = meta({ kept: rec(100) }, { gone: 500 });
    expect(metaHasNews(local, remote)).toBe(true);
    expect(metaHasNews(local, mergeMeta(remote, local))).toBe(false);
  });
});
