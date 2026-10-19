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

export function parseComicInfo(xml: string): ComicInfo | null {
  const text = xml.replace(/^﻿/, '');
  const root = text.match(/<ComicInfo\b[^>]*>([\s\S]*?)<\/ComicInfo>/i);
  if (!root) return null;
  const body = root[1].replace(/<Pages\b[\s\S]*?<\/Pages>/i, '');
  const info: ComicInfo = { creators: {} };
  const re = /<([A-Za-z][\w.-]*)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    if (m[1].toLowerCase() === 'notes') {
      // Only the ComicVine id is kept from the notes: "[CVDB123]", or "[Issue ID 123]" when the
      // notes say it came from Comic Vine (taggers write the same marker for other databases).
      const notes = decodeXmlEntities(m[2]);
      const id = /\[CVDB\s*(\d+)\]/i.exec(notes) ?? (/comic\s*vine/i.test(notes) ? /\[Issue ID\s*(\d+)\]/i.exec(notes) : null);
      if (id) info.cvIssueId = parseInt(id[1], 10);
      continue;
    }
    const key = FIELD_MAP[m[1].toLowerCase()];
    if (!key) continue;
    const value = decodeXmlEntities(m[2]).trim();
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
