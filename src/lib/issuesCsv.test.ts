import { describe, expect, it } from 'vitest';
import { issuesCsv } from './issuesCsv';
import { buildLibrary } from './library';
import type { FileEntry, IssueNote } from './types';

function file(path: string): FileEntry {
  return { id: `id:${path}`, path, pathLower: path.toLowerCase(), name: path.split('/').pop()!, size: 1000, hash: `hash:${path}`, modified: '2026-01-01T00:00:00Z', root: '/Comics' };
}

describe('the spreadsheet of every issue (F10)', () => {
  it('lists each comic with what you noted, and issues you have only in print', () => {
    const files = [file('/Comics/Image/Saga (2012)/Saga 001 (2012).cbz'), file('/Comics/Image/Saga (2012)/Saga 003 (2012).cbz')];
    const notes: Record<string, IssueNote> = {};
    const first = buildLibrary({ files, meta: {}, reading: {}, comicOverrides: {}, seriesOverrides: {}, cv: {}, gapStart: 'one' });
    const saga = first.series[0];
    notes[`${saga.key}#1`] = { rating: 5, updatedAt: 1 };
    notes[`${saga.key}#2`] = { print: true, updatedAt: 1 };
    const readAt = new Date(2026, 9, 18, 21).getTime();
    const library = buildLibrary({
      files,
      meta: {},
      reading: { [files[0].id]: { read: true, page: 20, pages: 21, updatedAt: readAt, readAt } },
      comicOverrides: { [files[1].id]: { title: 'Chapter, “Three”', updatedAt: 1 } },
      seriesOverrides: {},
      cv: {},
      gapStart: 'one',
      notes,
    });
    const rows = issuesCsv(library, notes).split('\n');
    expect(rows[0]).toBe('Series,Volume,Publisher,Issue,Title,Cover date,In your folders,Read,Finished on,Page reached,Pages,Rating,Own in print,Read elsewhere,Bookmarks,File,ComicVine issue');
    expect(rows).toHaveLength(4);
    expect(rows[1]).toBe('Saga,2012,Image,1,,2012,yes,yes,2026-10-18,21,21,5,,,,/Comics/Image/Saga (2012)/Saga 001 (2012).cbz,');
    expect(rows[2]).toMatch(/^Saga,.*,3,"Chapter, “Three”",2012,yes,/);
    expect(rows[3]).toMatch(/^Saga,.*,2,,,,,,,,,yes,,,,$/);
  });
});
