/** Exporting notes: grouped by series and issue, each under its MLA 9 citation. */
import { describe, expect, it } from 'vitest';
import { citationGaps, citedWorks, notesToJson, notesToMarkdown, type ExportEntry } from './annotationExport';
import type { CiteFields } from './cite';

const cite: CiteFields = { writers: ['Alan Moore'], artists: ['Dave Gibbons'], title: null, series: 'Watchmen', number: '1', publisher: 'DC Comics', year: 1986, month: 9 };
const T = Date.UTC(2026, 10, 28, 12);

function entry(id: string, text: string, extra: Partial<ExportEntry['place']> = {}): ExportEntry {
  return {
    id,
    note: { anchor: { kind: 'issue', key: 'watchmen#1' }, text, tags: ['framing'], createdAt: T, updatedAt: T },
    place: { kind: 'issue', label: 'Watchmen #1', series: { key: 'watchmen', name: 'Watchmen' } as never, comic: null, issueKey: '1', cite, ...extra },
  };
}

describe('Markdown export', () => {
  it('puts each issue under its citation, and each note with its date and tags', () => {
    const md = notesToMarkdown([entry('a', 'The clock *ticks*.'), entry('b', 'Second thought.')], { now: T });
    expect(md).toContain('## Watchmen');
    expect(md).toContain('### Watchmen \\#1');
    expect(md).toContain('> Moore, Alan, writer. *Watchmen*, illustrated by Dave Gibbons, no. 1, DC Comics, Sept. 1986.');
    expect(md).toContain('The clock *ticks*.');
    expect(md).toContain('tags: #framing');
    // The citation comes once for both notes on the issue.
    expect(md.match(/> Moore/g)).toHaveLength(1);
    expect(md.startsWith('---\ntitle: "Notes from Longbox"')).toBe(true);
  });

  it('says when a citation is missing something', () => {
    const md = notesToMarkdown([entry('a', 'x', { cite: { ...cite, publisher: null } })], { now: T });
    expect(md).toContain("doesn't know the publisher");
  });
});

describe('JSON export', () => {
  it('holds the note, its citation and where it was attached', () => {
    const out = JSON.parse(notesToJson([entry('a', 'Text')], '1.7.0', T));
    expect(out.format).toBe('longbox-notes');
    expect(out.notes[0]).toMatchObject({ id: 'a', about: 'issue', series: 'Watchmen', issue: '1', text: 'Text', tags: ['framing'] });
    expect(out.notes[0].citation.mla).toContain('*Watchmen*, illustrated by Dave Gibbons');
  });
});

describe('notes on pages', () => {
  function onPage(id: string, page: number, opts: { rect?: boolean; crop?: number; pageOne?: number | null } = {}): ExportEntry {
    const e = entry(id, `On page ${page + 1}`);
    e.note = { ...e.note, anchor: { kind: 'issue', key: 'watchmen#1', page, ...(opts.rect ? { rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } } : {}) }, ...(opts.crop ? { crop: opts.crop } : {}) };
    if (opts.pageOne !== undefined) e.place = { ...e.place, comic: { pageOne: opts.pageOne, noteKey: 'watchmen#1', file: { path: '/comics/watchmen 01.cbz' } } as never };
    return e;
  }

  it('gives the page as the file counts it until printed page 1 is set', () => {
    const md = notesToMarkdown([onPage('a', 13)], { now: T });
    expect(md).toContain('**\\[file p. 14\\]**');
  });

  it('gives the printed page once it is set, with the file page beside it', () => {
    const md = notesToMarkdown([onPage('a', 13, { pageOne: 2 })], { now: T });
    expect(md).toContain('**p. 12 (page 14 of the file)**');
  });

  it('says where the image of a box is', () => {
    const md = notesToMarkdown([onPage('abc', 3, { rect: true, crop: T })], { now: T });
    expect(md).toContain('A part of the page');
    expect(md).toContain('/Apps/Longbox/annotation-images/abc.jpg');
  });

  it('puts the page, the box and a citation with the page in JSON', () => {
    const out = JSON.parse(notesToJson([onPage('abc', 13, { rect: true, crop: T, pageOne: 2 })], '1.7.0', T));
    expect(out.notes[0].page).toEqual({ file: 14, printed: 12, cite: 'p. 12' });
    expect(out.notes[0].region).toEqual({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 });
    expect(out.notes[0].image).toBe('/Apps/Longbox/annotation-images/abc.jpg');
    expect(out.notes[0].citationWithPage).toBe('Moore, Alan, writer. *Watchmen*, illustrated by Dave Gibbons, no. 1, DC Comics, Sept. 1986, p. 12.');
  });

  it('leaves the page out of a note on the whole issue', () => {
    const out = JSON.parse(notesToJson([entry('a', 'Text')], '1.7.0', T));
    expect(out.notes[0].page).toBeUndefined();
  });
});

describe('the citation style and the full export', () => {
  it('writes Chicago 17 citations and pages when that style is chosen', () => {
    const e = entry('a', 'x');
    e.note = { ...e.note, anchor: { kind: 'issue', key: 'watchmen#1', page: 13 } };
    e.place = { ...e.place, comic: { pageOne: 2, noteKey: 'watchmen#1', file: { path: '/w.cbz' } } as never };
    const md = notesToMarkdown([e], { now: T, style: 'chicago' });
    expect(md).toContain('citation_style: Chicago 17');
    expect(md).toContain('> Moore, Alan. Illustrated by Dave Gibbons. *Watchmen*, no. 1. DC Comics, September 1986.');
    expect(md).toContain('**p. 12 (page 14 of the file)**');
  });

  it('gives each note a short YAML header', () => {
    const md = notesToMarkdown([entry('a', 'x')], { now: T });
    expect(md).toContain('```yaml\nseries: "Watchmen"\nissue: "Watchmen #1"\ntags: ["framing"]\n```');
  });

  it('links a box image from the images folder when it is in the ZIP, and leaves it out when it is not', () => {
    const e = entry('abc', 'x');
    e.note = { ...e.note, anchor: { kind: 'issue', key: 'watchmen#1', page: 3, rect: { x: 0, y: 0, w: 0.5, h: 0.5 } }, crop: T };
    expect(notesToMarkdown([e], { now: T, images: { kind: 'folder', have: new Set(['abc']) } })).toContain('](images/abc.jpg)');
    const without = notesToMarkdown([e], { now: T, images: { kind: 'folder', have: new Set() } });
    expect(without).not.toContain('images/abc.jpg');
    expect(without).not.toContain('Dropbox/Apps');
  });

  it('puts both styles in JSON, each with its page as that style writes it', () => {
    const out = JSON.parse(notesToJson([entry('a', 'Text')], '1.7.0', T));
    expect(out.notes[0].citation.chicago).toBe('Moore, Alan. Illustrated by Dave Gibbons. *Watchmen*, no. 1. DC Comics, September 1986.');
    const e = entry('b', 'x');
    e.note = { ...e.note, anchor: { kind: 'issue', key: 'watchmen#1', page: 13 } };
    e.place = { ...e.place, comic: { pageOne: 2, noteKey: 'watchmen#1', file: { path: '/w.cbz' } } as never };
    expect(JSON.parse(notesToJson([e], '1.7.0', T)).notes[0].chicagoWithPage).toBe('Moore, Alan. Illustrated by Dave Gibbons. *Watchmen*, no. 1. DC Comics, September 1986, 12.');
  });

  it('cites each issue once, and lists the ones missing details', () => {
    const a = entry('a', 'x');
    const b = entry('b', 'y');
    const c = entry('c', 'z', { label: 'Watchmen #2', issueKey: '2', cite: { ...cite, number: '2', publisher: null, year: null } });
    expect(citedWorks([a, b, c]).map((w) => w.cite.number)).toEqual(['1', '2']);
    const gaps = citationGaps([a, b, c]);
    expect(gaps).toHaveLength(1);
    expect(gaps[0].place.label).toBe('Watchmen #2');
    expect(gaps[0].missing).toEqual(['publisher', 'date']);
  });
});
