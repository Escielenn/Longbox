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

/**
 * A list's items in order: by place, then (two devices adding at once) the
 * one added first, then id. Items saved before places go by position.
 */
export function sortItems(items: ReadingListItem[]): ReadingListItem[] {
  return items
    .map((item, i) => ({ item, pos: item.pos ?? i }))
    .sort((a, b) => a.pos - b.pos || (a.item.at ?? 0) - (b.item.at ?? 0) || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0))
    .map((x) => x.item);
}

/** The same items, each with its place written down (lists saved before places go by position). */
export function withPlaces(items: ReadingListItem[]): ReadingListItem[] {
  return items.some((item) => item.pos == null) ? sortItems(items.map((item, i) => (item.pos == null ? { ...item, pos: i } : item))) : items;
}

/** New items for the end of a list: ids unique within it (taken-out ones included), places after the last. */
export function newItems(items: NewListItem[], list: { items: ReadingListItem[]; removed?: Record<string, number> } | null, now: number): ReadingListItem[] {
  const used = new Set([...(list?.items ?? []).map((i) => i.id), ...Object.keys(list?.removed ?? {})]);
  let pos = (list?.items ?? []).reduce((n, item, i) => Math.max(n, item.pos ?? i), -1) + 1;
  return items.map((item) => {
    let id = newId(8);
    while (used.has(id)) id = newId(8);
    used.add(id);
    return { ...item, id, pos: pos++, at: now };
  });
}

/** Two items naming the same issue (by ComicVine id, file, or series and number). */
export function sameIssue(a: NewListItem, b: NewListItem): boolean {
  if (a.cvIssueId && b.cvIssueId) return a.cvIssueId === b.cvIssueId;
  if (a.f && b.f && a.f === b.f) return true;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
  return norm(a.series) === norm(b.series) && (a.number ?? '') === (b.number ?? '') && (a.volume ?? null) === (b.volume ?? null);
}

/** Items not already among `existing`, each issue once (a CBL can name one twice). */
export function freshItems<T extends NewListItem>(items: T[], existing: NewListItem[] = []): T[] {
  const out: T[] = [];
  for (const item of items) if (!existing.some((x) => sameIssue(x, item)) && !out.some((x) => sameIssue(x, item))) out.push(item);
  return out;
}

/**
 * Move an item to sit between two others (null: the start or the end). Only
 * the moved item changes, so moves made on two devices at once both stand.
 */
export function placeItem(items: ReadingListItem[], itemId: string, place: { after: string | null; before: string | null }, now: number): ReadingListItem[] {
  const sorted = sortItems(items).map((item, i) => (item.pos == null ? { ...item, pos: i } : item));
  const moving = sorted.find((i) => i.id === itemId);
  if (!moving) return items;
  let rest = sorted.filter((i) => i !== moving);
  const find = (id: string | null) => (id ? rest.find((i) => i.id === id) : undefined);
  let prev = find(place.after);
  let next = find(place.before);
  // No room between them (two items with one place, say): number them all afresh first.
  if (prev && next && !(next.pos! - prev.pos! > 1e-6)) {
    rest = rest.map((item, i) => (item.pos === i ? item : { ...item, pos: i, movedAt: now }));
    prev = find(place.after);
    next = find(place.before);
  }
  const pos = prev && next ? (prev.pos! + next.pos!) / 2 : prev ? prev.pos! + 1 : next ? next.pos! - 1 : moving.pos!;
  return sortItems([...rest, { ...moving, pos, movedAt: now }]);
}

/**
 * Entries in a chosen order: the ones the order names in its order, and any
 * it doesn't (an issue added to the storyline since) right after the entry
 * that comes before them in the usual order.
 */
export function applyOrder<T>(entries: T[], keys: string[] | undefined, keyOf: (entry: T) => string | string[]): T[] {
  if (!keys?.length) return entries;
  const rank = new Map(keys.map((k, i) => [k, i]));
  // An entry can go by more than one key (a comic keyed by its file, then by its ComicVine issue).
  const rankOf = (e: T) => {
    for (const k of ([] as string[]).concat(keyOf(e))) {
      const r = rank.get(k);
      if (r != null) return r;
    }
    return undefined;
  };
  let last = -1;
  const ranked = entries.map((e, i) => {
    const r = rankOf(e);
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
