import { describe, expect, it } from 'vitest';
import { buildLibrary } from './library';
import { editPatch, type EditForm } from './editComic';
import type { ComicOverride, FileEntry } from './types';

const form = (patch: Partial<EditForm> = {}): EditForm => ({
  series: 'Batman',
  number: '',
  volumeYear: '',
  title: '',
  publisher: 'DC',
  creators: { writer: 'Tom King' },
  ...patch,
});

describe('editPatch (D3)', () => {
  it('saves nothing when nothing changed', () => {
    expect(editPatch(form(), form())).toEqual({});
  });

  it('saves only the fields you changed', () => {
    expect(editPatch(form(), form({ number: ' 3 ' }))).toEqual({ number: '3' });
    expect(editPatch(form({ title: 'Old' }), form({ title: '' }))).toEqual({ title: undefined });
  });

  it('files by the new name when you rename the series', () => {
    expect(editPatch(form(), form({ series: 'Batman Beyond' }))).toEqual({ series: 'Batman Beyond', seriesKey: undefined });
  });

  it('writes every creator role when one changes', () => {
    expect(editPatch(form(), form({ creators: { writer: 'Tom King, Mitch Gerads' } })).creators).toEqual({ writer: ['Tom King', 'Mitch Gerads'] });
  });

  it('leaves an issue in the series it was moved to after fixing its number', () => {
    const fe = (id: string, path: string): FileEntry => ({ id, path, pathLower: path.toLowerCase(), name: path.split('/').pop()!, size: 1, hash: `h-${id}`, modified: '', root: '/C' });
    const files = [fe('b1', '/C/Batman (2016)/Batman 001 (2016).cbz'), fe('x', '/C/Inbox/Bat-Man Rebirth 003.cbz')];
    const base = { files, meta: {}, reading: {}, seriesOverrides: {}, cv: {}, gapStart: 'one' as const };
    const moved: ComicOverride = { seriesKey: 'batman|2016|', series: 'Batman', updatedAt: 1 };
    const lib = buildLibrary({ ...base, comicOverrides: { x: moved } });
    const c = lib.byId.get('x')!;
    const opened = form({ series: moved.series!, number: c.number ?? '', title: c.title ?? '', publisher: c.publisher ?? '' });
    const patch = editPatch(opened, { ...opened, number: '3' });
    // What patchComicOverrides makes of it: the patch over the existing record.
    const next: ComicOverride = { ...moved, ...patch, updatedAt: 2 };
    expect(buildLibrary({ ...base, comicOverrides: { x: next } }).byId.get('x')!.seriesKey).toBe('batman|2016|');
  });
});
