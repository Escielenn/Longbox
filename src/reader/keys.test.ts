import { describe, expect, it } from 'vitest';
import { GO_TO_PAGE, LIBRARY_KEYS, READER_KEYS, readerAction } from './keys';

describe('reader keys', () => {
  it('gives each key one job', () => {
    const all = READER_KEYS.flatMap((k) => k.keys);
    expect(new Set(all).size).toBe(all.length);
  });

  it('maps keys to what they do, in either case', () => {
    expect(readerAction('ArrowRight')).toBe('right');
    expect(readerAction('ArrowLeft')).toBe('left');
    expect(readerAction(' ')).toBe('forward');
    expect(readerAction('PageDown')).toBe('forward');
    expect(readerAction('f')).toBe('fullscreen');
    expect(readerAction('F')).toBe('fullscreen');
    expect(readerAction('w')).toBe('fit');
    expect(readerAction('?')).toBe('help');
    expect(readerAction('Escape')).toBe('escape');
  });

  it('has the notes keys only while notes are turned on', () => {
    expect(readerAction('n')).toBe('notes');
    expect(readerAction('O')).toBe('boxes');
    expect(readerAction('n', false)).toBeNull();
    expect(readerAction('o', false)).toBeNull();
  });

  it('leaves digits to going to a page, and other keys alone', () => {
    for (const d of '0123456789') expect(readerAction(d)).toBeNull();
    expect(readerAction('x')).toBeNull();
    expect(readerAction('Enter')).toBeNull();
  });

  it('describes every shortcut it lists', () => {
    for (const k of [...READER_KEYS, GO_TO_PAGE, ...LIBRARY_KEYS]) {
      expect(k.show.length).toBeGreaterThan(0);
      expect(k.what.trim()).not.toBe('');
    }
  });
});
