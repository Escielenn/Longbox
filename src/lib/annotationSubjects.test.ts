/** Notes about characters, creators and storylines, quotations, and notes on a character itself. */
import { describe, expect, it } from 'vitest';
import { anchorCharacter, characterAnchor, cleanSubjects, editedAnnotation, indexAnnotations, isAnnotation, mergeAnnotation, noteMatches, noteQuote, subjectId } from './annotations';
import type { Annotation } from './types';

const T0 = 1_000_000;
const rorschach = { kind: 'character' as const, key: 'rorschach', name: 'Rorschach' };
const moore = { kind: 'creator' as const, key: 'alan moore', name: 'Alan Moore' };

function note(extra: Partial<Annotation> = {}, at = T0): Annotation {
  return { anchor: { kind: 'issue', key: 'watchmen#1', f: 'id:1' }, text: 'Text', createdAt: T0, updatedAt: at, ...extra };
}

describe('subjects', () => {
  it('keeps known kinds with names, each once, and typed ones as "other"', () => {
    expect(
      cleanSubjects([rorschach, rorschach, { kind: 'creator', key: '', name: '  Someone  New ' }, { kind: 'planet', key: 'x', name: 'Mars' }, { kind: 'series', key: 'k' }, 'nope', moore]),
    ).toEqual([rorschach, { kind: 'other', key: '', name: 'Someone New' }, moore]);
    expect(cleanSubjects('not a list')).toEqual([]);
    expect(subjectId(rorschach)).toBe('character:rorschach');
    expect(subjectId({ kind: 'other', key: '', name: 'Mars' })).toBe('other:mars');
  });

  it('are set and taken off by an edit, as are quotations', () => {
    const a = editedAnnotation(note(), { subjects: [rorschach], quote: '  Hurm.  ' }, T0 + 5);
    expect(a.subjects).toEqual([rorschach]);
    expect(a.quote).toBe('Hurm.');
    const b = editedAnnotation(a, { subjects: [], quote: '' }, T0 + 9);
    expect(b.subjects).toBeUndefined();
    expect(b.quote).toBeUndefined();
    expect(noteQuote(b)).toBeNull();
  });

  it('count as a change when two devices edit at once, so both versions are kept', () => {
    const base = note({}, T0);
    const one = editedAnnotation(base, { quote: 'Hurm.' }, T0 + 10);
    const two = editedAnnotation(base, { subjects: [moore] }, T0 + 20);
    expect(mergeAnnotation('a', one, two).copy).toBeTruthy();
  });

  it('are found by search, with the quotation', () => {
    const n = note({ subjects: [rorschach], quote: 'Never compromise.' });
    expect(noteMatches(n, 'Watchmen #1', 'rorschach')).toBe(true);
    expect(noteMatches(n, 'Watchmen #1', 'compromise')).toBe(true);
    expect(noteMatches(n, 'Watchmen #1', 'ozymandias')).toBe(false);
  });
});

describe('notes on a character', () => {
  it('are series notes under a key a Longbox that does not know them still keeps', () => {
    const a = characterAnchor('rorschach');
    expect(a).toEqual({ kind: 'series', key: '@character:rorschach' });
    expect(anchorCharacter(a)).toBe('rorschach');
    expect(anchorCharacter({ kind: 'series', key: 'watchmen|1986|' })).toBeNull();
    expect(isAnnotation(note({ anchor: a }))).toBe(true);
  });

  it('are listed under the character with the notes naming them, and not under any series', () => {
    const index = indexAnnotations(
      {
        version: 1,
        notes: {
          a: note({ anchor: characterAnchor('rorschach'), label: 'Rorschach' }, T0 + 3),
          b: note({ subjects: [rorschach, moore] }, T0 + 2),
          c: note({}, T0 + 1),
        },
      },
      new Map(),
    );
    expect(index.bySubject.get('character:rorschach')).toEqual(['a', 'b']);
    expect(index.bySubject.get('creator:alan moore')).toEqual(['b']);
    expect(index.byIssue.get('watchmen#1')).toEqual(['b', 'c']);
    expect([...index.inSeries.keys()]).toEqual(['watchmen']);
    expect(index.subjects.map((s) => [s.id, s.count])).toEqual([
      ['character:rorschach', 2],
      ['creator:alan moore', 1],
    ]);
    expect(index.all.find((e) => e.id === 'a')!.place).toEqual({ issueKey: null, seriesKey: '', characterKey: 'rorschach' });
  });
});
