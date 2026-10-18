import { describe, expect, it } from 'vitest';
import { buildLibrary } from './library';
import { cleanSeriesName, findDuplicateIssues, findDuplicateSeries, suggestNames } from './tidy';
import type { FileEntry } from './types';

function file(path: string): FileEntry {
  return { id: `id:${path}`, path, pathLower: path.toLowerCase(), name: path.split('/').pop()!, size: 1000, hash: `hash:${path}`, modified: '2026-01-01T00:00:00Z', root: '/Comics' };
}
const lib = (paths: string[], extra: Partial<Parameters<typeof buildLibrary>[0]> = {}) =>
  buildLibrary({ files: paths.map(file), meta: {}, reading: {}, comicOverrides: {}, seriesOverrides: {}, cv: {}, gapStart: 'one', ...extra });

describe('tidying the library', () => {
  it('finds a series split by a typo, or by an issue number stuck to its name', () => {
    const l = lib([
      '/Comics/Uncanny X-Men 141.cbr',
      '/Comics/Uncanny X-Men 142.cbr',
      '/Comics/Uncany X-Men 143.cbr',
      '/Comics/Saga 001.cbz',
      '/Comics/Saga 002.cbz',
      '/Comics/X-Men 001.cbr',
      '/Comics/X-Man 001.cbr',
    ]);
    const dups = findDuplicateSeries(l);
    expect(dups).toHaveLength(1);
    expect(dups[0].series.map((s) => s.name)).toEqual(['Uncanny X-Men', 'Uncany X-Men']);
    expect(dups[0].reason).toMatch(/one letter/);
    expect(findDuplicateSeries(l, new Set([dups[0].id]))).toHaveLength(0);
  });

  it('keeps volumes with the same name apart when their issue numbers repeat', () => {
    const l = lib(['/Comics/Batman (1940)/Batman 001.cbr', '/Comics/Batman (2016)/Batman 001.cbr', '/Comics/Hawkeye (2012)/Hawkeye 001.cbr', '/Comics/Hawkeye (2013)/Hawkeye 002.cbr']);
    const dups = findDuplicateSeries(l);
    expect(dups.map((d) => d.series.map((s) => s.name))).toEqual([['Hawkeye', 'Hawkeye']]);
  });

  it('lists issues you have twice', () => {
    const l = lib(['/Comics/Saga 001 (2012).cbz', '/Comics/Saga 001 (2012) (c2c).cbr', '/Comics/Saga 002.cbz']);
    const dups = findDuplicateIssues(l);
    expect(dups).toHaveLength(1);
    expect(dups[0].label).toBe('Saga #1');
    expect(dups[0].comics).toHaveLength(2);
  });

  it('cleans up names', () => {
    expect(cleanSeriesName('uncanny x-men')).toBe('Uncanny X-Men');
    expect(cleanSeriesName('THE SANDMAN')).toBe('The Sandman');
    expect(cleanSeriesName('Uncanny_X-Men')).toBe('Uncanny X-Men');
    expect(cleanSeriesName('1981-05 Uncanny X-Men')).toBe('Uncanny X-Men');
    expect(cleanSeriesName('Saga (Digital) (Zone-Empire)')).toBe('Saga');
    expect(cleanSeriesName('league of extraordinary gentlemen')).toBe('League of Extraordinary Gentlemen');
    expect(cleanSeriesName('Spider-Man 2099')).toBe('Spider-Man 2099');
    expect(cleanSeriesName('Hellboy - Seed of Destruction')).toBe('Hellboy - Seed of Destruction');
    expect(cleanSeriesName('100 Bullets')).toBe('100 Bullets');
  });

  it('suggests tidier names for series named by hand or spelled oddly', () => {
    const l = lib(['/Comics/x-men/x-men 001.cbr', '/Comics/Saga 001.cbz'], {
      seriesOverrides: {},
    });
    const xm = l.series.find((s) => s.name.toLowerCase() === 'x-men')!;
    const named = lib(['/Comics/x-men/x-men 001.cbr', '/Comics/Saga 001.cbz'], { seriesOverrides: { [xm.key]: { name: 'x-men (my scans)', updatedAt: 1 } } });
    const s = suggestNames(named);
    expect(s.map((x) => [x.series.name, x.suggestion])).toEqual([['x-men (my scans)', 'X-Men']]);
  });
});
