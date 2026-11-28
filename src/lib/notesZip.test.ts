/** The ZIP export: the notes, the box images in a folder, and the citation files. */
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { ExportEntry } from './annotationExport';
import { notesZip } from './notesZip';

const T = Date.UTC(2026, 10, 28, 12);

function entry(id: string, crop: boolean): ExportEntry {
  return {
    id,
    note: { anchor: { kind: 'issue', key: 'saga#1', page: 4, ...(crop ? { rect: { x: 0, y: 0, w: 0.5, h: 0.5 } } : {}) }, text: `Note ${id}`, createdAt: T, updatedAt: T, ...(crop ? { crop: T } : {}) },
    place: {
      kind: 'issue',
      label: 'Saga #1',
      series: { key: 'saga', name: 'Saga' } as never,
      comic: null,
      issueKey: '1',
      cite: { writers: ['Brian K. Vaughan'], artists: ['Fiona Staples'], title: null, series: 'Saga', number: '1', publisher: 'Image Comics', year: 2012, month: 3 },
    },
  };
}

describe('the ZIP export', () => {
  it('holds the notes, the images it could get, and the citation files', async () => {
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const { zip, missingImages } = await notesZip([entry('a1', true), entry('b2', true), entry('c3', false)], {
      style: 'chicago',
      app: '1.7.0',
      now: T,
      getImage: async (id) => (id === 'a1' ? jpg : null),
    });
    expect(missingImages).toBe(1);
    const files = unzipSync(zip);
    expect(Object.keys(files).sort()).toEqual(['images/a1.jpg', 'notes.json', 'notes.md', 'references/biblatex.bib', 'references/bibtex.bib', 'references/csl.json', 'references/references.ris']);
    expect(files['images/a1.jpg']).toEqual(jpg);
    const md = strFromU8(files['notes.md']);
    expect(md).toContain('](images/a1.jpg)');
    expect(md).not.toContain('images/b2.jpg');
    expect(md).toContain('citation_style: Chicago 17');
    // Three notes on one issue: one citation.
    expect(JSON.parse(strFromU8(files['references/csl.json']))).toHaveLength(1);
  });
});
