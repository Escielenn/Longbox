/** Reading stats (F9): issues read apart from those marked read, pages from the daily log, streaks, and the top series, creators and characters. */
import { describe, expect, it } from 'vitest';
import { buildLibrary } from './library';
import { readingStats, wasMarked, type Days } from './stats';
import type { ComicMeta, FileEntry, IssueNote, ReadingRecord } from './types';

const at = (y: number, m: number, d: number, h = 20) => new Date(y, m - 1, d, h).getTime();
const NOW = at(2026, 10, 20, 12);

function file(path: string): FileEntry {
  return { id: `id:${path}`, path, pathLower: path.toLowerCase(), name: path.split('/').pop()!, size: 1000, hash: `hash:${path}`, modified: '2026-01-01T00:00:00Z', root: '/Comics' };
}

const saga = [1, 2, 3, 4].map((n) => file(`/Comics/Image/Saga (2012)/Saga 00${n} (2012).cbz`));
const girls = [1, 2, 3].map((n) => file(`/Comics/Image/Paper Girls (2015)/Paper Girls 00${n} (2015).cbz`));

function library(reading: Record<string, ReadingRecord>, notes: Record<string, IssueNote> = {}) {
  const meta: Record<string, ComicMeta> = {};
  for (const f of saga)
    meta[f.hash] = { v: 1, pages: 22, scannedAt: 1, info: { creators: { writer: ['Brian K. Vaughan'], penciller: ['Fiona Staples'] }, characters: ['Alana', 'Marko'], teams: ['The Will'] } };
  for (const f of girls) meta[f.hash] = { v: 1, pages: 24, scannedAt: 1, info: { creators: { writer: ['Brian K. Vaughan'] } } };
  return buildLibrary({ files: [...saga, ...girls], meta, reading, comicOverrides: {}, seriesOverrides: {}, cv: {}, gapStart: 'one', notes });
}

const finished = (t: number): ReadingRecord => ({ read: true, page: 21, pages: 22, updatedAt: t, readAt: t, openedAt: t });

/** Three issues finished in the reader, four marked read one way or another, and a few days in the log. */
function setup() {
  const bulk = at(2026, 9, 1);
  const reading: Record<string, ReadingRecord> = {
    [saga[0].id]: finished(at(2026, 10, 18, 21)),
    [saga[1].id]: finished(at(2026, 10, 19, 20)),
    [saga[2].id]: { read: true, page: 21, pages: 22, updatedAt: at(2026, 10, 19, 22), readAt: at(2026, 10, 19, 22), marked: true },
    [saga[3].id]: finished(at(2025, 12, 31, 23)),
    // Before 1.6: two marked read together (one opened in the reader before), and one never opened.
    [girls[0].id]: { read: true, page: 23, pages: 24, updatedAt: bulk, readAt: bulk, openedAt: at(2026, 8, 15) },
    [girls[1].id]: { read: true, page: 23, pages: 24, updatedAt: bulk, readAt: bulk },
    [girls[2].id]: { read: true, page: 23, pages: 24, updatedAt: at(2026, 9, 2), readAt: at(2026, 9, 2) },
  };
  const lib = library(reading);
  const sagaKey = lib.series.find((s) => s.name === 'Saga')!.key;
  const rated = library(reading, { [`${sagaKey}#1`]: { rating: 5, updatedAt: 1 }, [`${sagaKey}#3`]: { rating: 5, updatedAt: 1 }, [`${sagaKey}#4`]: { rating: 5, updatedAt: 1 } });
  const days: Days = {
    '2026-10-18': { phone: { pages: 22, finished: 1 } },
    '2026-10-19': { phone: { pages: 10, finished: 1 }, laptop: { pages: 12, finished: 0 } },
    '2026-10-20': { laptop: { pages: 5, finished: 0 } },
  };
  return { lib: rated, days };
}

describe('reading stats (F9)', () => {
  it('tells issues finished in the reader from those marked read', () => {
    const shared = new Set([5]);
    expect(wasMarked({ read: true, page: 0, pages: 1, updatedAt: 1, readAt: 9, openedAt: 2 }, shared)).toBe(false);
    expect(wasMarked({ read: true, page: 0, pages: 1, updatedAt: 1, readAt: 9, openedAt: 2, marked: true }, shared)).toBe(true);
    expect(wasMarked({ read: true, page: 0, pages: 1, updatedAt: 1, readAt: 9 }, shared)).toBe(true); // never opened
    expect(wasMarked({ read: true, page: 0, pages: 1, updatedAt: 1, readAt: 5, openedAt: 2 }, shared)).toBe(true); // marked with others
  });

  it('adds up all time: issues, pages, streaks and the last twelve months', () => {
    const { lib, days } = setup();
    const s = readingStats({ comics: lib.comics, days, creators: lib.creators, characters: lib.characters, now: NOW });
    expect(s.issues).toBe(3);
    expect(s.marked).toBe(4);
    // The log's 49 pages, and Saga 4's 22, finished before the log began.
    expect(s.pages).toBe(71);
    expect(s.pagesBeforeLog).toBe(22);
    expect(s.series).toBe(1);
    expect(s.years).toEqual([2026, 2025]);
    expect(s.streak).toEqual({ current: 3, longest: 3 });
    expect(s.daysRead).toBe(5); // three in the log, New Year's Eve, and the day a Paper Girls issue was opened
    expect(s.logSince).toBe('2026-10-18');
    expect(s.months.map((m) => m.key)).toEqual(['2025-11', '2025-12', ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((m) => `2026-${String(m).padStart(2, '0')}`)]);
    expect(s.months.at(-1)).toMatchObject({ issues: 2, pages: 49 });
    expect(s.months[1]).toMatchObject({ issues: 1, pages: 22 });
    expect(s.busiestMonth?.key).toBe('2026-10');
    expect(s.first?.comic.number).toBe('4');
    expect(s.last?.comic.number).toBe('2');
    // Of equals, the most recently read; issue 3 was only marked read.
    expect(s.favorite?.comic.number).toBe('1');
    expect(s.recent).toHaveLength(30);
    expect(s.recent!.slice(-3)).toEqual([
      { key: '2026-10-18', issues: 1, pages: 22 },
      { key: '2026-10-19', issues: 1, pages: 22 },
      { key: '2026-10-20', issues: 0, pages: 5 },
    ]);
    expect(s.topSeries).toEqual([expect.objectContaining({ name: 'Saga', count: 3 })]);
    expect(s.topCreators.map((c) => [c.name, c.count])).toEqual([
      ['Brian K. Vaughan', 3],
      ['Fiona Staples', 3],
    ]);
    expect(s.topCharacters.map((c) => c.name)).toEqual(['Alana', 'Marko']); // not the team
  });

  it('looks back on one year', () => {
    const { lib, days } = setup();
    const s = readingStats({ comics: lib.comics, days, creators: lib.creators, characters: lib.characters, now: NOW }, 2025);
    expect(s).toMatchObject({ issues: 1, pages: 22, series: 1, daysRead: 1, marked: 0, recent: null });
    expect(s.streak.longest).toBe(1);
    expect(s.months.map((m) => m.month)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(s.months[11].issues).toBe(1);
    expect(s.first?.comic.number).toBe('4');
    expect(s.first).toEqual(s.last);
    const now = readingStats({ comics: lib.comics, days, creators: lib.creators, characters: lib.characters, now: NOW }, 2026);
    expect(now).toMatchObject({ issues: 2, pages: 49, pagesBeforeLog: 0, marked: 4 });
    expect(now.recent).not.toBeNull();
  });

  it('keeps a streak going until a day passes with no reading', () => {
    const { lib, days } = setup();
    const tomorrow = readingStats({ comics: lib.comics, days, creators: lib.creators, characters: lib.characters, now: at(2026, 10, 21, 9) });
    expect(tomorrow.streak.current).toBe(3);
    const later = readingStats({ comics: lib.comics, days, creators: lib.creators, characters: lib.characters, now: at(2026, 10, 22, 9) });
    expect(later.streak).toEqual({ current: 0, longest: 3 });
  });

  it('has nothing to say before any reading', () => {
    const lib = library({});
    const s = readingStats({ comics: lib.comics, creators: lib.creators, characters: lib.characters, now: NOW });
    expect(s).toMatchObject({ issues: 0, pages: 0, years: [], recent: null, busiestMonth: null, first: null, favorite: null, topSeries: [] });
    expect(s.months).toHaveLength(12);
  });
});
