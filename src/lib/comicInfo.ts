/**
 * Reads ComicInfo.xml (the ComicRack metadata format written by ComicTagger,
 * Mylar, Kavita, Komga and most digital storefront exports).
 *
 * Uses a small tolerant extractor instead of DOMParser so it also runs inside
 * web workers and Node tests.
 */

export const CREATOR_ROLES = [
  'writer',
  'penciller',
  'inker',
  'colorist',
  'letterer',
  'coverArtist',
  'editor',
  'translator',
] as const;
export type CreatorRole = (typeof CREATOR_ROLES)[number];

export const ROLE_LABELS: Record<CreatorRole, string> = {
  writer: 'Writer',
  penciller: 'Artist',
  inker: 'Inker',
  colorist: 'Colorist',
  letterer: 'Letterer',
  coverArtist: 'Cover artist',
  editor: 'Editor',
  translator: 'Translator',
};

export type Creators = Partial<Record<CreatorRole, string[]>>;

export interface ComicInfo {
  title?: string;
  series?: string;
  number?: string;
  count?: number;
  volume?: number;
  alternateSeries?: string;
  summary?: string;
  year?: number;
  month?: number;
  publisher?: string;
  imprint?: string;
  genre?: string[];
  web?: string;
  pageCount?: number;
  format?: string;
  /** "Yes", "No" or "YesAndRightToLeft" */
  manga?: string;
  characters?: string[];
  teams?: string[];
  storyArc?: string[];
  /** Each story arc's part number, in the same order as storyArc (ComicInfo 2.1). */
  storyArcNumber?: string[];
  /** ComicVine's id for the issue, from the notes ComicTagger and Mylar write ("[Issue ID 123]", "[CVDB123]"). */
  cvIssueId?: number;
  creators: Creators;
}

const FIELD_MAP: Record<string, keyof ComicInfo | CreatorRole> = {
  title: 'title',
  series: 'series',
  number: 'number',
  count: 'count',
  volume: 'volume',
  alternateseries: 'alternateSeries',
  summary: 'summary',
  year: 'year',
  month: 'month',
  publisher: 'publisher',
  imprint: 'imprint',
  genre: 'genre',
  web: 'web',
  pagecount: 'pageCount',
  format: 'format',
  manga: 'manga',
  characters: 'characters',
  teams: 'teams',
  storyarc: 'storyArc',
  storyarcnumber: 'storyArcNumber',
  writer: 'writer',
  penciller: 'penciller',
  inker: 'inker',
  colorist: 'colorist',
  letterer: 'letterer',
  coverartist: 'coverArtist',
  editor: 'editor',
  translator: 'translator',
};

const NUMERIC_FIELDS = new Set<string>(['count', 'volume', 'year', 'month', 'pageCount']);
const LIST_FIELDS = new Set<string>(['genre', 'characters', 'teams', 'storyArc']);
/** Lists that keep every entry in place (StoryArcNumber lines up with StoryArc). */
const PARALLEL_FIELDS = new Set<string>(['storyArcNumber']);
const ROLE_SET = new Set<string>(CREATOR_ROLES);

export function decodeXmlEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => safeFromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d) => safeFromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function safeFromCodePoint(cp: number): string {
  try {
    return String.fromCodePoint(cp);
  } catch {
    return '';
  }
}

export function splitList(value: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of value.split(/[,;]/)) {
    const name = part.replace(/\s+/g, ' ').trim();
    const key = name.toLowerCase();
    if (name && !seen.has(key)) {
      seen.add(key);
      out.push(name);
    }
  }
  return out;
}

/** Bigger than any real ComicInfo.xml (even with a long page list); a crafted one could be far bigger. */
export const MAX_COMICINFO_CHARS = 2 * 1024 * 1024;
/** Different tag names followed to their closing tag; past this, unknown tags are stepped over. */
const MAX_TAG_NAMES = 256;

/** Text between an opening tag (case-insensitive) and the last matching close, or null. */
function between(text: string, open: RegExp, close: string): { inner: string; start: number; end: number } | null {
  const m = open.exec(text);
  if (!m) return null;
  const from = m.index + m[0].length;
  const end = text.toLowerCase().indexOf(close.toLowerCase(), from);
  return end < 0 ? null : { inner: text.slice(from, end), start: m.index, end: end + close.length };
}

/**
 * The elements directly in `body`, in one pass: each opening tag, then its closing tag. Where
 * each name's next closing tag is gets remembered, so no stretch of text is searched twice for
 * the same name (a regex with a backreference would, and crafted XML could make it hang).
 */
function* elements(body: string): Generator<[string, string]> {
  const open = /<([A-Za-z][\w.-]*)(?:\s[^>]*)?>/g;
  const nextClose = new Map<string, number>();
  let m: RegExpExecArray | null;
  while ((m = open.exec(body))) {
    const name = m[1];
    const from = open.lastIndex;
    let close = nextClose.get(name);
    if (close === undefined || (close >= 0 && close < from)) {
      if (close === undefined && nextClose.size >= MAX_TAG_NAMES) continue;
      close = body.indexOf(`</${name}>`, from);
      nextClose.set(name, close);
    }
    if (close < 0) continue; // never closed: step over the opening tag
    yield [name, body.slice(from, close)];
    open.lastIndex = close + name.length + 3;
  }
}

export function parseComicInfo(xml: string): ComicInfo | null {
  if (xml.length > MAX_COMICINFO_CHARS) return null;
  const text = xml.replace(/^﻿/, '');
  const root = between(text, /<ComicInfo\b[^>]*>/i, '</ComicInfo>');
  if (!root) return null;
  const pages = between(root.inner, /<Pages\b[^>]*>/i, '</Pages>');
  const body = pages ? root.inner.slice(0, pages.start) + root.inner.slice(pages.end) : root.inner;
  const info: ComicInfo = { creators: {} };
  for (const m of elements(body)) {
    if (m[0].toLowerCase() === 'notes') {
      // Only the ComicVine id is kept from the notes: "[CVDB123]", or "[Issue ID 123]" when the
      // notes say it came from Comic Vine (taggers write the same marker for other databases).
      const notes = decodeXmlEntities(m[1]);
      const id = /\[CVDB\s*(\d+)\]/i.exec(notes) ?? (/comic\s*vine/i.test(notes) ? /\[Issue ID\s*(\d+)\]/i.exec(notes) : null);
      if (id) info.cvIssueId = parseInt(id[1], 10);
      continue;
    }
    const key = FIELD_MAP[m[0].toLowerCase()];
    if (!key) continue;
    const value = decodeXmlEntities(m[1]).trim();
    if (!value) continue;
    if (ROLE_SET.has(key)) {
      const list = splitList(value);
      if (list.length) info.creators[key as CreatorRole] = list;
    } else if (NUMERIC_FIELDS.has(key)) {
      const n = parseInt(value, 10);
      if (Number.isFinite(n) && n > 0) (info as unknown as Record<string, unknown>)[key] = n;
    } else if (PARALLEL_FIELDS.has(key)) {
      (info as unknown as Record<string, unknown>)[key] = value.split(/[,;]/).map((p) => p.trim());
    } else if (LIST_FIELDS.has(key)) {
      const list = splitList(value);
      if (list.length) (info as unknown as Record<string, unknown>)[key] = list;
    } else {
      (info as unknown as Record<string, unknown>)[key] = value;
    }
  }
  return info;
}

/** The ComicVine issue id that tagging tools leave in a comic's tags: in its notes, or in its ComicVine link. */
export function taggedCvIssueId(info: ComicInfo | null | undefined): number | null {
  if (!info) return null;
  if (info.cvIssueId) return info.cvIssueId;
  const m = info.web ? /comicvine\.gamespot\.com\/[^\s]*?\/4000-(\d+)/i.exec(info.web) : null;
  return m ? parseInt(m[1], 10) : null;
}

export function isComicInfoName(name: string): boolean {
  return /(^|\/)comicinfo\.xml$/i.test(name);
}
