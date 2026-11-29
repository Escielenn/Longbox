/** [[Links]] in notes, saved views, notes on runs of issues. */
import { describe, expect, it } from 'vitest';
import { indexAnnotations, noteRun, runAnchor, runWords } from './annotations';
import { describePlace, issueKeyWords, placeKey } from './annotationExport';
import type { Comic, Library } from './library';
import { mergeSettings } from './merge';
import { finishLink, linkBeingTyped, noteLinkIndex, noteLinkNames, notesAbout, resolveLink, splitLinks, suggestLinks } from './noteLinks';
import { cleanNoteViews, viewFilter } from './noteViews';
import type { Annotation, SyncedSettings } from './types';

const saga1 = { id: 'id:1', number: '1', numberValue: 1, label: 'Saga #1', noteKey: 'saga#1', seriesKey: 'saga' } as unknown as Comic;
const saga2 = { id: 'id:2', number: '2', numberValue: 2, label: 'Saga #2', noteKey: 'saga#2', seriesKey: 'saga' } as unknown as Comic;
const library = {
  series: [{ key: 'saga', name: 'Saga', volumeLabel: '2012', comics: [saga1, saga2] }],
  characters: [{ key: 'hazel', name: 'Hazel' }],
  creators: [{ key: 'brian k vaughan', name: 'Brian K. Vaughan' }],
  storylines: [{ key: 'cv-1', name: 'Saga Chapter One' }],
  seriesByKey: new Map([['saga', { key: 'saga', name: 'Saga', volumeLabel: '2012', comics: [saga1, saga2], publisher: 'Image', years: [2012, 2018], creators: {} }]]),
  charactersByKey: new Map(),
} as unknown as Library;

const T0 = 1_000_000;
function note(text: string, extra: Partial<Annotation> = {}, at = T0): Annotation {
  return { anchor: { kind: 'issue', key: 'saga#2', f: 'id:2' }, text, createdAt: T0, updatedAt: at, ...extra };
}

describe('links in notes', () => {
  it('finds the names a note links to, each once', () => {
    expect(noteLinkNames('See [[Saga #1]] and [[ Hazel ]], again [[Saga #1]]. Not [[a\nb]] or [[]].')).toEqual(['Saga #1', 'Hazel']);
    expect(splitLinks('a [[B]] c')).toEqual(['a ', 'B', ' c']);
  });

  it('links issues, series, characters, creators and storylines by name, in any case', () => {
    expect(resolveLink(library, 'saga #1')).toMatchObject({ id: 'issue:saga#1', kind: 'issue', comic: saga1 });
    expect(resolveLink(library, 'Saga No. 2')?.id).toBe('issue:saga#2');
    expect(resolveLink(library, 'Saga (2012) #2')?.id).toBe('issue:saga#2');
    expect(resolveLink(library, 'Saga')).toMatchObject({ id: 'series:saga', route: { name: 'seriesDetail', key: 'saga' } });
    expect(resolveLink(library, 'HAZEL')).toMatchObject({ id: 'character:hazel', route: { name: 'characterDetail', key: 'hazel' } });
    expect(resolveLink(library, 'Brian K. Vaughan')?.id).toBe('creator:brian k vaughan');
    expect(resolveLink(library, 'Saga Chapter One')?.id).toBe('storyline:cv-1');
    expect(resolveLink(library, 'Nobody')).toBeNull();
  });

  it('offers names while a link is typed, issues first, and finishes it', () => {
    expect(suggestLinks(library, 'sag').map((t) => t.name)).toEqual(['Saga #1', 'Saga #2', 'Saga', 'Saga Chapter One']);
    expect(suggestLinks(library, 'h')).toEqual([]);
    const text = 'Compare [[haz';
    expect(linkBeingTyped(text, text.length)).toEqual({ typed: 'haz', start: 8 });
    expect(linkBeingTyped('Done [[Hazel]] here', 19)).toBeNull();
    expect(finishLink(text, text.length, 'Hazel')).toEqual({ text: 'Compare [[Hazel]]', caret: 17 });
    expect(finishLink('a [[ha]] b', 6, 'Hazel')).toEqual({ text: 'a [[Hazel]] b', caret: 11 });
  });

  it('lists the notes that link to each thing, and counts them as about a subject', () => {
    const notes = {
      a: note('Echoes [[Saga #1]] and [[Hazel]].', {}, T0 + 2),
      b: note('Nothing linked.', { subjects: [{ kind: 'character', key: 'hazel', name: 'Hazel' }] }, T0 + 1),
      c: note('[[Unknown]]'),
    };
    const index = indexAnnotations({ version: 1, notes }, new Map());
    const links = noteLinkIndex(index, library);
    expect(links.get('issue:saga#1')).toEqual(['a']);
    expect(links.get('character:hazel')).toEqual(['a']);
    expect(notesAbout(index, library, 'character:hazel')).toEqual(['a', 'b']);
  });
});

describe('notes on a run of issues', () => {
  it('keeps the issues each once, and is on each issue and on the series', () => {
    expect(noteRun(runAnchor('saga', ['1', '2', '2', '3']))).toEqual(['1', '2', '3']);
    expect(noteRun({ kind: 'series', key: 'saga' })).toBeNull();
    expect(noteRun({ kind: 'series', key: 'saga', issues: ['x#1' as string, 5 as unknown as string] })).toBeNull();
    const index = indexAnnotations({ version: 1, notes: { r: note('Arc', { anchor: runAnchor('saga', ['1', '2']) }) } }, new Map());
    expect(index.byIssue.get('saga#1')).toEqual(['r']);
    expect(index.byIssue.get('saga#2')).toEqual(['r']);
    expect(index.bySeries.get('saga')).toEqual(['r']);
    expect(index.inSeries.get('saga')).toBe(1);
  });

  it('is described as its issues for export', () => {
    const index = indexAnnotations({ version: 1, notes: { r: note('Arc', { anchor: runAnchor('saga', ['1', '2', '3']) }) } }, new Map());
    const place = describePlace(index.all[0].note, index.all[0].place, library, new Map());
    expect(place).toMatchObject({ kind: 'run', label: 'Saga #1–#3', run: ['1', '2', '3'] });
    expect(place.cite?.series).toBe('Saga');
    expect(placeKey({ id: 'r', note: index.all[0].note, place })).toBe('run:saga:1,2,3');
    expect(runWords(['#4'])).toBe('#4');
    expect(issueKeyWords('@ANNUAL')).toBe('ANNUAL');
  });
});

describe('saved views', () => {
  it('keeps named views with known parts, each id once', () => {
    expect(
      cleanNoteViews([
        { id: 'a', name: ' Hazel quotes ', subject: 'character:hazel', kind: 'quote', extra: 1 },
        { id: 'a', name: 'Again' },
        { id: 'b', name: '' },
        { id: 'c', name: 'Odd', kind: 'planet', q: '  birth ' },
        'nope',
      ]),
    ).toEqual([
      { id: 'a', name: 'Hazel quotes', subject: 'character:hazel', kind: 'quote' },
      { id: 'c', name: 'Odd', q: 'birth' },
    ]);
    expect(viewFilter({ q: ' birth ' })).toBe(viewFilter({ q: 'birth', kind: undefined }));
  });

  it('sync with the other settings, the newer list winning', () => {
    const base: SyncedSettings = { roots: [], gapStart: 'one', updatedAt: 1, changedAt: {} } as unknown as SyncedSettings;
    const local = { ...base, noteViews: [{ id: 'a', name: 'Mine' }], changedAt: { noteViews: 5 }, updatedAt: 5 };
    const remote = { ...base, noteViews: [{ id: 'b', name: 'Theirs' }], changedAt: { noteViews: 9 }, updatedAt: 9 };
    expect(mergeSettings(local, remote).noteViews).toEqual([{ id: 'b', name: 'Theirs' }]);
    expect(mergeSettings({ ...local, changedAt: { noteViews: 10 } }, { ...remote, noteViews: undefined }).noteViews).toEqual([{ id: 'a', name: 'Mine' }]);
    expect(mergeSettings({ ...local, changedAt: { noteViews: 1 } }, { ...remote, noteViews: undefined }).noteViews).toBeUndefined();
  });
});
