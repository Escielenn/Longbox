import { describe, expect, it } from 'vitest';
import { parseComicInfo } from './comicInfo';
import { notesOf, tagsToWrite, writeComicInfo } from './comicInfoWrite';
import type { Comic } from './library';

const comic = (over: Partial<Comic>): Comic =>
  ({
    seriesName: 'Saga',
    number: '54',
    title: null,
    year: null,
    month: null,
    publisher: null,
    creators: {},
    info: null,
    cvDetail: null,
    cvIssueId: null,
    ...over,
  }) as Comic;

describe('tagsToWrite', () => {
  it('writes what the file lacks or says differently, and nothing it already says', () => {
    const info = parseComicInfo('<ComicInfo><Series>Saga</Series><Number>054</Number><Writer>Brian K. Vaughan</Writer></ComicInfo>');
    const tags = tagsToWrite(
      comic({ info, title: 'Chapter Fifty-Four', publisher: 'Image', creators: { writer: ['Brian K. Vaughan'], penciller: ['Fiona Staples'] }, year: 2018, month: 7 }),
      { volumeYear: 2012 },
    );
    expect(tags).toEqual({ Title: 'Chapter Fifty-Four', Volume: '2012', Year: '2018', Month: '7', Publisher: 'Image', Penciller: 'Fiona Staples' });
  });

  it('adds ComicVine’s cast, storylines, link and issue id when the file has none', () => {
    const tags = tagsToWrite(
      comic({
        cvIssueId: 123,
        cvDetail: {
          id: 123,
          volumeId: 1,
          number: '54',
          name: null,
          deck: null,
          description: '',
          coverDate: null,
          characters: [{ id: 1, name: 'Hazel' }, { id: 2, name: 'Alana' }],
          teams: [],
          arcs: [{ id: 3, name: 'The War' }],
          url: 'https://comicvine.gamespot.com/saga-54/4000-123/',
          fetchedAt: 1,
        },
      }),
      { notes: 'Scanned by me' },
    );
    expect(tags).toMatchObject({ Characters: 'Hazel, Alana', StoryArc: 'The War', Web: 'https://comicvine.gamespot.com/saga-54/4000-123/', Notes: 'Scanned by me [CVDB123]' });
    expect(tags.Teams).toBeUndefined();
  });

  it('is empty when the file already says it all', () => {
    const info = parseComicInfo('<ComicInfo><Series>Saga</Series><Number>54</Number><Notes>[CVDB123]</Notes></ComicInfo>');
    expect(tagsToWrite(comic({ info, cvIssueId: 123 }))).toEqual({});
  });
});

describe('writeComicInfo', () => {
  const existing = `<?xml version="1.0" encoding="utf-16"?>
<ComicInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Series>Sgaa</Series>
  <Number>54</Number>
  <Year>2018</Year>
  <Notes>Scanned</Notes>
  <Genre>Sci-fi</Genre>
  <Pages>
    <Page Image="0" Type="FrontCover" />
  </Pages>
</ComicInfo>`;

  it('changes and adds elements in schema order, keeping the rest as it was', () => {
    const xml = writeComicInfo(existing, { Series: 'Saga & Friends', Title: 'Chapter <54>', Writer: 'Brian K. Vaughan', Characters: 'Hazel' });
    expect(xml).toContain('encoding="utf-8"');
    expect(xml).toContain('<Series>Saga &amp; Friends</Series>');
    expect(xml.indexOf('<Title>')).toBeLessThan(xml.indexOf('<Series>'));
    expect(xml.indexOf('<Writer>')).toBeGreaterThan(xml.indexOf('<Year>'));
    expect(xml.indexOf('<Writer>')).toBeLessThan(xml.indexOf('<Genre>'));
    expect(xml.indexOf('<Characters>')).toBeLessThan(xml.indexOf('<Pages>'));
    expect(xml).toContain('<Page Image="0" Type="FrontCover" />');
    const info = parseComicInfo(xml)!;
    expect(info).toMatchObject({ series: 'Saga & Friends', title: 'Chapter <54>', number: '54', year: 2018, genre: ['Sci-fi'], characters: ['Hazel'] });
    expect(info.creators.writer).toEqual(['Brian K. Vaughan']);
  });

  it('starts a ComicInfo.xml for a comic without one', () => {
    const xml = writeComicInfo(null, { Series: 'Saga', Number: '1', Notes: 'Tagged with Longbox from Comic Vine [CVDB9]' });
    const info = parseComicInfo(xml)!;
    expect(info).toMatchObject({ series: 'Saga', number: '1', cvIssueId: 9 });
    expect(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>')).toBe(true);
  });

  it('reads the Notes back', () => {
    expect(notesOf(existing)).toBe('Scanned');
    expect(notesOf(null)).toBeNull();
  });
});
