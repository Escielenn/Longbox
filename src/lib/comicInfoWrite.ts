/**
 * Writing Longbox's corrections into a comic's ComicInfo.xml, so other apps
 * (Kavita, Komga, ComicRack, Panels, Chunky) see them too.
 *
 * Only what Longbox knows better is written: a field you corrected, or one
 * the file lacks that ComicVine filled in. Everything else in the file's
 * ComicInfo.xml stays exactly as it was, page list included.
 */
import { CREATOR_ROLES, decodeXmlEntities, parseComicInfo, taggedCvIssueId, type ComicInfo, type CreatorRole } from './comicInfo';
import type { Comic } from './library';
import { normalizeIssueNumber } from './parseFilename';

/** ComicInfo's elements in the order its schema lists them, so new ones go where strict readers expect. */
const ORDER = [
  'Title', 'Series', 'Number', 'Count', 'Volume', 'AlternateSeries', 'AlternateNumber', 'AlternateCount', 'Summary', 'Notes',
  'Year', 'Month', 'Day', 'Writer', 'Penciller', 'Inker', 'Colorist', 'Letterer', 'CoverArtist', 'Editor', 'Translator',
  'Publisher', 'Imprint', 'Genre', 'Tags', 'Web', 'PageCount', 'LanguageISO', 'Format', 'BlackAndWhite', 'Manga',
  'Characters', 'Teams', 'Locations', 'ScanInformation', 'StoryArc', 'StoryArcNumber', 'SeriesGroup', 'AgeRating', 'Pages',
  'CommunityRating', 'MainCharacterOrTeam', 'Review', 'GTIN',
] as const;
export type Tag = (typeof ORDER)[number];

const ROLE_TAGS: Record<CreatorRole, Tag> = {
  writer: 'Writer',
  penciller: 'Penciller',
  inker: 'Inker',
  colorist: 'Colorist',
  letterer: 'Letterer',
  coverArtist: 'CoverArtist',
  editor: 'Editor',
  translator: 'Translator',
};

export type TagValues = Partial<Record<Tag, string>>;

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').replace(/\s+/g, ' ').trim().toLowerCase() === (b ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const sameList = (a: string[] | undefined, b: string[] | undefined) => same((a ?? []).join(', '), (b ?? []).join(', '));

/** Notes with ComicVine's issue id added the way ComicTagger writes it, which Longbox and other apps read back. */
function notesWithId(notes: string | null, id: number): string {
  const mark = `[CVDB${id}]`;
  return notes?.trim() ? `${notes.trim()} ${mark}` : `Tagged with Longbox from Comic Vine ${mark}`;
}

/**
 * What to write into a comic's ComicInfo.xml: the fields where Longbox's
 * details differ from the file's tags, and ComicVine's details the file
 * doesn't have. `notes` is the file's Notes as they are (they're added to,
 * not replaced). Empty when the file already says it all.
 */
export function tagsToWrite(comic: Comic, opts: { volumeYear?: number | null; notes?: string | null } = {}): TagValues {
  const info: ComicInfo = comic.info ?? { creators: {} };
  const out: TagValues = {};
  if (comic.seriesName && !same(comic.seriesName, info.series)) out.Series = comic.seriesName;
  if (comic.number != null) {
    const theirs = info.number ? normalizeIssueNumber(info.number)?.number ?? info.number : null;
    if (!same(comic.number, theirs)) out.Number = comic.number;
  }
  if (comic.title && !same(comic.title, info.title)) out.Title = comic.title;
  if (opts.volumeYear && !info.volume) out.Volume = String(opts.volumeYear);
  if (comic.year && !info.year) out.Year = String(comic.year);
  if (comic.month && !info.month && (!info.year || info.year === comic.year)) out.Month = String(comic.month);
  if (comic.publisher && !same(comic.publisher, info.publisher)) out.Publisher = comic.publisher;
  for (const role of CREATOR_ROLES) {
    const ours = comic.creators[role];
    if (ours?.length && !sameList(ours, info.creators[role])) out[ROLE_TAGS[role]] = ours.join(', ');
  }
  const cv = comic.cvDetail;
  if (cv) {
    if (cv.characters.length && !info.characters?.length) out.Characters = cv.characters.map((c) => c.name).join(', ');
    if (cv.teams.length && !info.teams?.length) out.Teams = cv.teams.map((t) => t.name).join(', ');
    if (cv.arcs.length && !info.storyArc?.length) out.StoryArc = cv.arcs.map((a) => a.name).join(', ');
    if (cv.url && !info.web) out.Web = cv.url;
  }
  if (comic.cvIssueId && taggedCvIssueId(info) !== comic.cvIssueId) out.Notes = notesWithId(opts.notes ?? null, comic.cvIssueId);
  return out;
}

export function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** The Notes element's text, as written in a ComicInfo.xml (null: none). */
export function notesOf(xml: string | null): string | null {
  const m = xml ? /<Notes(?:\s[^>]*)?>([\s\S]*?)<\/Notes>/i.exec(xml) : null;
  return m ? decodeXmlEntities(m[1]).trim() || null : null;
}

const EMPTY = `<?xml version="1.0" encoding="utf-8"?>
<ComicInfo xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
</ComicInfo>
`;

/**
 * A ComicInfo.xml with these values in it: the file's own (null for a comic
 * that has none) with those elements changed or added, and nothing else
 * touched. Saved as UTF-8 whatever it was before.
 */
export function writeComicInfo(existing: string | null, values: TagValues): string {
  let xml = existing && parseComicInfo(existing) ? existing.replace(/^﻿/, '') : EMPTY;
  xml = xml.replace(/^(<\?xml[^>]*?encoding=["'])[^"']*(["'])/i, '$1utf-8$2');
  const rootOpen = /<ComicInfo\b[^>]*>/i.exec(xml)!;
  const bodyStart = rootOpen.index + rootOpen[0].length;
  const indent = /\n([ \t]+)</.exec(xml.slice(bodyStart))?.[1] ?? '  ';

  for (const tag of ORDER) {
    const value = values[tag];
    if (value == null || value === '') continue;
    const element = `<${tag}>${escapeXml(value)}</${tag}>`;
    // An element already there (full or self-closing) at the top level gets the new value.
    const re = new RegExp(`<${tag}(?:\\s[^>]*)?(?:/>|>[\\s\\S]*?</${tag}>)`, 'i');
    const found = re.exec(xml.slice(bodyStart));
    if (found && !insidePages(xml, bodyStart + found.index)) {
      const at = bodyStart + found.index;
      xml = xml.slice(0, at) + element + xml.slice(at + found[0].length);
      continue;
    }
    // Otherwise it goes before the first element the schema lists after it, or at the end.
    const later = ORDER.slice(ORDER.indexOf(tag) + 1);
    let at = -1;
    for (const next of later) {
      const m = new RegExp(`<${next}[\\s/>]`, 'i').exec(xml.slice(bodyStart));
      if (m && !insidePages(xml, bodyStart + m.index)) {
        const pos = bodyStart + m.index;
        if (at < 0 || pos < at) at = pos;
      }
    }
    if (at < 0) {
      at = xml.search(/<\/ComicInfo>/i);
      // Before the closing tag, on a line of its own.
      const lineStart = xml.lastIndexOf('\n', at - 1) + 1;
      if (/^[ \t]*$/.test(xml.slice(lineStart, at))) at = lineStart;
      xml = `${xml.slice(0, at)}${indent}${element}\n${xml.slice(at)}`;
    } else {
      xml = `${xml.slice(0, at)}${element}\n${indent}${xml.slice(at)}`;
    }
  }
  return xml;
}

/** Whether a place in the XML is inside its <Pages> list (whose <Page> elements aren't ComicInfo fields). */
function insidePages(xml: string, at: number): boolean {
  const open = xml.slice(0, at).search(/<Pages\b[^>]*>(?![\s\S]*<\/Pages>)/i);
  return open >= 0;
}
