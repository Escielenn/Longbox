/** Small helpers the library's parts share: sorting, dates, creator names and keys. */
import type { Comic, Series } from '../library';
import { naturalCompare } from '../naturalSort';
import type { FileEntry } from '../types';

export function bookmarkKey(fileId: string, page: number): string {
  return `${fileId}@${page}`;
}

export function newer<T extends { updatedAt: number }>(a: T | null | undefined, b: T | null | undefined): T | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return b.updatedAt > a.updatedAt ? b : a;
}

export function mostCommon(values: Array<string | null | undefined>): string | null {
  const counts = new Map<string, number>();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: string | null = null;
  let bestN = 0;
  for (const [v, n] of counts) if (n > bestN) { best = v; bestN = n; }
  return best;
}

export function compareComics(a: Comic, b: Comic): number {
  const av = a.numberValue ?? Number.POSITIVE_INFINITY;
  const bv = b.numberValue ?? Number.POSITIVE_INFINITY;
  if (av !== bv) return av - bv;
  if ((a.year ?? 0) !== (b.year ?? 0)) return (a.year ?? 0) - (b.year ?? 0);
  if ((a.month ?? 0) !== (b.month ?? 0)) return (a.month ?? 0) - (b.month ?? 0);
  return naturalCompare(a.file.name, b.file.name);
}

/** Names from two lists, the first list's spelling winning, without repeats. */
export function mergeNames(a: string[] | undefined, b: string[] | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of [...(a ?? []), ...(b ?? [])]) {
    const k = creatorKey(n);
    if (k && !seen.has(k)) {
      seen.add(k);
      out.push(n);
    }
  }
  return out;
}

/** The year a series started, from its volume label or its earliest issue. */
export function startYear(s: Series): number | null {
  if (s.volumeLabel && /^\d{4}$/.test(s.volumeLabel)) return parseInt(s.volumeLabel, 10);
  return s.years?.[0] ?? null;
}

export function yearOf(date: string | null | undefined): number | null {
  const y = date ? parseInt(date.slice(0, 4), 10) : NaN;
  return Number.isFinite(y) && y > 1800 ? y : null;
}

/** Where a comic falls in time, for ordering issues that only tags put together. */
export function comicDate(c: Comic): string {
  return c.year ? `${c.year}-${String(c.month ?? 1).padStart(2, '0')}` : '9999';
}

export const creatorKeys = new Map<string, string>();

/** The key a creator or character is filed under (remembered: every rebuild asks for tens of thousands). */
export function creatorKey(name: string): string {
  let key = creatorKeys.get(name);
  if (key === undefined) {
    key = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (creatorKeys.size > 100_000) creatorKeys.clear();
    creatorKeys.set(name, key);
  }
  return key;
}

/** Index creators by surname, the way a book index does. */
export function surnameSort(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return name;
  const suffix = /^(jr\.?|sr\.?|ii|iii|iv)$/i.test(parts[parts.length - 1]) ? parts.pop() : '';
  const last = parts.pop()!;
  return `${last} ${parts.join(' ')} ${suffix}`.trim();
}

export function sortableName(name: string): string {
  return name.replace(/^(the|a|an)\s+/i, '');
}

/**
 * When a file was added to the library: when Longbox first saw it, or for an
 * entry from before that was kept, when its contents were last saved. 0 when
 * neither can be read.
 */
export function fileAddedAt(f: Pick<FileEntry, 'added' | 'modified'>): number {
  return Date.parse(f.added ?? f.modified) || 0;
}
