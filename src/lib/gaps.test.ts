import { describe, expect, it } from 'vitest';
import { computeRun, describeMissing, parseRanges, type OwnedIssue } from './gaps';

const owned = (...nums: Array<number | string>): OwnedIssue[] =>
  nums.map((n) => ({ number: String(n), value: typeof n === 'number' ? n : parseFloat(String(n)), status: 'unread' }));

describe('computeRun', () => {
  it('finds holes from #1 to the highest owned issue', () => {
    const run = computeRun(owned(1, 2, 4, 5, 9), { startFrom: 'one' });
    expect(run.source).toBe('auto');
    expect(run.expectedCount).toBe(9);
    expect(run.missing.map((c) => c.label)).toEqual(['3', '6', '7', '8']);
    expect(describeMissing(run.missing)).toBe('#3, #6–8');
  });

  it('can start counting from the first issue owned', () => {
    const run = computeRun(owned(10, 11, 13), { startFrom: 'first-owned' });
    expect(run.missing.map((c) => c.label)).toEqual(['12']);
  });

  it('extends to a known series length', () => {
    const run = computeRun(owned(1, 2), { startFrom: 'one', count: 4 });
    expect(run.missing.map((c) => c.label)).toEqual(['3', '4']);
    expect(run.complete).toBe(false);
  });

  it('keeps specials out of the run math', () => {
    const run = computeRun(owned(0, 1, 2, '½', 1.5), { startFrom: 'one' });
    expect(run.missing).toEqual([]);
    expect(run.complete).toBe(true);
    expect(run.extras).toEqual(['0', '½', '1.5']);
  });

  it('honors typed ranges for renumbered series', () => {
    const run = computeRun(owned(57, 58, 500, 502), { startFrom: 'one', ranges: '56-58, 500 - 502' });
    expect(run.source).toBe('ranges');
    expect(run.missing.map((c) => c.label)).toEqual(['56', '501']);
  });

  it('uses the ComicVine issue list when present', () => {
    const run = computeRun(owned(1, 2), { startFrom: 'one', knownIssues: ['0', '1', '2', '3', '1/2'] });
    expect(run.source).toBe('comicvine');
    expect(run.missing.map((c) => c.label)).toEqual(['0', '½', '3']);
  });

  it('matches point issues with letters to ComicVine’s, apart from the whole number (F6)', () => {
    const lr = { number: '1.LR', value: 1.001, status: 'read' as const };
    const run = computeRun([...owned(1, 2), lr], { startFrom: 'one', knownIssues: ['1', '1.LR', '2', '3'] });
    expect(run.cells.map((c) => c.label)).toEqual(['1', '1.LR', '2', '3']);
    expect(run.missing.map((c) => c.label)).toEqual(['3']);
    // Without ComicVine, owning 1.LR doesn't stand in for #1.
    const auto = computeRun([lr, ...owned(2)], { startFrom: 'one' });
    expect(auto.missing.map((c) => c.label)).toEqual(['1']);
    expect(auto.extras).toEqual(['1.LR']);
  });

  it('counts a variant file as owning the issue and keeps the best status', () => {
    const run = computeRun(
      [
        { number: '1', value: 1, status: 'unread' },
        { number: '1A', value: 1, status: 'read' },
        { number: '2', value: 2, status: 'reading' },
      ],
      { startFrom: 'one' },
    );
    expect(run.cells.map((c) => c.status)).toEqual(['read', 'reading']);
  });

  it('returns an empty run when nothing has a number', () => {
    const run = computeRun([], { startFrom: 'one' });
    expect(run.source).toBe('none');
    expect(run.cells).toEqual([]);
  });
});

describe('parseRanges', () => {
  it('accepts commas, spaces, dashes and words', () => {
    expect(parseRanges('1-58, 500-700')).toEqual([[1, 58], [500, 700]]);
    expect(parseRanges('1 to 12; 14')).toEqual([[1, 12], [14, 14]]);
    expect(parseRanges('#1–#6')).toEqual([[1, 6]]);
    expect(parseRanges('12-1')).toEqual([[1, 12]]);
  });

  it('rejects text it cannot read', () => {
    expect(parseRanges('all of them')).toBeNull();
  });
});

describe('describeMissing', () => {
  it('truncates long lists', () => {
    const run = computeRun(owned(1, 3, 5, 7, 9, 11), { startFrom: 'one' });
    expect(describeMissing(run.missing, 3)).toBe('#2, #4, #6, and 2 more');
  });
});
