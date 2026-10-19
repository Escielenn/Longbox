/**
 * Reads CBL reading lists: the ComicRack format that community reading
 * orders are shared in (and Kavita and Komga import). A list is a name and an
 * ordered set of books, each naming its series, issue number and series year,
 * often with the ComicVine ids of the series and issue.
 *
 * Like comicInfo.ts, a small tolerant extractor rather than DOMParser, so it
 * runs anywhere and copes with the hand-edited files that circulate.
 */

export interface CblBook {
  series: string;
  number: string;
  /** The series' start year (ComicRack calls it Volume), when given. */
  volume: number | null;
  /** The issue's own year, when given. */
  year: number | null;
  cvSeriesId: number | null;
  cvIssueId: number | null;
}

export interface CblList {
  name: string;
  books: CblBook[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(s: string): string {
  return s
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e: string) => {
      const k = e.toLowerCase();
      if (k.startsWith('#x')) return String.fromCodePoint(parseInt(k.slice(2), 16));
      if (k.startsWith('#')) return String.fromCodePoint(parseInt(k.slice(1), 10));
      return ENTITIES[k] ?? m;
    })
    .trim();
}

function attrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([A-Za-z_][\w.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g)) out[m[1].toLowerCase()] = decode(m[3] ?? m[4] ?? '');
  return out;
}

function int(s: string | undefined): number | null {
  if (!s) return null;
  const n = parseInt(s, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Thrown for a file that isn't a reading list at all. */
export class CblError extends Error {}

export function parseCbl(xml: string): CblList {
  const text = xml.replace(/^﻿/, '').replace(/<!--[\s\S]*?-->/g, '');
  if (!/<ReadingList\b/i.test(text)) throw new CblError('This isn’t a CBL reading list.');
  const booksAt = text.search(/<Books\b/i);
  const head = booksAt >= 0 ? text.slice(0, booksAt) : text;
  const name = decode(/<Name>([\s\S]*?)<\/Name>/i.exec(head)?.[1] ?? '') || 'Reading list';
  const books: CblBook[] = [];
  for (const m of text.matchAll(/<Book\b([^>]*?)(?:\/>|>([\s\S]*?)<\/Book\s*>)/gi)) {
    const a = attrs(m[1]);
    const series = a.series ?? '';
    const number = a.number ?? '';
    if (!series || !number) continue;
    let cvSeriesId: number | null = null;
    let cvIssueId: number | null = null;
    for (const d of (m[2] ?? '').matchAll(/<Database\b([^>]*?)\/?>/gi)) {
      const db = attrs(d[1]);
      if ((db.name ?? '').toLowerCase() === 'cv') {
        cvSeriesId = int(db.series);
        cvIssueId = int(db.issue);
      }
    }
    books.push({ series, number, volume: int(a.volume), year: int(a.year), cvSeriesId, cvIssueId });
  }
  if (!books.length) throw new CblError('That reading list has no books in it.');
  return { name, books };
}
