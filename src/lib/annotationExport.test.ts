/** Exporting notes: grouped by series and issue, each under its MLA 9 citation. */
import { describe, expect, it } from 'vitest';
import { notesToJson, notesToMarkdown, type ExportEntry } from './annotationExport';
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
    const md = notesToMarkdown([entry('a', 'The clock *ticks*.'), entry('b', 'Second thought.')], T);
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
    const md = notesToMarkdown([entry('a', 'x', { cite: { ...cite, publisher: null } })], T);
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
