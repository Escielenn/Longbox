import { describe, expect, it } from 'vitest';
import { creditsToCreators } from './metron';
import { mergeComicMeta } from './merge';
import { shopCollectedUrl, shopIssueUrl } from './shop';

describe('Metron credits', () => {
  it("maps Metron's roles onto Longbox's, without repeats", () => {
    const creators = creditsToCreators([
      { creator: 'Brian K. Vaughan', role: [{ name: 'Writer' }] },
      { creator: 'Fiona Staples', role: [{ name: 'Artist' }, { name: 'Cover' }] },
      { creator: 'Fonografiks', role: [{ name: 'Letterer' }] },
      { creator: 'Eric Stephenson', role: [{ name: 'Editor In Chief' }] },
      { creator: 'Fiona Staples', role: [{ name: 'Penciller' }] },
      { creator: '  ', role: [{ name: 'Writer' }] },
    ]);
    expect(creators).toEqual({
      writer: ['Brian K. Vaughan'],
      penciller: ['Fiona Staples'],
      inker: ['Fiona Staples'],
      coverArtist: ['Fiona Staples'],
      letterer: ['Fonografiks'],
    });
  });

  it('keeps the more recently fetched credits when two copies of a record merge', () => {
    const older = { v: 1, scannedAt: 5, info: null, metron: { id: 1, creators: { writer: ['A'] }, at: 10 } };
    const newer = { v: 1, scannedAt: 1, info: null, metron: { id: 1, creators: { writer: ['B'] }, at: 20 } };
    expect(mergeComicMeta(older, newer).metron?.creators.writer).toEqual(['B']);
    expect(mergeComicMeta(newer, older).metron?.creators.writer).toEqual(['B']);
    expect(mergeComicMeta({ v: 1, scannedAt: 9, info: null }, older).metron?.at).toBe(10);
  });
});

describe('Shopping links', () => {
  it('searches Midtown Comics for the issue, and for collected editions, without a volume year', () => {
    expect(shopIssueUrl('Saga (2012)', '54')).toBe('https://www.midtowncomics.com/search?q=Saga%20%2354');
    expect(shopCollectedUrl('Saga (2012)')).toBe('https://www.midtowncomics.com/search?q=Saga%20TP');
    expect(shopIssueUrl('Saga', null)).toBe('https://www.midtowncomics.com/search?q=Saga');
  });
});
