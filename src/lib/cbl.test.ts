import { describe, expect, it } from 'vitest';
import { CblError, parseCbl } from './cbl';

const SAMPLE = `<?xml version="1.0"?>
<ReadingList xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Name>Secret Wars (2015) &amp; Tie-Ins</Name>
  <NumIssues>3</NumIssues>
  <Books>
    <Book Series="Secret Wars" Number="0" Volume="2015" Year="2015">
      <Database Name="cv" Series="81648" Issue="491211" />
    </Book>
    <!-- a comment <Book Series="Ignored" Number="9" /> -->
    <Book Series="Battleworld" Number="1" Volume="2015" Year="2015" />
    <Book Series='Spider-Man &amp; the X-Men' Number='2.LR' Volume='2015'>
      <Id>c3ff04ae-0d2f-4c50-9a43-6a2d0d6f2a11</Id>
      <Database Name="cv" Series="81500" Issue="492000"/>
    </Book>
    <Book Number="5" />
  </Books>
  <Matchers />
</ReadingList>`;

describe('parseCbl', () => {
  it('reads the name and every book in order, with ComicVine ids when given', () => {
    const list = parseCbl(SAMPLE);
    expect(list.name).toBe('Secret Wars (2015) & Tie-Ins');
    expect(list.books).toEqual([
      { series: 'Secret Wars', number: '0', volume: 2015, year: 2015, cvSeriesId: 81648, cvIssueId: 491211 },
      { series: 'Battleworld', number: '1', volume: 2015, year: 2015, cvSeriesId: null, cvIssueId: null },
      { series: 'Spider-Man & the X-Men', number: '2.LR', volume: 2015, year: null, cvSeriesId: 81500, cvIssueId: 492000 },
    ]);
  });

  it('gives a list without a name a plain one', () => {
    expect(parseCbl('<ReadingList><Books><Book Series="A" Number="1"/></Books></ReadingList>').name).toBe('Reading list');
  });

  it('refuses files that aren’t reading lists, or have no books', () => {
    expect(() => parseCbl('<ComicInfo><Series>A</Series></ComicInfo>')).toThrow(CblError);
    expect(() => parseCbl('<ReadingList><Name>Empty</Name><Books></Books></ReadingList>')).toThrow(CblError);
  });
});
