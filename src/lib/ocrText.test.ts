import { describe, expect, it } from 'vitest';
import { cleanOcrText } from './ocrText';

describe('text read from a balloon', () => {
  it('joins its lines into one quotation', () => {
    expect(cleanOcrText('I NEVER ASKED TO BE A\nHERO. I JUST WANTED TO\nGO HOME!\n')).toBe('I NEVER ASKED TO BE A HERO. I JUST WANTED TO GO HOME!');
  });

  it('puts a word split across lines back together, but keeps a dash', () => {
    expect(cleanOcrText("YOU THINK THIS IS OVER? IT'S\nONLY THE BEGIN-\nNING, MY FRIEND...\n")).toBe("YOU THINK THIS IS OVER? IT'S ONLY THE BEGINNING, MY FRIEND...");
    expect(cleanOcrText('BORN --\nAND HOW THEY DIED.')).toBe('BORN -- AND HOW THEY DIED.');
  });

  it('reads a lone bar as I and drops the outline', () => {
    expect(cleanOcrText('( THIS IS THE STORY OF HOW | WAS\n\\ _ /\nBORN. |')).toBe('THIS IS THE STORY OF HOW I WAS BORN.');
    expect(cleanOcrText('| ,\n~~\n')).toBe('');
    expect(cleanOcrText('| THINK SO.')).toBe('I THINK SO.');
  });

  it('is empty when nothing was read', () => {
    expect(cleanOcrText('')).toBe('');
    expect(cleanOcrText(' \n|\n—\n')).toBe('');
  });
});
