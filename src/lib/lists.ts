/**
 * Reading lists and your own storyline orders: making list items from your
 * comics or a CBL file, putting entries in a chosen order, and writing a list
 * back out as CBL to take to another app.
 */
import type { CblList } from './cbl';
import type { ReadingListItem } from './types';

/** A short random id, unique enough within one list (or among your lists). */
export function newId(length = 10): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
}

export type NewListItem = Omit<ReadingListItem, 'id'>;

/** What a list needs to know about one of your comics to find it again, even after a rename. */
export function itemFromComic(comic: {
  id: string;
  seriesName: string;
  number: string | null;
  year: number | null;
  cvIssueId: number | null;
  seriesStart?: number | null;
  cvSeriesId?: number | null;
}): NewListItem {
  return {
    series: comic.seriesName,
    number: comic.number,
    volume: comic.seriesStart ?? null,
    year: comic.year,
    cvIssueId: comic.cvIssueId,
    cvSeriesId: comic.cvSeriesId ?? null,
    f: comic.id,
  };
}

export function itemsFromCbl(list: CblList): NewListItem[] {
  return list.books.map((b) => ({
    series: b.series,
    number: b.number,
    volume: b.volume,
    year: b.year,
    cvIssueId: b.cvIssueId,
    cvSeriesId: b.cvSeriesId,
  }));
}

/** Give new items ids, unique within the list they join. */
export function withIds(items: NewListItem[], taken: Iterable<string> = []): ReadingListItem[] {
  const used = new Set(taken);
  return items.map((item) => {
    let id = newId(8);
    while (used.has(id)) id = newId(8);
    used.add(id);
    return { ...item, id };
  });
}

/** Two items naming the same issue (by ComicVine id, file, or series and number). */
export function sameIssue(a: NewListItem, b: NewListItem): boolean {
  if (a.cvIssueId && b.cvIssueId) return a.cvIssueId === b.cvIssueId;
  if (a.f && b.f && a.f === b.f) return true;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
  return norm(a.series) === norm(b.series) && (a.number ?? '') === (b.number ?? '') && (a.volume ?? null) === (b.volume ?? null);
}

/**
 * Entries in a chosen order: the ones the order names in its order, and any
 * it doesn't (an issue added to the storyline since) right after the entry
 * that comes before them in the usual order.
 */
export function applyOrder<T>(entries: T[], keys: string[] | undefined, keyOf: (entry: T) => string): T[] {
  if (!keys?.length) return entries;
  const rank = new Map(keys.map((k, i) => [k, i]));
  let last = -1;
  const ranked = entries.map((e, i) => {
    const r = rank.get(keyOf(e));
    if (r != null) last = r;
    // Unnamed entries sit just after the last named one before them, keeping their own order.
    return { e, at: r ?? last + 0.5, i };
  });
  return ranked.sort((a, b) => a.at - b.at || a.i - b.i).map((x) => x.e);
}

/** Move one key to a new place in a list of keys. */
export function moveKey(keys: string[], key: string, to: number): string[] {
  const from = keys.indexOf(key);
  if (from < 0) return keys;
  const next = keys.slice();
  next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, key);
  return next;
}

const XML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => XML_ESCAPES[c]);

/** A list as a CBL file, the format ComicRack, Kavita and Komga read. */
export function toCbl(name: string, items: ReadingListItem[]): string {
  const books = items.map((i) => {
    const attrs = [`Series="${esc(i.series)}"`, `Number="${esc(i.number ?? '')}"`];
    if (i.volume) attrs.push(`Volume="${i.volume}"`);
    if (i.year) attrs.push(`Year="${i.year}"`);
    const db = i.cvIssueId ? `\n      <Database Name="cv" Series="${i.cvSeriesId ?? ''}" Issue="${i.cvIssueId}" />\n    ` : '';
    return db ? `    <Book ${attrs.join(' ')}>${db}</Book>` : `    <Book ${attrs.join(' ')} />`;
  });
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<ReadingList xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">',
    `  <Name>${esc(name)}</Name>`,
    `  <NumIssues>${items.length}</NumIssues>`,
    '  <Books>',
    ...books,
    '  </Books>',
    '</ReadingList>',
    '',
  ].join('\n');
}
