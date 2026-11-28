/** Notes and marginalia: merging copies from several devices, the parts they're saved in, and finding them. */
import { describe, expect, it } from 'vitest';
import {
  annotationPartOf,
  annotationsHaveNews,
  cleanRect,
  cleanTags,
  conflictId,
  editedAnnotation,
  indexAnnotations,
  joinAnnotations,
  mergeAnnotations,
  newAnnotationId,
  noteMatches,
  notePage,
  noteRect,
  notesByPage,
  parseTags,
  rectFromCorners,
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

describe('notes on pages and boxes', () => {
  const onPage = (page: unknown, rect?: unknown) => note('x', T0, { anchor: { kind: 'issue', key: 'saga#1', page, rect } as never });

  it('knows the page a note is on, and ignores a page that makes no sense', () => {
    expect(notePage(note('x'))).toBeNull();
    expect(notePage(onPage(4))).toBe(4);
    expect(notePage(onPage(-1))).toBeNull();
    expect(notePage(onPage(2.5))).toBeNull();
    expect(notePage(onPage('3'))).toBeNull();
    expect(notePage(note('x', T0, { anchor: { kind: 'series', key: 'saga' } }))).toBeNull();
  });

  it('keeps a box inside the page, and drops one too small to use', () => {
    expect(cleanRect({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 })).toEqual({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 });
    expect(cleanRect({ x: 0.9, y: -0.5, w: 0.5, h: 0.8 })).toEqual({ x: 0.9, y: 0, w: 0.1, h: 0.8 });
    expect(cleanRect({ x: 0.5, y: 0.5, w: 0.001, h: 0.5 })).toBeNull();
    expect(cleanRect({ x: 'a', y: 0, w: 1, h: 1 })).toBeNull();
    expect(cleanRect(null)).toBeNull();
  });

  it('only gives a box for a note that is on a page', () => {
    expect(noteRect(onPage(3, { x: 0, y: 0, w: 0.5, h: 0.5 }))).toEqual({ x: 0, y: 0, w: 0.5, h: 0.5 });
    expect(noteRect(onPage(undefined, { x: 0, y: 0, w: 0.5, h: 0.5 }))).toBeNull();
    expect(noteRect(onPage(3))).toBeNull();
  });

  it('makes a box from two corners dragged in any direction', () => {
    expect(rectFromCorners(0.6, 0.7, 0.2, 0.1)).toEqual({ x: 0.2, y: 0.1, w: 0.4, h: 0.6 });
    expect(rectFromCorners(0.5, 0.5, 0.502, 0.9)).toBeNull();
  });

  it('lists the live notes on each page', () => {
    const notes = { a: onPage(2), b: onPage(2), c: onPage(5), d: note('whole'), e: { ...onPage(5), deleted: true } };
    const by = notesByPage(['a', 'b', 'c', 'd', 'e'], notes);
    expect([...by.entries()]).toEqual([
      [2, ['a', 'b']],
      [5, ['c']],
    ]);
  });

  it('counts page notes as notes on their issue', () => {
    const index = indexAnnotations(set({ a: onPage(2), b: note('whole') }), new Map());
    expect(index.byIssue.get('saga#1')).toHaveLength(2);
  });

  it('keeps the crop stamp through an edit, and takes it off when asked', () => {
    const n = { ...onPage(2, { x: 0, y: 0, w: 0.5, h: 0.5 }), crop: 5 };
    expect(editedAnnotation(n, { text: 'y' }, T0 + 10).crop).toBe(5);
    expect(editedAnnotation(n, { crop: undefined }, T0 + 10).crop).toBeUndefined();
  });
});
