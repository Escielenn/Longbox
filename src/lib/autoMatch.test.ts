import { describe, expect, it } from 'vitest';
import { matchTaggedSeries, rankProposals, taggedUnmatched } from './autoMatch';
import { parseComicInfo, taggedCvIssueId } from './comicInfo';
import type { CvCandidate } from './comicvine';
import { buildLibrary } from './library';
import type { ComicMeta, CvIssueDetail, CvVolume, FileEntry } from './types';

function file(path: string): FileEntry {
  return { id: `id:${path}`, path, pathLower: path.toLowerCase(), name: path.split('/').pop()!, size: 1, hash: `h:${path}`, modified: '', root: '/Comics' };
}

const saga = [1, 2, 3].map((n) => file(`/Comics/Image/Saga (2012)/Saga 00${n} (2012).cbz`));
const hellboy = file('/Comics/Dark Horse/Hellboy (1994)/Hellboy 001 (1994).cbz');

function lib(meta: Record<string, ComicMeta> = {}, seriesOverrides = {}, cv: Record<string, CvVolume> = {}) {
  return buildLibrary({ files: [...saga, hellboy], meta, reading: {}, comicOverrides: {}, seriesOverrides, cv, gapStart: 'one' });
}

const cand = (id: number, name: string, startYear: number | null, count: number, publisher = 'Image'): CvCandidate => ({
  id,
  name,
  startYear,
  publisher,
  count,
  image: null,
  url: null,
  deck: null,
});

describe('ComicVine ids in tagged files (F1)', () => {
  it('reads the id from the notes ComicTagger and Mylar write, or from the ComicVine link', () => {
    const notes = parseComicInfo(
      '<ComicInfo><Series>Saga</Series><Notes>Tagged with ComicTagger 1.5.5 using info from Comic Vine on 2023-01-01.  [Issue ID 325059]</Notes></ComicInfo>',
    );
    expect(notes?.cvIssueId).toBe(325059);
    expect(taggedCvIssueId(parseComicInfo('<ComicInfo><Notes>Scraped [CVDB777]</Notes></ComicInfo>'))).toBe(777);
    expect(taggedCvIssueId({ creators: {}, web: 'https://comicvine.gamespot.com/saga-1-chapter-one/4000-325059/' })).toBe(325059);
    expect(taggedCvIssueId({ creators: {}, web: 'https://example.com/4000-1/' })).toBeNull();
  });

  it('matches a series from one tagged issue: its details name the series', async () => {
    const tagged: Record<string, ComicMeta> = {
      [saga[1].hash]: { v: 1, scannedAt: 1, info: { creators: {}, series: 'Saga', number: '2', web: 'https://comicvine.gamespot.com/saga-2/4000-500/' } },
    };
    let library = lib(tagged);
    expect(taggedUnmatched(library.series).map((t) => [t.series.name, t.issueId])).toEqual([['Saga', 500]]);
    const volume = { id: 43175, name: 'Saga', issues: ['1', '2', '3'] } as unknown as CvVolume;
    const looked: number[] = [];
    const matched: Array<[string, number]> = [];
    const r = await matchTaggedSeries({
      library: () => library,
      issueDetail: () => undefined,
      lookUpIssue: async (id) => {
        looked.push(id);
        return { id, volumeId: 43175 } as CvIssueDetail;
      },
      volume: () => undefined,
      fetchVolume: async () => volume,
      match: (key, v) => matched.push([key, v.id]),
    });
    expect(looked).toEqual([500]);
    expect(r.matched).toHaveLength(1);
    expect(matched[0][1]).toBe(43175);

    // Once matched, or if you took the match off by hand, it's left alone.
    library = lib(tagged, { [matched[0][0]]: { noAutoMatch: true, updatedAt: 2 } });
    expect(taggedUnmatched(library.series)).toEqual([]);
  });
});

describe('a tagged id ComicVine doesn’t know (F1)', () => {
  it('is looked up once, not on every scan after', async () => {
    const tagged: Record<string, ComicMeta> = {
      [saga[0].hash]: { v: 1, scannedAt: 1, info: { creators: {}, series: 'Saga', number: '1', web: 'https://comicvine.gamespot.com/x/4000-999/' } },
    };
    const library = lib(tagged);
    const skip = new Set<number>();
    let lookups = 0;
    const deps = {
      library: () => library,
      skip,
      issueDetail: () => undefined,
      lookUpIssue: async () => {
        lookups++;
        throw new Error('ComicVine has no issue with that id.');
      },
      volume: () => undefined,
      fetchVolume: async () => ({}) as CvVolume,
      match: () => {},
    };
    expect((await matchTaggedSeries(deps)).failed).toBe(1);
    expect((await matchTaggedSeries(deps)).failed).toBe(0);
    expect(lookups).toBe(1);
    expect(taggedUnmatched(library.series, skip)).toEqual([]);
  });
});

describe('suggested matches (F1)', () => {
  const series = lib().series.find((s) => s.name === 'Saga')!;

  it('is sure of the one with the same name, start year and enough issues', () => {
    const ranked = rankProposals(series, [cand(1, 'Saga of the Swamp Thing', 1982, 39, 'DC'), cand(2, 'Saga', 2012, 66), cand(3, 'Saga', 1990, 2)]);
    expect(ranked[0]).toMatchObject({ candidate: { id: 2 }, confident: true, doubt: null });
    expect(ranked.slice(1).every((p) => !p.confident)).toBe(true);
  });

  it('isn’t sure when the name differs, the year is off, or another is as likely', () => {
    expect(rankProposals(series, [cand(4, 'Saga Deluxe', 2012, 10)])[0]).toMatchObject({ confident: false, doubt: 'Different name' });
    expect(rankProposals(series, [cand(5, 'Saga', 2016, 10)])[0]).toMatchObject({ confident: false, doubt: 'Different start year' });
    expect(rankProposals(series, [cand(6, 'Saga', 2012, 1)])[0]).toMatchObject({ confident: false, doubt: 'Fewer issues than you have' });
    const twins = rankProposals(series, [cand(7, 'Saga', 2012, 54), cand(8, 'Saga', 2012, 54, 'Image Comics')]);
    expect(twins[0].confident).toBe(false);
  });
});
