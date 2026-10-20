/**
 * A spreadsheet of every issue: each comic in your folders, and each issue
 * you have only in print or read some other way, with what you've noted
 * about it. Opens in any spreadsheet app.
 */
import { naturalCompare } from './naturalSort';
import { noteKey, type Library } from './library';
import { dayStamp, toCsv } from './saveFile';
import type { IssueNote } from './types';

const HEADER = [
  'Series',
  'Volume',
  'Publisher',
  'Issue',
  'Title',
  'Cover date',
  'In your folders',
  'Read',
  'Finished on',
  'Page reached',
  'Pages',
  'Rating',
  'Own in print',
  'Read elsewhere',
  'Bookmarks',
  'File',
  'ComicVine issue',
];

const yes = (b: boolean | undefined | null) => (b ? 'yes' : '');

function coverDate(year: number | null, month: number | null): string {
  if (!year) return '';
  return month ? `${year}-${String(month).padStart(2, '0')}` : String(year);
}

export function issuesCsv(library: Library, notes: Record<string, IssueNote>): string {
  const rows: Array<Array<string | number | null>> = [HEADER];
  const series = [...library.series].sort((a, b) => naturalCompare(a.name, b.name) || naturalCompare(a.volumeLabel ?? '', b.volumeLabel ?? ''));
  for (const s of series) {
    for (const c of s.comics) {
      const r = c.reading;
      rows.push([
        s.name,
        s.volumeLabel ?? '',
        c.publisher ?? s.publisher ?? '',
        c.number ?? '',
        c.title ?? '',
        coverDate(c.year, c.month),
        'yes',
        c.status === 'read' || c.note?.read ? 'yes' : c.status === 'reading' ? 'started' : '',
        r?.read && r.readAt ? dayStamp(r.readAt) : '',
        r && r.page > 0 ? r.page + 1 : '',
        c.pages ?? '',
        c.rating ?? '',
        yes(c.print),
        yes(c.note?.read),
        c.bookmarks.length || '',
        c.file.path,
        c.cvIssueId ?? '',
      ]);
    }
    // Issues of the run with no file here, that you own in print, read some other way or rated.
    for (const cell of s.run.missing) {
      const n = notes[noteKey(s.key, cell.key)];
      if (!n || !(n.print || n.read || n.rating)) continue;
      rows.push([s.name, s.volumeLabel ?? '', s.publisher ?? '', cell.label.replace(/^#/, ''), '', '', '', yes(n.read), '', '', '', n.rating ?? '', yes(n.print), yes(n.read), '', '', '']);
    }
  }
  return toCsv(rows);
}
