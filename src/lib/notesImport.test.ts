/** Importing notes from Longbox's own export, JSON or ZIP. */
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { notesToJson, type ExportEntry } from './annotationExport';
import { NotesImportError, parseNotesFile, parseNotesJson, planImport } from './notesImport';
import type { Annotation } from './types';

const T = Date.UTC(2026, 10, 28, 12);

function entry(id: string, note: Partial<Annotation> = {}): ExportEntry {
  return {
    id,
    note: { anchor: { kind: 'issue', key: 'saga#1', f: 'id:1', page: 3, rect: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, fp: '0123456789abcdef' }, text: `Note ${id}`, tags: ['x'], createdAt: T, updatedAt: T, crop: T, label: 'Saga #1', ...note },
    place: { kind: 'issue', label: 'Saga #1', series: { key: 'saga', name: 'Saga' } as never, comic: null, issueKey: '1', cite: null },
  };
}

const ID1 = '0123456789abcdef';
const ID2 = 'fedcba9876543210';

describe('reading an export', () => {
  it('reads back every note with its anchor, tags, subjects, quotation and image date', () => {
    const json = notesToJson([entry(ID1, { subjects: [{ kind: 'character', key: 'hazel', name: 'Hazel' }], quote: 'Hi.' })], '1.7.0', T);
    const [n] = parseNotesJson(json);
    expect(n.id).toBe(ID1);
    expect(n.note).toEqual({
      anchor: { kind: 'issue', key: 'saga#1', f: 'id:1', page: 3, rect: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, fp: '0123456789abcdef' },
      text: `Note ${ID1}`,
      tags: ['x'],
      subjects: [{ kind: 'character', key: 'hazel', name: 'Hazel' }],
      quote: 'Hi.',
      label: 'Saga #1',
      createdAt: T,
      updatedAt: T,
      crop: T,
    });
  });

  it('skips what is not a note, and refuses a file that is not an export', () => {
    const data = JSON.parse(notesToJson([entry(ID1)], '1.7.0', T));
    data.notes.push({ id: 'bad id', text: 'x' }, { id: ID2, text: 'x', anchor: { kind: 'planet', key: 'mars' }, createdAt: T, updatedAt: T }, { id: ID2, anchor: { kind: 'series', key: 's' } });
    expect(parseNotesJson(JSON.stringify(data)).map((n) => n.id)).toEqual([ID1]);
    expect(() => parseNotesJson('{"format":"other","notes":[]}')).toThrow(NotesImportError);
    expect(() => parseNotesJson('not json')).toThrow(NotesImportError);
  });

  it('reads the ZIP, with the images of the boxes', () => {
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const zip = zipSync({ 'notes.md': strToU8('# x'), 'notes.json': strToU8(notesToJson([entry(ID1)], '1.7.0', T)), [`images/${ID1}.jpg`]: jpg });
    const [n] = parseNotesFile(zip);
    expect(n.image).toEqual(jpg);
    expect(() => parseNotesFile(zipSync({ 'other.txt': strToU8('x') }))).toThrow(/no notes\.json/);
  });
});

describe('planning an import', () => {
  it('adds new notes, takes newer ones, leaves the same ones, and keeps both of two different changes', () => {
    const base = entry(ID1).note;
    const incoming = [
      { id: ID1, note: base, image: null },
      { id: ID2, note: { ...base, text: 'New' }, image: null },
      { id: 'aaaaaaaaaaaaaaaa', note: { ...base, text: 'Newer', updatedAt: T + 10, prev: [T] }, image: null },
      { id: 'bbbbbbbbbbbbbbbb', note: { ...base, text: 'Theirs', updatedAt: T + 10 }, image: null },
    ];
    const have = { [ID1]: base, aaaaaaaaaaaaaaaa: base, bbbbbbbbbbbbbbbb: { ...base, text: 'Mine', updatedAt: T + 5 } };
    const plan = planImport(incoming, have);
    expect([plan.added, plan.updated, plan.unchanged, plan.conflicts]).toEqual([1, 1, 1, 1]);
    expect(plan.notes[ID2].text).toBe('New');
    expect(plan.notes.aaaaaaaaaaaaaaaa.text).toBe('Newer');
    expect(plan.notes.bbbbbbbbbbbbbbbb.text).toBe('Theirs');
    expect(Object.values(plan.notes).some((n) => n.conflictOf === 'bbbbbbbbbbbbbbbb' && n.text === 'Mine')).toBe(true);
    expect(plan.notes[ID1]).toBeUndefined();
  });
});
