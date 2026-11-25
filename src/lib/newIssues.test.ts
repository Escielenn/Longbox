import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CvRelease } from './comicvine';
import { fetchReleases } from './comicvine';
import { buildLibrary } from './library';
import { addDays, followedSeries, releaseWeeks, releaseWindow, suggestedSeries, weekLabel, weekStart } from './newIssues';
import type { FileEntry, SeriesOverride } from './types';

function file(path: string): FileEntry {
  return { id: `id:${path}`, path, pathLower: path.toLowerCase(), name: path.split('/').pop()!, size: 1000, hash: `hash:${path}`, modified: '2026-01-01T00:00:00Z', root: '/Comics' };
}

const saga = [file('/Comics/Image/Saga (2012)/Saga 065 (2026).cbz'), file('/Comics/Image/Saga (2012)/Saga 066 (2026).cbz')];
const xmen = [file('/Comics/Marvel/X-Men (2024)/X-Men 020 (2026).cbz')];

function lib(overrides: (keys: { saga: string; xmen: string }) => Record<string, SeriesOverride>, reading: Record<string, { read: boolean; page: number; pages: number; updatedAt: number }> = {}) {
  const base = buildLibrary({ files: [...saga, ...xmen], meta: {}, reading: {}, comicOverrides: {}, seriesOverrides: {}, cv: {}, gapStart: 'one' });
  const keys = { saga: base.series.find((s) => s.name === 'Saga')!.key, xmen: base.series.find((s) => s.name === 'X-Men')!.key };
  return { keys, library: buildLibrary({ files: [...saga, ...xmen], meta: {}, reading, comicOverrides: {}, seriesOverrides: overrides(keys), cv: {}, gapStart: 'one' }) };
}

const release = (over: Partial<CvRelease>): CvRelease => ({ id: 1, volumeId: 100, volumeName: 'Saga', number: '67', name: null, storeDate: '2026-11-25', coverDate: null, image: null, ...over });

describe('dates for new issues', () => {
  it('starts weeks on Sunday', () => {
    expect(weekStart('2026-11-25')).toBe('2026-11-22'); // a Wednesday
    expect(weekStart('2026-11-22')).toBe('2026-11-22');
    expect(weekStart('2026-11-28')).toBe('2026-11-22');
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
  });

  it('looks four weeks back and four ahead of this week', () => {
    expect(releaseWindow('2026-11-25')).toEqual({ from: '2026-10-25', to: '2026-12-26' });
  });

  it('names weeks from this one', () => {
    expect(weekLabel('2026-11-22', '2026-11-25')).toBe('This week');
    expect(weekLabel('2026-11-15', '2026-11-25')).toBe('Last week');
    expect(weekLabel('2026-11-29', '2026-11-25')).toBe('Next week');
    expect(weekLabel('2026-11-01', '2026-11-25')).toBe('Week of Nov 1');
  });
});

describe('followed series', () => {
  it('follows only series matched on ComicVine', () => {
    const { library } = lib((k) => ({ [k.saga]: { cvId: 100, follow: true, updatedAt: 1 }, [k.xmen]: { follow: true, updatedAt: 1 } }));
    expect(followedSeries(library).map((s) => s.name)).toEqual(['Saga']);
  });

  it('suggests matched series read lately that you are not following', () => {
    const now = Date.parse('2026-11-25T12:00:00Z');
    const { library } = lib(
      (k) => ({ [k.saga]: { cvId: 100, updatedAt: 1 }, [k.xmen]: { cvId: 200, follow: true, updatedAt: 1 } }),
      { [saga[0].id]: { read: true, page: 20, pages: 21, updatedAt: now - 86_400_000 } },
    );
    expect(suggestedSeries(library, now).map((s) => s.name)).toEqual(['Saga']);
  });
});

describe('releaseWeeks', () => {
  it('puts each issue with your copy of it, week by week, newest first', () => {
    const { library } = lib(
      (k) => ({ [k.saga]: { cvId: 100, follow: true, updatedAt: 1 }, [k.xmen]: { cvId: 200, follow: true, updatedAt: 1 } }),
      { [saga[1].id]: { read: true, page: 20, pages: 21, updatedAt: 1 } },
    );
    const weeks = releaseWeeks(
      [
        release({ id: 1, number: '68', storeDate: '2026-12-02' }),
        release({ id: 2, number: '67', storeDate: '2026-11-25' }),
        release({ id: 3, number: '66', storeDate: '2026-11-18' }),
        release({ id: 4, number: '65', storeDate: '2026-11-11' }),
        release({ id: 5, volumeId: 200, volumeName: 'X-Men', number: '21', storeDate: '2026-11-25' }),
      ],
      library,
      '2026-11-25',
    );
    expect(weeks.map((w) => [w.label, w.upcoming])).toEqual([
      ['Next week', true],
      ['This week', false],
      ['Last week', false],
      ['Week of Nov 8', false],
    ]);
    expect(weeks[0].rows.map((r) => [r.label, r.status])).toEqual([['Saga #68', 'upcoming']]);
    expect(weeks[1].rows.map((r) => [r.label, r.status])).toEqual([
      ['Saga #67', 'missing'],
      ['X-Men #21', 'missing'],
    ]);
    expect(weeks[2].rows[0].status).toBe('read');
    expect(weeks[2].rows[0].comic?.id).toBe(saga[1].id);
    expect(weeks[3].rows[0].status).toBe('have');
  });
});

describe('fetchReleases', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks for 100 series at a time and keeps only issues in the dates asked for', async () => {
    const asked: URLSearchParams[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const params = new URL(url, 'https://longbox.test').searchParams;
        asked.push(params);
        const first = Number(params.get('volumes')!.split('|')[0]);
        return new Response(
          JSON.stringify({
            results: [
              { id: first * 10, issue_number: '7', store_date: '2026-11-25', volume: { id: first, name: 'A' }, image: { medium_url: 'https://comicvine.gamespot.com/a/uploads/x.jpg' } },
              { id: first * 10 + 1, issue_number: '6', store_date: '2026-01-01', volume: { id: first, name: 'A' } },
              { id: first * 10 + 2, issue_number: '8', store_date: null, volume: { id: first, name: 'A' } },
            ],
          }),
        );
      }),
    );
    const ids = Array.from({ length: 150 }, (_, i) => i + 1);
    const got = await fetchReleases('k', ids, '2026-11-01', '2026-11-30');
    expect(asked).toHaveLength(2);
    expect(asked[0].get('kind')).toBe('released');
    expect(asked[0].get('volumes')!.split('|')).toHaveLength(100);
    expect(asked[1].get('volumes')!.split('|')).toHaveLength(50);
    expect(got.map((r) => r.id)).toEqual([10, 1010]);
    expect(got[0]).toMatchObject({ volumeId: 1, number: '7', storeDate: '2026-11-25', image: 'x.jpg' });
  });
});
