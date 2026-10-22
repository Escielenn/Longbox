/** Jumping through a list by letter: which letter a name files under, and where a letter lands. */
import { describe, expect, it } from 'vitest';
import { firstOfEachLetter, initialLetter, letterAt, LETTERS, nearestLetter } from './letters';

describe('letters', () => {
  it('files a name under its first letter, accents set aside, and anything else under #', () => {
    expect(['Saga', 'saga', ' Élan', 'Ōkami', '100 Bullets', '(Untitled)', 'ドラゴンボール', '', 'Æon Flux'].map(initialLetter)).toEqual(['S', 'S', 'E', 'O', '#', '#', '#', '#', '#']);
  });

  it('lands on the letter, or the next one with something under it, or the last one before', () => {
    const present = new Set(['#', 'B', 'D', 'X']);
    expect(nearestLetter('B', present)).toBe('B');
    expect(nearestLetter('A', present)).toBe('B');
    expect(nearestLetter('E', present)).toBe('X');
    expect(nearestLetter('Z', present)).toBe('X');
    expect(nearestLetter('#', present)).toBe('#');
    expect(nearestLetter('?', present)).toBeNull();
    expect(nearestLetter('A', new Set())).toBeNull();
  });

  it('reads the letter under a point on the rail, top to bottom', () => {
    expect(letterAt(0)).toBe('#');
    expect(letterAt(-3)).toBe('#');
    expect(letterAt(1.5 / LETTERS.length)).toBe('A');
    expect(letterAt(0.999)).toBe('Z');
    expect(letterAt(1)).toBe('Z');
    expect(LETTERS).toHaveLength(27);
  });

  it('finds the first entry of each letter in a list in order', () => {
    const names = ['100 Bullets', 'Batman', 'Black Hammer', 'Daredevil', 'Descender'];
    expect([...firstOfEachLetter(names, initialLetter)]).toEqual([
      ['#', '100 Bullets'],
      ['B', 'Batman'],
      ['D', 'Daredevil'],
    ]);
  });
});
