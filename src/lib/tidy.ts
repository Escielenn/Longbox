/**
 * Library tidying, as pure functions over a built Library:
 *  - series that look like one series split in two (to merge)
 *  - issues you have more than one file of
 *  - series names that could be cleaner
 */
import { comicIssueKey, type Comic, type Library, type Series } from './library';
import { parseSeriesFolder, seriesKey, splitDatePrefix } from './parseFilename';

export interface DuplicateSeries {
  /** Stable id (for "these aren't the same" dismissals). */
  id: string;
  /** The series, most issues first. */
  series: Series[];
  reason: string;
}

export interface DuplicateIssue {
  series: Series;
  label: string;
  comics: Comic[];
}

export interface NameSuggestion {
  series: Series;
  suggestion: string;
  reason: string;
}

/** A name with years, volume words and bracketed tags taken off, for comparing. */
function looseKey(name: string): string {
  return seriesKey(name.replace(/\([^()]*\)|\[[^[\]]*\]/g, ' '))
    .replace(/\b(vol|volume|v)\s*\d+\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}

function numbersOverlap(a: Series, b: Series): boolean {
  const seen = new Set(a.comics.filter((c) => c.number != null).map((c) => c.numberValue));
  return b.comics.some((c) => c.number != null && seen.has(c.numberValue));
}

/** Why two series look like one, or null when they don't. */
function sameSeriesReason(a: Series, b: Series): string | null {
  if (a.format !== b.format) return null;
  if (a.publisher && b.publisher && a.publisher !== b.publisher) return null;
  const ka = looseKey(a.name);
  const kb = looseKey(b.name);
  if (!ka || !kb) return null;
  if (ka === kb) {
    // Same name, different start year: separate volumes when issue numbers repeat.
    return numbersOverlap(a, b) ? null : 'Same name, and the issue numbers don’t clash';
  }
  const [short, long] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
  if (long.startsWith(`${short} `) && /^\d+$/.test(long.slice(short.length + 1))) return 'One name has an issue number stuck to it';
  if (short.length >= 8 && editDistance(ka, kb) === 1) return 'The names differ by one letter';
  return null;
}

/** Series that look like the same series, grouped. */
export function findDuplicateSeries(library: Library, dismissed: ReadonlySet<string> = new Set()): DuplicateSeries[] {
  const list = library.series;
  const parent = list.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const why = new Map<number, string>();
  // Compare within buckets of the first letters, so big libraries stay quick.
  const buckets = new Map<string, number[]>();
  list.forEach((s, i) => {
    const k = looseKey(s.name).slice(0, 3);
    buckets.set(k, [...(buckets.get(k) ?? []), i]);
  });
  for (const idx of buckets.values()) {
    for (let x = 0; x < idx.length; x++) {
      for (let y = x + 1; y < idx.length; y++) {
        const reason = sameSeriesReason(list[idx[x]], list[idx[y]]);
        if (!reason) continue;
        const ra = find(idx[x]);
        const rb = find(idx[y]);
        if (ra !== rb) parent[rb] = ra;
        why.set(find(idx[x]), reason);
      }
    }
  }
  const groups = new Map<number, Series[]>();
  list.forEach((s, i) => {
    const r = find(i);
    groups.set(r, [...(groups.get(r) ?? []), s]);
  });
  const out: DuplicateSeries[] = [];
  for (const [root, members] of groups) {
    if (members.length < 2) continue;
    const id = members.map((s) => s.key).sort().join('+');
    if (dismissed.has(id)) continue;
    out.push({ id, series: [...members].sort((a, b) => b.comics.length - a.comics.length), reason: why.get(root) ?? 'Similar names' });
  }
  return out.sort((a, b) => a.series[0].name.localeCompare(b.series[0].name));
}

/** Issues with more than one file in the same series. */
export function findDuplicateIssues(library: Library): DuplicateIssue[] {
  const out: DuplicateIssue[] = [];
  for (const s of library.series) {
    const byIssue = new Map<string, Comic[]>();
    for (const c of s.comics) {
      if (c.number == null) continue;
      const k = comicIssueKey(c);
      byIssue.set(k, [...(byIssue.get(k) ?? []), c]);
    }
    for (const comics of byIssue.values()) if (comics.length > 1) out.push({ series: s, label: comics[0].label, comics });
  }
  return out;
}

const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'vs', 'via']);

function titleCase(name: string): string {
  return name
    .toLowerCase()
    .split(' ')
    .map((word, i) => (i > 0 && SMALL_WORDS.has(word) ? word : word.replace(/(^|[-'/])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase())))
    .join(' ');
}

/**
 * A tidier version of a series name: no leading cover date, underscores or
 * dots for spaces, bracketed tags, or stray punctuation, and proper capitals
 * when it was all lower or all upper case.
 */
export function cleanSeriesName(name: string): string {
  let s = name.trim();
  s = splitDatePrefix(s)?.rest ?? s;
  s = s.replace(/_/g, ' ');
  if (!/\s/.test(s) && (s.match(/\./g) ?? []).length >= 2) s = s.replace(/\./g, ' ');
  s = s.replace(/\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\}/g, ' ');
  s = s.replace(/\s+/g, ' ').replace(/^[\s\-–—:,.#]+|[\s\-–—:,#]+$/g, '').trim();
  const letters = s.replace(/[^\p{L}]/gu, '');
  if (letters.length >= 4 && (letters === letters.toLowerCase() || letters === letters.toUpperCase())) s = titleCase(s);
  return s || name.trim();
}

/** Series whose names could be cleaner, with what Longbox would call them. */
export function suggestNames(library: Library): NameSuggestion[] {
  const out: NameSuggestion[] = [];
  for (const s of library.series) {
    const cleaned = cleanSeriesName(s.name);
    if (cleaned !== s.name) {
      out.push({ series: s, suggestion: cleaned, reason: 'Tidier spelling' });
      continue;
    }
    // A name set by hand that the files themselves disagree with.
    const fromInfo = mostCommon(s.comics.map((c) => c.info?.series?.trim()));
    if (s.override?.name && fromInfo && seriesKey(fromInfo) !== seriesKey(s.override.name)) {
      out.push({ series: s, suggestion: cleanSeriesName(fromInfo), reason: 'The name inside the files' });
      continue;
    }
    const folder = s.folder ? parseSeriesFolder(s.folder).name : null;
    if (folder && seriesKey(folder) === seriesKey(s.name) && folder !== s.name && cleanSeriesName(folder) === folder) {
      out.push({ series: s, suggestion: folder, reason: 'The folder’s spelling' });
    }
  }
  return out.sort((a, b) => a.series.name.localeCompare(b.series.name));
}

function mostCommon(values: Array<string | null | undefined>): string | null {
  const counts = new Map<string, number>();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: string | null = null;
  let n = 0;
  for (const [v, c] of counts) if (c > n) [best, n] = [v, c];
  return best;
}
