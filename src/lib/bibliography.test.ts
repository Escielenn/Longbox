/** Citation files: BibTeX, biblatex, CSL-JSON and RIS, each issue as a book in a series. */
import { describe, expect, it } from 'vitest';
import { citationKeys, nameParts, texEscape, toBibtex, toCslJson, toRis, type CitedWork } from './bibliography';
import type { CiteFields } from './cite';

const saga: CiteFields = {
  writers: ['Brian K. Vaughan'],
  artists: ['Fiona Staples'],
  inkers: [],
  colorists: ['Fiona Staples'],
  letterers: ['Fonografiks'],
  title: 'Chapter One',
  series: 'Saga',
  number: '1',
  publisher: 'Image Comics',
  year: 2012,
  month: 3,
};
const works: CitedWork[] = [{ place: 'issue:saga#1', cite: saga }];

describe('names and keys', () => {
  it('splits a name into family and given, and keeps a one-word name whole', () => {
    expect(nameParts('Brian K. Vaughan')).toEqual({ family: 'Vaughan', given: 'Brian K.' });
    expect(nameParts('Fonografiks')).toEqual({ literal: 'Fonografiks' });
    expect(nameParts('Luis Garcia Jr.')).toEqual({ family: 'Garcia', given: 'Luis', suffix: 'Jr.' });
  });

  it('makes keys from the writer, year, series and number, unique within the file', () => {
    expect(citationKeys([...works, ...works])).toEqual(['vaughan2012saga1', 'vaughan2012saga1a']);
    expect(citationKeys([{ place: 'x', cite: { ...saga, writers: [], year: null, series: 'Ásterix & Co', number: null } }])).toEqual(['asterixco']);
  });

  it("escapes LaTeX's special characters", () => {
    expect(texEscape('Fish & Chips 100% #1_a {x}')).toBe('Fish \\& Chips 100\\% \\#1\\_a \\{x\\}');
  });
});

describe('BibTeX and biblatex', () => {
  it('writes biblatex with writers, artists in their roles, the series and a date', () => {
    const bib = toBibtex(works, 'biblatex');
    expect(bib).toMatch(/^@book\{vaughan2012saga1,\n/);
    expect(bib).toMatch(/author\s+= \{Vaughan, Brian K\.\}/);
    expect(bib).toMatch(/illustrator\s+= \{Staples, Fiona\}/);
    expect(bib).toMatch(/editora\s+= \{Staples, Fiona\}/);
    expect(bib).toMatch(/editoratype\s+= \{colorist\}/);
    expect(bib).toMatch(/editorb\s+= \{\{Fonografiks\}\}/);
    expect(bib).toMatch(/editorbtype\s+= \{letterer\}/);
    expect(bib).toMatch(/title\s+= \{Chapter One\}/);
    expect(bib).toMatch(/series\s+= \{Saga\}/);
    expect(bib).toMatch(/number\s+= \{1\}/);
    expect(bib).toMatch(/date\s+= \{2012-03\}/);
  });

  it('writes plain BibTeX with the artists in a note and the month as a macro', () => {
    const bib = toBibtex(works, 'bibtex');
    expect(bib).toMatch(/year\s+= \{2012\}/);
    expect(bib).toMatch(/month\s+= mar/);
    expect(bib).toMatch(/note\s+= \{Illustrated by Fiona Staples\}/);
    expect(bib).not.toContain('illustrator');
  });

  it('titles an issue without its own title by series and number, and leaves out what is not known', () => {
    const bib = toBibtex([{ place: 'x', cite: { ...saga, title: null, publisher: null, year: null, month: null } }], 'biblatex');
    expect(bib).toMatch(/title\s+= \{Saga \\#1\}/);
    expect(bib).not.toContain('publisher');
    expect(bib).not.toContain('date');
  });
});

describe('CSL-JSON', () => {
  it('writes a book in a collection, with authors and illustrators in parts', () => {
    const [item] = JSON.parse(toCslJson(works));
    expect(item).toMatchObject({
      id: 'vaughan2012saga1',
      type: 'book',
      title: 'Chapter One',
      'collection-title': 'Saga',
      'collection-number': '1',
      author: [{ family: 'Vaughan', given: 'Brian K.' }],
      illustrator: [{ family: 'Staples', given: 'Fiona' }],
      publisher: 'Image Comics',
      issued: { 'date-parts': [[2012, 3]] },
    });
    expect(item.note).toBe('Colours: Fiona Staples; Letters: Fonografiks');
  });

  it('gives a series its run', () => {
    const [item] = JSON.parse(toCslJson([{ place: 's', cite: { ...saga, title: null, number: null, month: null, endYear: 2018 } }]));
    expect(item.issued).toEqual({ 'date-parts': [[2012], [2018]] });
    expect(item['collection-number']).toBeUndefined();
  });
});

describe('RIS', () => {
  it('writes one BOOK record per work, CRLF line ends', () => {
    const ris = toRis(works);
    const lines = ris.split('\r\n');
    expect(lines[0]).toBe('TY  - BOOK');
    expect(lines).toContain('AU  - Vaughan, Brian K.');
    expect(lines).toContain('A3  - Staples, Fiona');
    expect(lines).toContain('TI  - Chapter One');
    expect(lines).toContain('T3  - Saga');
    expect(lines).toContain('PB  - Image Comics');
    expect(lines).toContain('PY  - 2012');
    expect(lines).toContain('DA  - 2012/03//');
    expect(lines.find((l) => l.startsWith('N1'))).toContain('Issue 1 of Saga');
    expect(lines).toContain('ER  - ');
  });
});
