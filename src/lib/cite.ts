/**
 * Citations for notes: an issue or a series in MLA 9 style, built from what
 * Longbox knows (the file's tags, ComicVine, Metron, your corrections). A
 * field that isn't known is left out, never guessed, and `missing` says
 * which ones, so an export can point them out.
 */
import type { Comic, Series } from './library';

export interface CiteFields {
  writers: string[];
  /** Pencillers ("Artist" in Longbox). */
  artists: string[];
  /** The issue's own title. */
  title: string | null;
  series: string;
  /** The issue number; null for a series or an unnumbered book. */
  number: string | null;
  /** A collected edition: "vol." rather than "no.". */
  collected?: boolean;
  publisher: string | null;
  year: number | null;
  /** 1 to 12. */
  month: number | null;
  /** A series' run, when citing a whole series. */
  endYear?: number | null;
}

/** MLA's month abbreviations. */
const MLA_MONTHS = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.'];

const SUFFIXES = new Set(['jr', 'jr.', 'sr', 'sr.', 'ii', 'iii', 'iv']);

/** "Brian K. Vaughan" as "Vaughan, Brian K." (one-word names and "Last, First" stay as they are). */
export function invertName(name: string): string {
  const n = name.trim().replace(/\s+/g, ' ');
  if (!n || n.includes(',')) return n;
  const parts = n.split(' ');
  let suffix = '';
  if (parts.length > 2 && SUFFIXES.has(parts[parts.length - 1].toLowerCase())) suffix = parts.pop()!;
  if (parts.length < 2) return n;
  const last = parts.pop()!;
  return `${last}, ${parts.join(' ')}${suffix ? `, ${suffix}` : ''}`;
}

/** Names joined the way MLA joins them in running text: "A", "A and B", "A, B, and C". */
function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
}

/** The author part: "Moore, Alan", "Moore, Alan, and Dave Gibbons", or "Moore, Alan, et al." */
function mlaAuthors(writers: string[]): string {
  if (!writers.length) return '';
  if (writers.length === 1) return invertName(writers[0]);
  if (writers.length === 2) return `${invertName(writers[0])}, and ${writers[1].trim()}`;
  return `${invertName(writers[0])}, et al.`;
}

function endWithPeriod(s: string): string {
  return /[.!?…]["”’]?$/.test(s) ? s : `${s}.`;
}

/** Italics in Markdown. */
function em(s: string): string {
  return `*${s.replace(/\*/g, '\\*')}*`;
}

/**
 * An MLA 9 citation, in Markdown (the series in italics). For example:
 * Moore, Alan, writer. "At Midnight, All the Agents..." Illustrated by Dave Gibbons, *Watchmen*, no. 1, DC Comics, Sept. 1986.
 */
export function mlaCitation(f: CiteFields): string {
  const out: string[] = [];
  const authors = mlaAuthors(f.writers);
  if (authors) out.push(endWithPeriod(f.artists.length ? `${authors}, ${f.writers.length > 1 ? 'writers' : 'writer'}` : authors));
  if (f.title) {
    const t = f.title.trim();
    out.push(/[.!?…]$/.test(t) ? `“${t}”` : `“${t}.”`);
  }
  const container: string[] = [];
  const illustrated = f.artists.length ? `Illustrated by ${joinNames(f.artists.map((a) => a.trim()))}` : '';
  if (f.title || !authors) {
    // The issue's title (or nothing) came first: the series is the container.
    if (illustrated) container.push(illustrated);
    container.push(em(f.series));
  } else {
    container.push(em(f.series));
    if (illustrated) container.push(`i${illustrated.slice(1)}`);
  }
  if (f.number) container.push(`${f.collected ? 'vol.' : 'no.'} ${f.number}`);
  if (f.publisher) container.push(f.publisher);
  const date = f.endYear && f.year && f.endYear !== f.year ? `${f.year}–${f.endYear}` : f.year ? `${f.month ? `${MLA_MONTHS[f.month - 1]} ` : ''}${f.year}` : '';
  if (date) container.push(date);
  out.push(endWithPeriod(container.join(', ')));
  return out.join(' ');
}

/** Which of the fields a citation needs aren't known. */
export function missingFields(f: CiteFields): string[] {
  const out: string[] = [];
  if (!f.writers.length) out.push('writer');
  if (!f.publisher) out.push('publisher');
  if (!f.year) out.push('date');
  return out;
}

function names(list: string[] | undefined): string[] {
  return (list ?? []).map((n) => n.trim()).filter(Boolean);
}

export function citeComic(c: Comic): CiteFields {
  return {
    writers: names(c.creators.writer),
    artists: names(c.creators.penciller),
    title: c.title,
    series: c.seriesName,
    number: c.number,
    collected: c.format === 'collected',
    publisher: c.publisher,
    year: c.year,
    month: c.month,
  };
}

export function citeSeries(s: Series): CiteFields {
  return {
    writers: names(s.creators.writer).slice(0, 3),
    artists: names(s.creators.penciller).slice(0, 3),
    title: null,
    series: s.name,
    number: null,
    publisher: s.publisher,
    year: s.years?.[0] ?? null,
    month: null,
    endYear: s.years?.[1] ?? null,
  };
}

/** An issue you don't have a file for (a print copy, say): what its series knows. */
export function citeMissingIssue(s: Series, number: string): CiteFields {
  return { writers: [], artists: [], title: null, series: s.name, number, publisher: s.publisher, year: null, month: null };
}

/**
 * A page as a citation gives it. With printed page 1 set (`pageOne`, the
 * file page it is), the printed number: "p. 12". Without it, or for a page
 * before printed page 1 (a cover, say), the page's place in the file in
 * brackets: "[file p. 14]". `page` is zero-based.
 */
export function citePage(page: number, pageOne: number | null | undefined): { printed: number | null; text: string } {
  if (pageOne != null && page >= pageOne) {
    const printed = page - pageOne + 1;
    return { printed, text: `p. ${printed}` };
  }
  return { printed: null, text: `[file p. ${page + 1}]` };
}

/** A citation with its page: the page goes in before the closing full stop. */
export function withPage(citation: string, page: string): string {
  return citation.endsWith('.') ? `${citation.slice(0, -1)}, ${page}.` : `${citation}, ${page}.`;
}
