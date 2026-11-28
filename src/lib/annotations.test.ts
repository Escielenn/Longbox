/** Notes and marginalia: merging copies from several devices, the parts they're saved in, and finding them. */
import { describe, expect, it } from 'vitest';
import {
  annotationPartOf,
  annotationsHaveNews,
  cleanTags,
  conflictId,
  editedAnnotation,
  indexAnnotations,
  joinAnnotations,
  mergeAnnotations,
  newAnnotationId,
  noteMatches,
  parseTags,
  splitAnnotations,
} from './annotations';
import type { Annotation, SyncedAnnotations } from './types';

const T0 = 1_000_000;

function note(text: string, at = T0, extra: Partial<Annotation> = {}): Annotation {
  return { anchor: { kind: 'issue', key: 'saga#1', f: 'id:1' }, text, createdAt: T0, updatedAt: at, ...extra };
}

function set(notes: Record<string, Annotation>): SyncedAnnotations {
  return { version: 1, notes };
}

describe('merging notes from two devices', () => {
  it('keeps notes from both sides', () => {
    const m = mergeAnnotations(set({ a1: note('one') }), set({ b2: note('two') }));
    expect(Object.keys(m.notes).sort()).toEqual(['a1', 'b2']);
  });

  it('takes an edit made on top of the other copy, with no second version', () => {
    const base = note('first draft');
    const edited = editedAnnotation(base, { text: 'second draft' }, T0 + 50);
    const m = mergeAnnotations(set({ a1: base }), set({ a1: edited }));
    expect(m.notes.a1.text).toBe('second draft');
    expect(Object.keys(m.notes)).toEqual(['a1']);
    // The same either way round.
    expect(mergeAnnotations(set({ a1: edited }), set({ a1: base })).notes).toEqual(m.notes);
  });

  it('several edits on one device before syncing are still one line of edits', () => {
    const base = note('v1');
    const v2 = editedAnnotation(base, { text: 'v2' }, T0 + 10);
    const v3 = editedAnnotation(v2, { text: 'v3' }, T0 + 20);
    const m = mergeAnnotations(set({ a1: v3 }), set({ a1: base }));
    expect(Object.keys(m.notes)).toEqual(['a1']);
    expect(m.notes.a1.text).toBe('v3');
  });

  it('keeps both when two devices changed the same note at once, the newer as the note', () => {
    const base = note('shared start');
    const phone = editedAnnotation(base, { text: 'written on the phone' }, T0 + 10);
    const laptop = editedAnnotation(base, { text: 'written on the laptop' }, T0 + 20);
    const a = mergeAnnotations(set({ a1: phone }), set({ a1: laptop }));
    const b = mergeAnnotations(set({ a1: laptop }), set({ a1: phone }));
    expect(a.notes.a1.text).toBe('written on the laptop');
    const copy = a.notes[conflictId('a1', phone)];
    expect(copy.text).toBe('written on the phone');
    expect(copy.conflictOf).toBe('a1');
    // Both devices end up with exactly the same notes, and merging again changes nothing.
    expect(b.notes).toEqual(a.notes);
    expect(mergeAnnotations(a, b).notes).toEqual(a.notes);
    expect(annotationsHaveNews(a, b)).toBe(false);
  });

  it('the other version stays in the same part as the note', () => {
    const id = newAnnotationId();
    expect(annotationPartOf(conflictId(id, note('x', 5)))).toBe(annotationPartOf(id));
  });

  it('a deletion wins over an older edit, and makes no second version', () => {
    const base = note('to go');
    const edited = editedAnnotation(base, { text: 'edited' }, T0 + 10);
    const deleted = { ...editedAnnotation(base, {}, T0 + 20), deleted: true };
    const m = mergeAnnotations(set({ a1: edited }), set({ a1: deleted }));
    expect(m.notes.a1.deleted).toBe(true);
    expect(Object.keys(m.notes)).toEqual(['a1']);
  });

  it('skips anything in a file that isn’t a note', () => {
    const m = mergeAnnotations(set({}), set({ bad: { text: 1 } as unknown as Annotation, good: note('ok') }));
    expect(Object.keys(m.notes)).toEqual(['good']);
  });
});

describe('telling whether Dropbox needs a save', () => {
  it('a new or newer note is news; the same note is not', () => {
    const base = note('a');
    expect(annotationsHaveNews(set({ a1: base }), null)).toBe(true);
    expect(annotationsHaveNews(set({}), null)).toBe(false);
    expect(annotationsHaveNews(set({ a1: base }), set({ a1: base }))).toBe(false);
    expect(annotationsHaveNews(set({ a1: editedAnnotation(base, { text: 'b' }, T0 + 1) }), set({ a1: base }))).toBe(true);
    expect(annotationsHaveNews(set({ a1: base }), set({ a1: editedAnnotation(base, { text: 'b' }, T0 + 1) }))).toBe(false);
  });
});

describe('the 16 parts', () => {
  it('splits by the first character of the id and puts them back together', () => {
    const all = set({ '0abc': note('zero'), f123: note('f'), '0def': note('zero too') });
    const parts = splitAnnotations(all);
    expect(Object.keys(parts)).toHaveLength(16);
    expect(Object.keys(parts['0'].notes).sort()).toEqual(['0abc', '0def']);
    expect(Object.keys(parts.f.notes)).toEqual(['f123']);
    expect(joinAnnotations(Object.values(parts)).notes).toEqual(all.notes);
  });

  it('new ids are 16 hex characters', () => {
    expect(newAnnotationId()).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('tags', () => {
  it('are trimmed, lower-case, hyphenated and listed once', () => {
    expect(cleanTags(['  Gender ', '#gender', 'Panel Transition', ''])).toEqual(['gender', 'panel-transition']);
    expect(parseTags('framing, Chapter 3,, framing')).toEqual(['framing', 'chapter-3']);
  });
});

describe('finding notes', () => {
  it('files issue notes by issue and series, and series notes by series', () => {
    const index = indexAnnotations(
      set({
        a: note('issue note', T0 + 2),
        b: { anchor: { kind: 'series', key: 'saga' }, text: 'series note', createdAt: T0, updatedAt: T0 + 1, tags: ['run'] },
        c: { ...note('gone', T0 + 3), deleted: true },
      }),
      new Map(),
    );
    expect(index.all.map((e) => e.id)).toEqual(['a', 'b']);
    expect(index.byIssue.get('saga#1')).toEqual(['a']);
    expect(index.bySeries.get('saga')).toEqual(['b']);
    expect(index.inSeries.get('saga')).toBe(2);
    expect(index.tags).toEqual([{ tag: 'run', count: 1 }]);
  });

  it('an issue note follows its file into another series', () => {
    const index = indexAnnotations(set({ a: note('moved') }), new Map([['id:1', 'saga-deluxe#1']]));
    expect(index.byIssue.get('saga-deluxe#1')).toEqual(['a']);
    expect(index.inSeries.get('saga-deluxe')).toBe(1);
  });

  it('matches every word, ignoring case and accents', () => {
    const n = note('The Café scene mirrors issue 3', T0, { tags: ['framing'] });
    expect(noteMatches(n, 'Saga #1', 'cafe MIRRORS')).toBe(true);
    expect(noteMatches(n, 'Saga #1', 'framing saga')).toBe(true);
    expect(noteMatches(n, 'Saga #1', 'cafe missing')).toBe(false);
  });
});
