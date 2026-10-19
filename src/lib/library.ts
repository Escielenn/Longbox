/**
 * Builds the browsable library (series, issues, creators, runs) from the raw
 * file list plus everything Longbox knows: archive metadata, reading state and
 * the user's own corrections. Pure and deterministic, so it is cheap to rerun
 * whenever anything changes.
 */
import { CREATOR_ROLES, taggedCvIssueId, type ComicInfo, type CreatorRole, type Creators } from './comicInfo';
import { cvImageUrl } from './comicvine';
import { summaryText } from './cvText';
import { computeRun, issueKey, type IssueStatus, type RunResult } from './gaps';
import { applyOrder, itemFromComic, sortItems, type NewListItem } from './lists';
import { naturalCompare } from './naturalSort';
import {
  normalizeIssueNumber,
  parseComicFilename,
  parseSeriesFolder,
  seriesKey,
  type ComicFormat,
} from './parseFilename';
import type {
  Bookmark,
  ComicMeta,
  ComicOverride,
  CvArc,
  CvArcIssue,
  CvIssueDetail,
  CvVolume,
  FileEntry,
  GapStart,
  IssueNote,
  ReadingList,
  ReadingListItem,
  ReadingRecord,
  SeriesOverride,
  StorylineOrder,
} from './types';

export interface Comic {
  id: string;
  file: FileEntry;
  seriesKey: string;
  seriesName: string;
  number: string | null;
  numberValue: number | null;
  title: string | null;
  year: number | null;
  /** Cover month, 1 to 12, when the file name or ComicInfo gives one. */
  month: number | null;
  format: ComicFormat;
  publisher: string | null;
  creators: Creators;
  info: ComicInfo | null;
  pages: number | null;
  reading: ReadingRecord | null;
  status: IssueStatus;
  progress: number;
  count: number | null;
  /** "Saga #54" */
  label: string;
  /** Where notes about this issue are filed (see noteKey). */
  noteKey: string;
  note: IssueNote | null;
  rating: number | null;
  print: boolean;
  /** Live bookmarks in this file, by page. */
  bookmarks: Bookmark[];
  /** ComicVine's cover for this issue, when the series is matched (a fallback for files that can't give one). */
  cvCover: string | null;
  /** ComicVine's id for this issue: from the matched series, or else from the file's own tags. */
  cvIssueId: number | null;
  /** ComicVine's id for this issue as ComicTagger or Mylar wrote it into the file's tags. */
  taggedCvId: number | null;
  /** This issue's ComicVine details, once looked up. */
  cvDetail: CvIssueDetail | null;
  /** What the issue is about: the file's own summary, or ComicVine's description. */
  summary: { text: string; source: 'tags' | 'comicvine' } | null;
  /** Characters and teams in it, from the file's tags and ComicVine. */
  characters: string[];
  teams: string[];
  /** Storylines it's part of. */
  storylines: Array<{ key: string; name: string }>;
}

export interface Series {
  key: string;
  name: string;
  volumeLabel: string | null;
  format: ComicFormat;
  publisher: string | null;
  years: [number, number] | null;
  comics: Comic[];
  readCount: number;
  readingCount: number;
  run: RunResult;
  lastActivity: number;
  addedAt: number;
  nextUp: Comic | null;
  cover: Comic;
  creators: Partial<Record<CreatorRole, string[]>>;
  folder: string | null;
  cvId: number | null;
  cv: CvVolume | null;
  /** ComicVine cover images by issue key, when matched and fetched. */
  cvCovers: Record<string, string> | null;
  override: SeriesOverride | null;
  manga: boolean;
  /** Notes for every issue of the series, owned or not, by issue key. */
  notes: Map<string, IssueNote>;
  printCount: number;
  rating: { average: number; count: number } | null;
}

export type CreatorRoleOrContributor = CreatorRole | 'contributor';

export interface CreatorEntry {
  key: string;
  name: string;
  roles: CreatorRoleOrContributor[];
  comicIds: string[];
  seriesKeys: string[];
}

export interface CharacterEntry {
  key: string;
  name: string;
  /** A team (X-Men) rather than one character. */
  team: boolean;
  /** Issues you have with them, from file tags and ComicVine issue details. */
  comicIds: string[];
  /** Series ComicVine lists them in, with how many issues of that run they're in. */
  series: Array<{ key: string; count: number }>;
}

/** A missing issue in a storyline: one you don't have. */
export interface StorylineGap {
  kind: 'missing';
  /** Stable id within the storyline. */
  id: string;
  seriesName: string;
  number: string | null;
  /** The series of yours it belongs to, when there is one. */
  seriesKey: string | null;
  coverDate: string | null;
  image: string | null;
  title: string | null;
}

/**
 * One place in a storyline or reading list: an issue you have, or one you
 * don't. `key` (an id for a missing one) stays put when the order changes:
 * cv<issue id> for a ComicVine issue, f:<file id> for one only your tags place,
 * a list item's own id in a reading list.
 */
export type StorylineEntry = { kind: 'comic'; comic: Comic; key: string } | StorylineGap;

export type ComicEntry = Extract<StorylineEntry, { kind: 'comic' }>;

/** The key of an entry in a storyline or reading list. */
export function entryKey(e: StorylineEntry): string {
  return e.kind === 'comic' ? e.key : e.id;
}

/** A reading list with its issues found in your library (or shown as missing). */
export interface ReadingListView {
  id: string;
  name: string;
  /** The CBL file it came from. */
  source: string | null;
  entries: StorylineEntry[];
  owned: number;
  read: number;
  createdAt: number;
  updatedAt: number;
}

/** A storyline (crossover or arc), which can run through many series. */
export interface Storyline {
  key: string;
  name: string;
  cvId: number | null;
  publisher: string | null;
  deck: string | null;
  description: string | null;
  url: string | null;
  image: string | null;
  /** The whole storyline from ComicVine, issues you don't have included. Otherwise only yours. */
  complete: boolean;
  /** Reading order. */
  entries: StorylineEntry[];
  owned: number;
  read: number;
  /** How many issues ComicVine lists in it; null when only tags or issue details name it. */
  total: number | null;
  years: [number, number] | null;
  sources: Array<'comicvine' | 'tags'>;
  /** Series of yours it runs through. */
  seriesKeys: string[];
  /** In an order you set, rather than ComicVine's or the cover dates'. */
  ordered: boolean;
  /** How many series it runs through, yours or not. */
  seriesCount: number;
}

export interface Library {
  comics: Comic[];
  byId: Map<string, Comic>;
  series: Series[];
  seriesByKey: Map<string, Series>;
  creators: CreatorEntry[];
  creatorsByKey: Map<string, CreatorEntry>;
  characters: CharacterEntry[];
  charactersByKey: Map<string, CharacterEntry>;
  storylines: Storyline[];
  storylinesByKey: Map<string, Storyline>;
  lists: ReadingListView[];
  listsById: Map<string, ReadingListView>;
  /** Every live bookmark, most recently made first. */
  bookmarks: Array<{ comic: Comic; bookmark: Bookmark }>;
  /** Publishers as shown, with the spellings and groups each one covers. */
  publishers: PublisherEntry[];
}

export interface PublisherEntry {
  name: string;
  seriesCount: number;
  /** Every spelling found in your files (and corrections) that shows as this publisher. */
  spellings: string[];
  /** Publisher keys filed under this name; more than one when publishers were merged. */
  keys: string[];
  /** Keys merged in by hand (they'd show under another name otherwise). */
  mergedKeys: string[];
}

export interface LibraryInput {
  files: FileEntry[];
  meta: Record<string, ComicMeta>;
  reading: Record<string, ReadingRecord>;
  comicOverrides: Record<string, ComicOverride>;
  seriesOverrides: Record<string, SeriesOverride>;
  cv: Record<string, CvVolume>;
  /** ComicVine issue details, by ComicVine issue id. */
  cvIssues?: Record<string, CvIssueDetail>;
  /** Storylines fetched from ComicVine, by story arc id. */
  arcs?: Record<string, CvArc>;
  gapStart: GapStart;
  notes?: Record<string, IssueNote>;
  bookmarks?: Record<string, Bookmark>;
  /** Publisher names chosen by hand, by publisher key. */
  publisherNames?: Record<string, string>;
  /** Reading lists, by id (deleted ones included, as tombstones). */
  lists?: Record<string, ReadingList>;
  /** Your own storyline orders, by storyline key. */
  orders?: Record<string, StorylineOrder>;
}

/** The key a note about an issue is filed under: series plus issue number. */
export function noteKey(seriesKey: string, issue: string): string {
  return `${seriesKey}#${issue}`;
}

/** The issue part of a comic's note key. Unnumbered comics (one-shots, graphic novels) use their file. */
const coverUrlCache = new WeakMap<Record<string, string>, Record<string, string>>();

/** A matched volume's issue covers as full URLs (worked out once per fetched set). */
function cvCoverUrls(cv: CvVolume | null): Record<string, string> | null {
  const packed = cv?.covers;
  if (!packed) return null;
  let full = coverUrlCache.get(packed);
  if (!full) {
    full = {};
    for (const [k, v] of Object.entries(packed)) full[k] = cvImageUrl(v);
    coverUrlCache.set(packed, full);
  }
  return full;
}

export function comicIssueKey(c: { number: string | null; numberValue: number | null; id: string }): string {
  return c.number != null ? issueKey(c.number, c.numberValue) : `@${c.id}`;
}

/** Where to file notes about some issue numbers of a series, using the comic when you have it. */
export function noteTargets(series: Series, issueKeys: string[]): Array<{ key: string; fileId?: string; current: IssueNote | null }> {
  return issueKeys.map((k) => {
    const key = noteKey(series.key, k);
    const comic = series.comics.find((c) => c.noteKey === key);
    return comic ? { key, fileId: comic.id, current: comic.note } : { key, current: series.notes.get(k) ?? null };
  });
}

export function bookmarkKey(fileId: string, page: number): string {
  return `${fileId}@${page}`;
}

function newer<T extends { updatedAt: number }>(a: T | null | undefined, b: T | null | undefined): T | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return b.updatedAt > a.updatedAt ? b : a;
}

const PUBLISHERS = [
  'Marvel', 'DC', 'Image', 'Dark Horse', 'IDW', 'BOOM! Studios', 'Dynamite', 'Valiant', 'Vertigo',
  'Oni Press', 'Archie', 'Titan', 'AfterShock', 'Mad Cave', 'Fantagraphics', 'Drawn & Quarterly',
  'Top Shelf', 'Avatar Press', 'Zenescope', 'Black Mask', 'Vault', 'AHOY', 'Scout', 'Humanoids',
  'Kodansha', 'Viz', 'Yen Press', 'Seven Seas', 'Wildstorm', 'Milestone', 'Malibu', 'Eclipse',
  'First Comics', 'Charlton', 'Gold Key', 'Dell', 'Harvey', 'Fawcett', 'Atlas', 'Rebellion',
  '2000 AD', 'Skybound', 'Top Cow', 'Lion Forge', 'Ablaze', 'Behemoth', 'AWA', 'Z2', 'Abrams',
  'First Second', 'Scholastic', 'Heavy Metal', 'Antarctic Press', 'Aspen', "Devil's Due", 'Red 5',
  'Action Lab', 'Panini', 'Dargaud', 'Dupuis', 'Casterman', 'Glenat', 'Ahoy Comics', 'Mirage',
];
const PUBLISHER_KEYS = new Map<string, string>();
for (const p of PUBLISHERS) {
  const k = seriesKey(p);
  PUBLISHER_KEYS.set(k, p);
  for (const suffix of ['comics', 'publishing', 'entertainment', 'studios', 'press']) PUBLISHER_KEYS.set(`${k} ${suffix}`, p);
}
PUBLISHER_KEYS.set('dc comics', 'DC');
PUBLISHER_KEYS.set('marvel comics', 'Marvel');
PUBLISHER_KEYS.set('boom', 'BOOM! Studios');
PUBLISHER_KEYS.set('boom studios', 'BOOM! Studios');

export function publisherFromPath(path: string): string | null {
  const parts = path.split('/').filter(Boolean).slice(0, -1);
  for (let i = parts.length - 1; i >= 0; i--) {
    const hit = PUBLISHER_KEYS.get(seriesKey(parts[i]));
    if (hit) return hit;
  }
  return null;
}

const CORPORATE = /\b(inc|llc|ltd|co|corp|corporation|company|limited)\b/g;
const PUBLISHER_SUFFIX =
  /\s(comics group|comic group|comics|comic|entertainment|publishing|publications|publishers|press|studios|studio|books|media|productions|worldwide|group|magazines|international)$/;

/**
 * A publisher's name with the corporate trimmings taken off, so "Marvel",
 * "Marvel Comics", "Marvel Entertainment" and "Marvel Worldwide, Inc." all
 * come out as "marvel". Imprints keep their own key ("marvel knights").
 */
export function publisherKey(name: string): string {
  let k = seriesKey(name).replace(CORPORATE, ' ').replace(/\s+/g, ' ').trim();
  for (let prev = ''; prev !== k && k.includes(' '); ) {
    prev = k;
    k = k.replace(PUBLISHER_SUFFIX, '').trim();
  }
  return k || seriesKey(name);
}

/** Turns any spelling of a publisher into the name Longbox shows. */
function publisherResolver(spellings: Array<string | null | undefined>, chosen: Record<string, string>) {
  const tally = new Map<string, Map<string, number>>();
  for (const raw of spellings) {
    const name = raw?.trim();
    if (!name) continue;
    const k = publisherKey(name);
    let t = tally.get(k);
    if (!t) tally.set(k, (t = new Map()));
    t.set(name, (t.get(name) ?? 0) + 1);
  }
  const shown = new Map<string, string>();
  for (const [k, t] of tally) {
    // A well-known publisher keeps its usual name; otherwise the most common spelling (the shorter on a tie).
    const best = [...t.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
    shown.set(k, PUBLISHER_KEYS.get(k) ?? best);
  }
  return (raw: string | null | undefined): string | null => {
    const name = raw?.trim();
    if (!name) return null;
    const k = publisherKey(name);
    return chosen[k] ?? shown.get(k) ?? PUBLISHER_KEYS.get(k) ?? name;
  };
}

function namesMatch(a: string, b: string): boolean {
  const ka = seriesKey(a);
  const kb = seriesKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  const [short, long] = ka.length < kb.length ? [ka, kb] : [kb, ka];
  return short.length >= 4 && short.length / long.length > 0.6 && (` ${long} `).includes(` ${short} `);
}

function collectedFromInfo(info: ComicInfo | null | undefined): ComicFormat | null {
  const f = info?.format?.toLowerCase();
  if (!f) return null;
  if (/(tpb|trade|hard ?cover|graphic novel|omnibus|collection|compendium)/.test(f)) return 'collected';
  if (/annual/.test(f)) return 'annual';
  return null;
}

interface Identity {
  file: FileEntry;
  name: string;
  nameKey: string;
  volumeYear: number | null;
  volumeNum: number | null;
  format: ComicFormat;
  folder: string | null;
  number: string | null;
  numberValue: number | null;
  year: number | null;
  month: number | null;
  title: string | null;
  count: number | null;
  info: ComicInfo | null;
  override: ComicOverride | null;
}

const identities = new WeakMap<FileEntry, { meta: ComicMeta | undefined; override: ComicOverride | undefined; id: Identity }>();

/**
 * identify(), remembered per file between rebuilds: a page read or a rating
 * changes nothing here, so the name parsing isn't redone for every file. A
 * copy each time, since grouping settles volumes in place.
 */
function identifyOnce(file: FileEntry, meta: ComicMeta | undefined, override: ComicOverride | undefined): Identity {
  const hit = identities.get(file);
  if (hit && hit.meta === meta && hit.override === override) return { ...hit.id };
  const id = identify(file, meta, override);
  identities.set(file, { meta, override, id: { ...id } });
  return id;
}

function identify(file: FileEntry, meta: ComicMeta | undefined, override: ComicOverride | undefined): Identity {
  const parsed = parseComicFilename(file.name);
  const segments = file.path.split('/').filter(Boolean);
  const folderName = segments.length >= 2 ? segments[segments.length - 2] : '';
  const rootDepth = file.root.split('/').filter(Boolean).length;
  const folderIsRoot = segments.length - 1 <= rootDepth;
  const folder = folderName && !folderIsRoot ? parseSeriesFolder(folderName) : null;
  const info = meta?.info ?? null;

  let name = parsed.series;
  let volumeYear = parsed.volumeYear;
  let volumeNum = parsed.volume;
  let usedFolder: string | null = null;
  /** Filed by hand under an exact series: its key decides the group. */
  let filed: { nameKey: string; volumeYear: number | null; volumeNum: number | null; collected: boolean } | null = null;

  if (override?.seriesKey) {
    const [nameKey, vol = '', fmt = ''] = override.seriesKey.split('|');
    name = override.series || nameKey;
    filed = {
      nameKey,
      volumeYear: /^\d{4}$/.test(vol) ? parseInt(vol, 10) : null,
      volumeNum: /^v\d+$/.test(vol) ? parseInt(vol.slice(1), 10) : null,
      collected: fmt === 'tpb',
    };
    volumeYear = filed.volumeYear;
    volumeNum = filed.volumeNum;
  } else if (override?.series) {
    name = override.series;
    volumeYear = override.volumeYear ?? null;
    volumeNum = null;
  } else if (info?.series) {
    name = info.series;
    if (info.volume && info.volume >= 1900) volumeYear = info.volume;
    else if (info.volume) {
      volumeNum = info.volume;
      volumeYear = parsed.volumeYear;
    }
    if (folder && namesMatch(folder.name, name)) {
      usedFolder = folderName;
      volumeYear = volumeYear ?? folder.volumeYear;
    }
  } else if (folder && folder.name && (!name || namesMatch(folder.name, name))) {
    name = folder.name;
    usedFolder = folderName;
    volumeYear = volumeYear ?? folder.volumeYear;
    volumeNum = volumeNum ?? folder.volume;
  }
  if (!name) name = parsed.title ?? file.name.replace(/\.[^.]+$/, '');

  const fromInfo = info?.number ? normalizeIssueNumber(info.number) : null;
  const fromOverride = override?.number ? normalizeIssueNumber(override.number) : null;
  const num = fromOverride ?? fromInfo;
  let format: ComicFormat = collectedFromInfo(info) ?? (parsed.format !== 'issue' ? parsed.format : /\bannual$/i.test(name) ? 'annual' : 'issue');
  if (filed) format = filed.collected ? 'collected' : format === 'collected' ? 'issue' : format;

  return {
    file,
    name: name.trim(),
    nameKey: filed?.nameKey ?? seriesKey(name),
    volumeYear,
    volumeNum,
    format,
    folder: usedFolder,
    number: num ? num.number : parsed.number,
    numberValue: num ? num.value : parsed.numberValue,
    year: info?.year ?? parsed.year,
    month: info?.month ?? (info?.year == null || info.year === parsed.year ? parsed.month : null),
    title: override?.title ?? info?.title ?? parsed.title,
    count: info?.count ?? parsed.count,
    info,
    override: override ?? null,
  };
}

function volumeKey(id: Identity): string {
  if (id.volumeYear) return String(id.volumeYear);
  if (id.volumeNum) return `v${id.volumeNum}`;
  return '';
}

/**
 * Comics with the same name and no volume marker can still be two different
 * series (Batman 1940 and Batman 2016 in one flat folder). When issue numbers
 * repeat, cluster by the start year each issue implies.
 */
function splitByEra(ids: Identity[]): Identity[][] {
  const seen = new Set<string>();
  let dup = false;
  for (const id of ids) {
    if (id.numberValue == null) continue;
    const k = String(id.numberValue);
    if (seen.has(k)) { dup = true; break; }
    seen.add(k);
  }
  const dated = ids.filter((i) => i.year != null && i.numberValue != null);
  if (!dup || dated.length < ids.length * 0.8) return [ids];
  const est = (i: Identity) => (i.year ?? 0) - Math.floor(Math.max(0, i.numberValue ?? 0) / 12);
  const sorted = [...dated].sort((a, b) => est(a) - est(b));
  const clusters: Identity[][] = [];
  let current: Identity[] = [];
  let last = -Infinity;
  for (const i of sorted) {
    const e = est(i);
    if (current.length && e - last > 6) {
      clusters.push(current);
      current = [];
    }
    current.push(i);
    last = e;
  }
  if (current.length) clusters.push(current);
  if (clusters.length < 2) return [ids];
  const undated = ids.filter((i) => !dated.includes(i));
  clusters.sort((a, b) => b.length - a.length);
  clusters[0].push(...undated);
  for (const c of clusters) {
    const year = Math.min(...c.map((i) => i.year ?? Infinity));
    for (const i of c) if (Number.isFinite(year)) i.volumeYear = year;
  }
  return clusters;
}

function statusOf(rec: ReadingRecord | null, note: IssueNote | null): { status: IssueStatus; progress: number } {
  if (rec?.read || note?.read) return { status: 'read', progress: 1 };
  if (!rec) return { status: 'unread', progress: 0 };
  if (rec.page > 0 && rec.pages > 0) return { status: 'reading', progress: Math.min(0.99, (rec.page + 1) / rec.pages) };
  return { status: 'unread', progress: 0 };
}

function mostCommon(values: Array<string | null | undefined>): string | null {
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

export function buildLibrary(input: LibraryInput): Library {
  const ids = input.files.map((f) => identifyOnce(f, input.meta[f.hash], input.comicOverrides[f.id]));

  // Notes filed by series, and by the file they were made on (to follow renames).
  const notesBySeries = new Map<string, Map<string, IssueNote>>();
  const notesByFile = new Map<string, IssueNote>();
  for (const [k, n] of Object.entries(input.notes ?? {})) {
    const at = k.indexOf('#');
    if (at <= 0 || !n) continue;
    const sk = k.slice(0, at);
    let m = notesBySeries.get(sk);
    if (!m) notesBySeries.set(sk, (m = new Map()));
    m.set(k.slice(at + 1), n);
    if (n.f) notesByFile.set(n.f, newer(notesByFile.get(n.f), n)!);
  }
  const bookmarksByFile = new Map<string, Bookmark[]>();
  for (const b of Object.values(input.bookmarks ?? {})) {
    if (!b || b.deleted) continue;
    const list = bookmarksByFile.get(b.f);
    if (list) list.push(b);
    else bookmarksByFile.set(b.f, [b]);
  }
  for (const list of bookmarksByFile.values()) list.sort((a, b) => a.page - b.page);

  // First pass: group by name + volume + format.
  const groups = new Map<string, Identity[]>();
  const keyOf = (i: Identity) => `${i.nameKey}|${volumeKey(i)}|${i.format === 'collected' ? 'tpb' : ''}`;
  for (const i of ids) {
    const k = keyOf(i);
    const list = groups.get(k);
    if (list) list.push(i);
    else groups.set(k, [i]);
  }

  // Fold volume-less comics into the only dated volume of the same name.
  const byName = new Map<string, string[]>();
  for (const k of groups.keys()) {
    const [name, , fmt] = k.split('|');
    const nk = `${name}|${fmt}`;
    byName.set(nk, [...(byName.get(nk) ?? []), k]);
  }
  for (const [nk, keys] of byName) {
    const [name, fmt] = nk.split('|');
    const bare = `${name}||${fmt}`;
    const dated = keys.filter((k) => k !== bare);
    if (groups.has(bare) && dated.length === 1) {
      const target = groups.get(dated[0])!;
      const moving = groups.get(bare)!;
      const [, vol] = dated[0].split('|');
      for (const i of moving) {
        if (/^\d{4}$/.test(vol)) i.volumeYear = parseInt(vol, 10);
        else if (vol.startsWith('v')) i.volumeNum = parseInt(vol.slice(1), 10);
      }
      target.push(...moving);
      groups.delete(bare);
    }
  }

  // Split volume-less groups that hold more than one era of the same title,
  // then re-bucket so a split-off era joins any existing group for that year.
  const rebucket = new Map<string, Identity[]>();
  for (const [k, list] of groups) {
    const [, vol] = k.split('|');
    const parts = !vol && list.length > 1 ? splitByEra(list) : [list];
    for (const part of parts) {
      for (const i of part) {
        const nk = keyOf(i);
        const bucket = rebucket.get(nk);
        if (bucket) bucket.push(i);
        else rebucket.set(nk, [i]);
      }
    }
  }
  const finalGroups: Identity[][] = [...rebucket.values()];

  const nameCounts = new Map<string, number>();
  for (const g of finalGroups) {
    const nk = `${g[0].nameKey}|${g[0].format}`;
    nameCounts.set(nk, (nameCounts.get(nk) ?? 0) + 1);
  }

  const publisherNames = input.publisherNames ?? {};
  const resolvePublisher = publisherResolver(
    [
      ...ids.map((i) => i.override?.publisher ?? i.info?.publisher),
      ...Object.values(input.seriesOverrides).map((o) => o?.publisher),
      ...Object.values(input.cv).map((v) => v?.publisher),
    ],
    publisherNames,
  );

  const comics: Comic[] = [];
  const series: Series[] = [];
  for (const group of finalGroups) {
    const head = group[0];
    const key = `${head.nameKey}|${volumeKey(head)}|${head.format === 'collected' ? 'tpb' : ''}`;
    const so = input.seriesOverrides[key] ?? null;
    // Comics moved here by hand don't get a say in the name: their own files disagree with it.
    const native = group.filter((i) => !i.override?.seriesKey);
    const displayName =
      so?.name ||
      mostCommon(native.map((i) => i.info?.series)) ||
      mostCommon(native.map((i) => (i.folder ? parseSeriesFolder(i.folder).name : null))) ||
      mostCommon(group.map((i) => i.name)) ||
      head.name;

    const seriesNotes = notesBySeries.get(key);
    const cv = so?.cvId ? input.cv[String(so.cvId)] ?? null : null;
    const cvCovers = cvCoverUrls(cv);
    const seriesComics: Comic[] = group.map((i) => {
      const rec = input.reading[i.file.id] ?? null;
      const ik = comicIssueKey({ number: i.number, numberValue: i.numberValue, id: i.file.id });
      const note = newer(seriesNotes?.get(ik), notesByFile.get(i.file.id));
      const { status, progress } = statusOf(rec, note);
      const creators: Creators = { ...(i.info?.creators ?? {}), ...(i.override?.creators ?? {}) };
      const publisher = resolvePublisher(i.override?.publisher ?? i.info?.publisher);
      const label = i.number != null ? `${displayName} #${i.number}` : displayName;
      const taggedCvId = taggedCvIssueId(i.info);
      const matchedCvId = i.number != null ? cv?.issueIds?.[ik] : undefined;
      const cvIssueId = matchedCvId ?? taggedCvId;
      const cvDetail = cvIssueId ? (input.cvIssues?.[String(cvIssueId)] ?? null) : null;
      const tagSummary = summaryText(i.info?.summary);
      const cvSummary = cvDetail?.description || cvDetail?.deck || '';
      return {
        id: i.file.id,
        file: i.file,
        seriesKey: key,
        seriesName: displayName,
        number: i.number,
        numberValue: i.numberValue,
        title: i.title ?? cvDetail?.name ?? null,
        year: i.year,
        month: i.month,
        format: i.format,
        publisher,
        creators,
        info: i.info,
        pages: input.meta[i.file.hash]?.pages ?? rec?.pages ?? null,
        reading: rec,
        status,
        progress,
        count: i.count,
        label: i.format === 'collected' && i.number != null ? `${displayName} Vol. ${i.number}` : label,
        noteKey: noteKey(key, ik),
        note,
        rating: note?.rating ?? null,
        print: !!note?.print,
        bookmarks: bookmarksByFile.get(i.file.id) ?? [],
        cvCover: i.number != null ? (cvCovers?.[ik] ?? null) : null,
        cvIssueId,
        taggedCvId,
        cvDetail,
        summary: tagSummary ? { text: tagSummary, source: 'tags' } : cvSummary ? { text: cvSummary, source: 'comicvine' } : null,
        characters: mergeNames(i.info?.characters, cvDetail?.characters.map((r) => r.name)),
        teams: mergeNames(i.info?.teams, cvDetail?.teams.map((r) => r.name)),
        storylines: [],
      };
    });
    seriesComics.sort(compareComics);
    comics.push(...seriesComics);

    const notes = new Map<string, IssueNote>(seriesNotes ?? []);
    for (const c of seriesComics) if (c.note) notes.set(comicIssueKey(c), c.note);
    const printed = new Set<string>();
    let ratingSum = 0;
    let ratingCount = 0;
    for (const [k, n] of notes) {
      if (n.print) printed.add(k);
      if (n.rating) {
        ratingSum += n.rating;
        ratingCount++;
      }
    }

    const owned = seriesComics
      .filter((c) => c.number != null)
      .map((c) => ({ number: c.number!, value: c.numberValue, status: c.status }));
    const count = Math.max(0, ...seriesComics.map((c) => c.count ?? 0)) || null;
    const run = computeRun(owned, {
      ranges: so?.ranges ?? null,
      knownIssues: cv?.issues ?? null,
      count: cv ? null : count,
      startFrom: input.gapStart,
      printed,
    });

    const years = seriesComics.map((c) => c.year).filter((y): y is number => y != null);
    const lastActivity = Math.max(0, ...seriesComics.map((c) => c.reading?.updatedAt ?? 0));
    const addedAt = Math.max(0, ...seriesComics.map((c) => Date.parse(c.file.modified) || 0));

    let lastReadIdx = -1;
    seriesComics.forEach((c, idx) => {
      if (c.status === 'read') lastReadIdx = idx;
    });
    const inProgress = seriesComics.find((c) => c.status === 'reading') ?? null;
    const after = seriesComics.slice(lastReadIdx + 1).find((c) => c.status !== 'read') ?? null;
    const nextUp = inProgress ?? (lastReadIdx >= 0 ? after : null);

    const creators: Partial<Record<CreatorRole, string[]>> = {};
    for (const role of CREATOR_ROLES) {
      const tally = new Map<string, number>();
      for (const c of seriesComics) for (const n of c.creators[role] ?? []) tally.set(n, (tally.get(n) ?? 0) + 1);
      if (tally.size) creators[role] = [...tally.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
    }

    const volumeLabel = head.volumeYear
      ? String(head.volumeYear)
      : head.volumeNum
        ? `Vol. ${head.volumeNum}`
        : (nameCounts.get(`${head.nameKey}|${head.format}`) ?? 0) > 1 && years.length
          ? String(Math.min(...years))
          : null;

    const manga =
      so?.manga ?? seriesComics.some((c) => (c.info?.manga ?? '').toLowerCase() === 'yesandrighttoleft');

    series.push({
      key,
      name: displayName,
      volumeLabel,
      format: head.format,
      publisher:
        resolvePublisher(so?.publisher) ??
        mostCommon(seriesComics.map((c) => c.publisher)) ??
        resolvePublisher(cv?.publisher) ??
        resolvePublisher(publisherFromPath(head.file.path)),
      years: years.length ? [Math.min(...years), Math.max(...years)] : null,
      comics: seriesComics,
      readCount: seriesComics.filter((c) => c.status === 'read').length,
      readingCount: seriesComics.filter((c) => c.status === 'reading').length,
      run,
      lastActivity,
      addedAt,
      nextUp,
      cover: seriesComics[0],
      creators,
      folder: head.folder,
      cvId: so?.cvId ?? null,
      cv,
      cvCovers,
      override: so,
      manga,
      notes,
      printCount: printed.size,
      rating: ratingCount ? { average: ratingSum / ratingCount, count: ratingCount } : null,
    });
  }

  series.sort((a, b) => naturalCompare(sortableName(a.name), sortableName(b.name)) || naturalCompare(a.volumeLabel ?? '', b.volumeLabel ?? ''));

  const byId = new Map(comics.map((c) => [c.id, c]));
  const seriesByKey = new Map(series.map((s) => [s.key, s]));

  // Creator index from per-issue credits, plus series-level credits from ComicVine.
  const creatorMap = new Map<string, { names: Map<string, number>; roles: Set<CreatorRoleOrContributor>; comics: Set<string>; series: Set<string> }>();
  const touch = (name: string) => {
    const k = creatorKey(name);
    let e = creatorMap.get(k);
    if (!e) {
      e = { names: new Map(), roles: new Set(), comics: new Set(), series: new Set() };
      creatorMap.set(k, e);
    }
    e.names.set(name, (e.names.get(name) ?? 0) + 1);
    return e;
  };
  for (const c of comics) {
    for (const role of CREATOR_ROLES) {
      for (const n of c.creators[role] ?? []) {
        const e = touch(n);
        e.roles.add(role);
        e.comics.add(c.id);
        e.series.add(c.seriesKey);
      }
    }
  }
  for (const s of series) {
    for (const p of s.cv?.people ?? []) {
      const e = touch(p.name);
      if (!e.roles.size) e.roles.add('contributor');
      e.series.add(s.key);
    }
  }
  const creators: CreatorEntry[] = [...creatorMap.entries()]
    .map(([key, e]) => ({
      key,
      name: [...e.names.entries()].sort((a, b) => b[1] - a[1])[0][0],
      roles: [...e.roles],
      comicIds: [...e.comics],
      seriesKeys: [...e.series],
    }))
    .sort((a, b) => naturalCompare(surnameSort(a.name), surnameSort(b.name)));

  const bookmarks = comics
    .flatMap((comic) => comic.bookmarks.map((bookmark) => ({ comic, bookmark })))
    .sort((a, b) => b.bookmark.updatedAt - a.bookmark.updatedAt);

  // Publishers as shown, with every spelling behind each.
  const pubs = new Map<string, { series: Set<string>; spellings: Set<string>; keys: Set<string> }>();
  const notePublisher = (raw: string | null | undefined, seriesKey?: string) => {
    const shown = resolvePublisher(raw);
    if (!shown) return;
    let e = pubs.get(shown);
    if (!e) pubs.set(shown, (e = { series: new Set(), spellings: new Set(), keys: new Set() }));
    e.spellings.add(raw!.trim());
    e.keys.add(publisherKey(raw!));
    if (seriesKey) e.series.add(seriesKey);
  };
  for (const i of ids) notePublisher(i.override?.publisher ?? i.info?.publisher);
  for (const s of series) {
    notePublisher(s.override?.publisher);
    notePublisher(s.cv?.publisher);
    if (s.publisher) notePublisher(s.publisher, s.key);
  }
  const publishers: PublisherEntry[] = [...pubs.entries()]
    .map(([name, e]) => ({
      name,
      seriesCount: e.series.size,
      spellings: [...e.spellings].sort(naturalCompare),
      keys: [...e.keys],
      mergedKeys: [...e.keys].filter((k) => publisherNames[k] === name && k !== publisherKey(name)),
    }))
    .filter((p) => p.seriesCount > 0 || p.mergedKeys.length > 0)
    .sort((a, b) => naturalCompare(a.name, b.name));

  const locate = makeLocator(series, seriesByKey);
  const storylines = buildStorylines(comics, locate, input.arcs ?? {}, input.orders ?? {});
  const characters = buildCharacters(comics, series);
  const lists = buildLists(input.lists ?? {}, locate, byId);

  return {
    comics,
    byId,
    series,
    seriesByKey,
    creators,
    creatorsByKey: new Map(creators.map((c) => [c.key, c])),
    characters,
    charactersByKey: new Map(characters.map((c) => [c.key, c])),
    storylines,
    storylinesByKey: new Map(storylines.map((s) => [s.key, s])),
    lists,
    listsById: new Map(lists.map((l) => [l.id, l])),
    bookmarks,
    publishers,
  };
}

/**
 * The next issue of yours after this one in a storyline or reading list, and
 * the ones you don't have in between. Null when this issue isn't in it.
 */
export function nextInStoryline(st: { entries: StorylineEntry[] }, comicId: string): { next: Comic | null; skipped: StorylineGap[] } | null {
  const at = st.entries.findIndex((e) => e.kind === 'comic' && e.comic.id === comicId);
  if (at < 0) return null;
  const skipped: StorylineGap[] = [];
  for (let i = at + 1; i < st.entries.length; i++) {
    const e = st.entries[i];
    if (e.kind === 'comic') return { next: e.comic, skipped };
    skipped.push(e);
  }
  return { next: null, skipped };
}

/** "Excalibur No. 52" for a storyline issue you don't have. */
export function gapLabel(g: StorylineGap): string {
  return [g.seriesName || 'Unknown series', g.number ? `No. ${g.number}` : null].filter(Boolean).join(' ');
}

/** Names from two lists, the first list's spelling winning, without repeats. */
function mergeNames(a: string[] | undefined, b: string[] | undefined): string[] {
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
function startYear(s: Series): number | null {
  if (s.volumeLabel && /^\d{4}$/.test(s.volumeLabel)) return parseInt(s.volumeLabel, 10);
  return s.years?.[0] ?? null;
}

function yearOf(date: string | null | undefined): number | null {
  const y = date ? parseInt(date.slice(0, 4), 10) : NaN;
  return Number.isFinite(y) && y > 1800 ? y : null;
}

/** Where a comic falls in time, for ordering issues that only tags put together. */
function comicDate(c: Comic): string {
  return c.year ? `${c.year}-${String(c.month ?? 1).padStart(2, '0')}` : '9999';
}

/** An issue to find in your library: a storyline's from ComicVine, or a reading list's. */
type IssueToFind = CvArcIssue & { startYear?: number | null };
type Locator = (issue: IssueToFind) => { comic: Comic | null; series: Series | null };

/** Finds issues in your library by ComicVine id, or by series name, start year and number. */
function makeLocator(series: Series[], seriesByKey: Map<string, Series>): Locator {
  const byCvIssue = new Map<number, Comic>();
  const byVolumeIssue = new Map<string, Comic>();
  const byVolume = new Map<number, Series>();
  const byName = new Map<string, Series[]>();
  for (const s of series) {
    if (s.cvId) byVolume.set(s.cvId, s);
    if (s.format !== 'collected') {
      const nk = seriesKey(s.name);
      byName.set(nk, [...(byName.get(nk) ?? []), s]);
    }
    for (const c of s.comics) {
      if (c.cvIssueId) byCvIssue.set(c.cvIssueId, c);
      if (s.cvId && c.number != null) byVolumeIssue.set(`${s.cvId}|${issueKey(c.number, c.numberValue)}`, c);
    }
  }

  /** Your comic for the issue, or at least the series it would be in. */
  return (issue) => {
    const direct = issue.id ? byCvIssue.get(issue.id) : undefined;
    if (direct) return { comic: direct, series: seriesByKey.get(direct.seriesKey) ?? null };
    if (!issue.number) return { comic: null, series: issue.volumeId ? (byVolume.get(issue.volumeId) ?? null) : null };
    const n = normalizeIssueNumber(issue.number);
    const ik = n ? issueKey(n.number, n.value) : issue.number.toUpperCase();
    if (issue.volumeId) {
      const viaCv = byVolumeIssue.get(`${issue.volumeId}|${ik}`);
      if (viaCv) return { comic: viaCv, series: seriesByKey.get(viaCv.seriesKey) ?? null };
      const matched = byVolume.get(issue.volumeId);
      if (matched) return { comic: null, series: matched };
    }
    if (!issue.volumeName) return { comic: null, series: null };
    // A series of yours by the same name that isn't matched to another ComicVine series:
    // the one that started most recently before this issue came out.
    const year = yearOf(issue.coverDate);
    let candidates = (byName.get(seriesKey(issue.volumeName)) ?? []).filter((s) => !s.cvId || s.cvId === issue.volumeId);
    // A reading list may say when the series started: that settles which of several it is.
    if (issue.startYear && candidates.length > 1) {
      const same = candidates.filter((s) => {
        const y = startYear(s);
        return y != null && Math.abs(y - issue.startYear!) <= 1;
      });
      if (same.length) candidates = same;
    }
    if (year && candidates.length > 1) {
      const dated = candidates.filter((s) => {
        const y = startYear(s);
        return y != null && y <= year + 1;
      });
      if (dated.length) {
        const latest = Math.max(...dated.map((s) => startYear(s)!));
        candidates = dated.filter((s) => startYear(s) === latest);
      }
    }
    for (const s of candidates) {
      const c = s.comics.find((x) => x.number != null && issueKey(x.number, x.numberValue) === ik);
      if (c && (!year || !c.year || Math.abs(c.year - year) <= 2)) return { comic: c, series: s };
    }
    return { comic: null, series: candidates.length === 1 ? candidates[0] : null };
  };
}

/**
 * Storylines across series: ComicVine story arcs you added (every issue, in
 * reading order, with the ones you don't have), arcs that ComicVine's issue
 * details put your comics in, and StoryArc tags in your files. A storyline
 * you put in your own order keeps it.
 */
function buildStorylines(comics: Comic[], locate: Locator, arcs: Record<string, CvArc>, orders: Record<string, StorylineOrder>): Storyline[] {

  const out: Storyline[] = [];
  const finish = (s: Omit<Storyline, 'owned' | 'read' | 'years' | 'seriesKeys' | 'seriesCount' | 'ordered'>): Storyline => {
    const yours = s.entries.filter((e): e is ComicEntry => e.kind === 'comic');
    const years = [
      ...yours.map((e) => e.comic.year).filter((y): y is number => y != null),
      ...s.entries.map((e) => (e.kind === 'missing' ? yearOf(e.coverDate) : null)).filter((y): y is number => y != null),
    ];
    const seriesKeys = [...new Set(s.entries.map((e) => (e.kind === 'comic' ? e.comic.seriesKey : e.seriesKey)).filter((k): k is string => !!k))];
    const runs = new Set(
      s.entries.map((e) => (e.kind === 'comic' ? `k:${e.comic.seriesKey}` : e.seriesKey ? `k:${e.seriesKey}` : `n:${seriesKey(e.seriesName)}`)),
    );
    return {
      ...s,
      seriesCount: runs.size,
      owned: yours.length,
      read: yours.filter((e) => e.comic.status === 'read').length,
      years: years.length ? [Math.min(...years), Math.max(...years)] : null,
      seriesKeys,
      ordered: false,
    };
  };

  // Your comics that ComicVine's issue details put in each arc.
  const detailArcs = new Map<number, { name: string; comics: Comic[] }>();
  for (const c of comics) {
    for (const a of c.cvDetail?.arcs ?? []) {
      const e = detailArcs.get(a.id) ?? { name: a.name, comics: [] as Comic[] };
      e.comics.push(c);
      detailArcs.set(a.id, e);
    }
  }
  const byDate = (a: Comic, b: Comic) =>
    (a.cvDetail?.coverDate ?? comicDate(a)).localeCompare(b.cvDetail?.coverDate ?? comicDate(b)) || naturalCompare(a.seriesName, b.seriesName) || compareComics(a, b);

  // 1. Storylines fetched from ComicVine.
  for (const arc of Object.values(arcs)) {
    if (!arc || arc.hidden) continue;
    const entries: StorylineEntry[] = [];
    const used = new Set<string>();
    for (const issue of arc.issues) {
      const { comic, series: s } = locate(issue);
      if (comic) {
        if (!used.has(comic.id)) entries.push({ kind: 'comic', comic, key: `cv${issue.id}` });
        used.add(comic.id);
      } else {
        entries.push({
          kind: 'missing',
          id: `cv${issue.id}`,
          seriesName: issue.volumeName ?? s?.name ?? '',
          number: issue.number ?? null,
          seriesKey: s?.key ?? null,
          coverDate: issue.coverDate ?? null,
          image: issue.image ? cvImageUrl(issue.image) : null,
          title: issue.name ?? null,
        });
      }
    }
    for (const c of (detailArcs.get(arc.id)?.comics ?? []).sort(byDate)) {
      if (!used.has(c.id)) entries.push({ kind: 'comic', comic: c, key: `f:${c.id}` });
      used.add(c.id);
    }
    out.push(
      finish({
        key: `cv-${arc.id}`,
        name: arc.name,
        cvId: arc.id,
        publisher: arc.publisher,
        deck: arc.deck,
        description: arc.description || null,
        url: arc.url,
        image: arc.image ? cvImageUrl(arc.image) : null,
        complete: true,
        entries,
        total: arc.issues.length,
        sources: ['comicvine'],
      }),
    );
  }

  // 2. Arcs ComicVine names in your issues' details, not fetched whole yet.
  for (const [id, e] of detailArcs) {
    if (arcs[String(id)]) continue;
    out.push(
      finish({
        key: `cv-${id}`,
        name: e.name,
        cvId: id,
        publisher: null,
        deck: null,
        description: null,
        url: null,
        image: null,
        complete: false,
        entries: e.comics.sort(byDate).map((comic) => ({ kind: 'comic', comic, key: `f:${comic.id}` })),
        total: null,
        sources: ['comicvine'],
      }),
    );
  }

  // 3. StoryArc tags in your files. Comics already in a ComicVine storyline of the same name stay there.
  const tagged = new Map<string, { names: Map<string, number>; items: Array<{ comic: Comic; part: number | null }> }>();
  for (const c of comics) {
    (c.info?.storyArc ?? []).forEach((name, at) => {
      const k = creatorKey(name);
      if (!k) return;
      const e = tagged.get(k) ?? { names: new Map<string, number>(), items: [] as Array<{ comic: Comic; part: number | null }> };
      e.names.set(name, (e.names.get(name) ?? 0) + 1);
      const part = parseFloat(c.info?.storyArcNumber?.[at] ?? '');
      e.items.push({ comic: c, part: Number.isFinite(part) ? part : null });
      tagged.set(k, e);
    });
  }
  for (const [k, e] of tagged) {
    const inCv = new Set(
      out.filter((s) => s.cvId && creatorKey(s.name) === k).flatMap((s) => s.entries.flatMap((x) => (x.kind === 'comic' ? [x.comic.id] : []))),
    );
    const rest = e.items.filter((x) => !inCv.has(x.comic.id));
    if (!rest.length) continue;
    rest.sort((a, b) => (a.part ?? Infinity) - (b.part ?? Infinity) || comicDate(a.comic).localeCompare(comicDate(b.comic)) || naturalCompare(a.comic.seriesName, b.comic.seriesName) || compareComics(a.comic, b.comic));
    out.push(
      finish({
        key: `tag-${k}`,
        name: [...e.names.entries()].sort((a, b) => b[1] - a[1])[0][0],
        cvId: null,
        publisher: mostCommon(rest.map((x) => x.comic.publisher)),
        deck: null,
        description: null,
        url: null,
        image: null,
        complete: false,
        entries: rest.map((x) => ({ kind: 'comic', comic: x.comic, key: `f:${x.comic.id}` })),
        total: null,
        sources: ['tags'],
      }),
    );
  }

  // A comic is keyed by its file until the whole storyline is fetched, then by its ComicVine issue:
  // an order saved either way still applies.
  const aliases = (e: StorylineEntry) => (e.kind === 'comic' ? [e.key, `f:${e.comic.id}`, ...(e.comic.cvIssueId ? [`cv${e.comic.cvIssueId}`] : [])] : [e.id]);
  for (const s of out) {
    const keys = orders[s.key]?.keys;
    const known = new Set(keys);
    if (keys?.length && s.entries.some((e) => aliases(e).some((k) => known.has(k)))) {
      s.entries = applyOrder(s.entries, keys, aliases);
      s.ordered = true;
    }
    for (const e of s.entries) if (e.kind === 'comic') e.comic.storylines.push({ key: s.key, name: s.name });
  }
  return out.sort((a, b) => naturalCompare(sortableName(a.name), sortableName(b.name)) || (a.years?.[0] ?? 0) - (b.years?.[0] ?? 0));
}

/** When a series started, for telling apart series with the same name. */
export function seriesStartYear(s: Series): number | null {
  return startYear(s);
}

/** Reading list items for a run of entries: a storyline saved as a list, say. */
export function listItemsFrom(entries: StorylineEntry[], seriesByKey: Map<string, Series>): NewListItem[] {
  return entries.map((e) => {
    if (e.kind === 'comic') {
      const s = seriesByKey.get(e.comic.seriesKey);
      return itemFromComic({ ...e.comic, seriesStart: s ? startYear(s) : null, cvSeriesId: s?.cvId ?? null });
    }
    const s = e.seriesKey ? seriesByKey.get(e.seriesKey) : undefined;
    const cv = /^cv(\d+)$/.exec(e.id);
    return {
      series: e.seriesName,
      number: e.number,
      volume: s ? startYear(s) : null,
      year: yearOf(e.coverDate),
      cvIssueId: cv ? parseInt(cv[1], 10) : null,
      cvSeriesId: s?.cvId ?? null,
    };
  });
}

/** Reading list items for some of your comics. */
export function listItemsForComics(comics: Comic[], seriesByKey: Map<string, Series>): NewListItem[] {
  return listItemsFrom(
    comics.map((comic) => ({ kind: 'comic', comic, key: comic.id })),
    seriesByKey,
  );
}

/** Your reading lists, each issue found in your library or shown as missing. */
function buildLists(lists: Record<string, ReadingList>, locate: Locator, byId: Map<string, Comic>): ReadingListView[] {
  const out: ReadingListView[] = [];
  const listEntry = (item: ReadingListItem): StorylineEntry => {
    const mine = item.f ? byId.get(item.f) : undefined;
    const found = mine
      ? { comic: mine, series: null }
      : locate({
          id: item.cvIssueId ?? 0,
          volumeId: item.cvSeriesId ?? undefined,
          volumeName: item.series,
          number: item.number ?? undefined,
          coverDate: item.year ? String(item.year) : null,
          startYear: item.volume ?? null,
        });
    if (found.comic) return { kind: 'comic', comic: found.comic, key: item.id };
    return {
      kind: 'missing',
      id: item.id,
      seriesName: found.series?.name ?? item.series,
      number: item.number,
      seriesKey: found.series?.key ?? null,
      coverDate: item.year ? String(item.year) : null,
      image: (() => {
        const n = item.number ? normalizeIssueNumber(item.number) : null;
        return n && found.series?.cvCovers ? (found.series.cvCovers[issueKey(n.number, n.value)] ?? null) : null;
      })(),
      title: null,
    };
  };
  for (const [id, list] of Object.entries(lists)) {
    if (!list || list.deleted) continue;
    const entries: StorylineEntry[] = [];
    // Each comic once, where the list first has it: reading on from it must go forward.
    const placed = new Set<string>();
    for (const item of sortItems(list.items)) {
      const entry = listEntry(item);
      if (entry.kind === 'comic') {
        if (placed.has(entry.comic.id)) continue;
        placed.add(entry.comic.id);
      }
      entries.push(entry);
    }
    const yours = entries.filter((e): e is ComicEntry => e.kind === 'comic');
    out.push({
      id,
      name: list.name,
      source: list.source ?? null,
      entries,
      owned: yours.length,
      read: yours.filter((e) => e.comic.status === 'read').length,
      createdAt: list.createdAt,
      updatedAt: list.updatedAt,
    });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt || naturalCompare(a.name, b.name));
}

/** Characters and teams: who's in the issues you have, and the casts ComicVine lists for matched series. */
function buildCharacters(comics: Comic[], series: Series[]): CharacterEntry[] {
  const map = new Map<string, { names: Map<string, number>; teamVotes: number; charVotes: number; comics: Set<string>; series: Map<string, number> }>();
  const touch = (name: string, team: boolean) => {
    const k = creatorKey(name);
    if (!k) return null;
    let e = map.get(k);
    if (!e) map.set(k, (e = { names: new Map(), teamVotes: 0, charVotes: 0, comics: new Set(), series: new Map() }));
    e.names.set(name, (e.names.get(name) ?? 0) + 1);
    if (team) e.teamVotes++;
    else e.charVotes++;
    return e;
  };
  for (const c of comics) {
    for (const n of c.characters) touch(n, false)?.comics.add(c.id);
    for (const n of c.teams) touch(n, true)?.comics.add(c.id);
  }
  for (const s of series) {
    for (const ch of s.cv?.characters ?? []) {
      const e = touch(ch.name, false);
      if (e) e.series.set(s.key, Math.max(e.series.get(s.key) ?? 0, ch.count));
    }
  }
  return [...map.entries()]
    .map(([key, e]) => ({
      key,
      name: [...e.names.entries()].sort((a, b) => b[1] - a[1])[0][0],
      team: e.teamVotes > e.charVotes,
      comicIds: [...e.comics],
      series: [...e.series.entries()].map(([k, count]) => ({ key: k, count })).sort((a, b) => b.count - a.count),
    }))
    .sort((a, b) => naturalCompare(sortableName(a.name), sortableName(b.name)));
}

const creatorKeys = new Map<string, string>();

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

/** Re-attach bookmarks to files whose Dropbox id changed, the same way reading records follow them. */
export function relinkBookmarks(files: FileEntry[], bookmarks: Record<string, Bookmark>): Record<string, Bookmark> | null {
  const ids = new Set(files.map((f) => f.id));
  const byHash = new Map(files.map((f) => [f.hash, f]));
  const byPath = new Map(files.map((f) => [f.pathLower, f]));
  const patch: Record<string, Bookmark> = {};
  for (const b of Object.values(bookmarks)) {
    if (!b || b.deleted || ids.has(b.f)) continue;
    const target = (b.h && byHash.get(b.h)) || (b.p && byPath.get(b.p.toLowerCase()));
    if (!target) continue;
    const key = bookmarkKey(target.id, b.page);
    if (!bookmarks[key] && !patch[key]) patch[key] = { ...b, f: target.id, h: target.hash, p: target.path };
  }
  return Object.keys(patch).length ? patch : null;
}

export interface Relinked {
  reading: Record<string, ReadingRecord>;
  overrides: Record<string, ComicOverride>;
  /** Old file ids whose records all moved, to prune. */
  moved: string[];
}

/**
 * Moves reading records and corrections left under Dropbox file ids that are
 * gone onto the files that replaced them: a comic deleted and uploaded again,
 * or restored from backup, comes back with a new id. A record follows the file
 * now at the same path, or failing that the one file with the same content.
 * `prev` is the file list from before the scan, which knows where each
 * vanished id was; records that carry their own path and hash work without it.
 * Only files that were inside the folders still being scanned count as gone:
 * a folder you stopped including keeps its records where they are.
 */
export function relinkMovedFiles(
  prev: FileEntry[],
  next: FileEntry[],
  reading: Record<string, ReadingRecord>,
  overrides: Record<string, ComicOverride>,
  roots?: string[],
): Relinked | null {
  const nextIds = new Set(next.map((f) => f.id));
  const prevById = new Map(prev.map((f) => [f.id, f]));
  const scanned = (path: string | undefined) =>
    !roots || (!!path && roots.some((r) => r === '/' || path.toLowerCase().startsWith(`${r.toLowerCase()}/`)));
  const orphans = new Set(
    [...Object.keys(reading), ...Object.keys(overrides)].filter(
      (id) => !nextIds.has(id) && scanned(prevById.get(id)?.path ?? reading[id]?.p ?? overrides[id]?.p),
    ),
  );
  if (!orphans.size) return null;
  const byPath = new Map(next.map((f) => [f.pathLower, f]));
  const byHash = new Map<string, FileEntry[]>();
  for (const f of next) {
    const list = byHash.get(f.hash);
    if (list) list.push(f);
    else byHash.set(f.hash, [f]);
  }
  const targetFor = (oldId: string, h: string | undefined, p: string | undefined, taken: (f: FileEntry) => boolean): FileEntry | null => {
    const was = prevById.get(oldId);
    const path = was?.pathLower ?? p?.toLowerCase();
    const atPath = path ? byPath.get(path) : undefined;
    // The file now at the old path, unless it already has records of its own.
    if (atPath) return taken(atPath) ? null : atPath;
    const hash = was?.hash ?? h;
    const same = hash ? (byHash.get(hash) ?? []).filter((f) => !taken(f)) : [];
    return same.length === 1 ? same[0] : null;
  };

  const readingOut: Record<string, ReadingRecord> = {};
  const overridesOut: Record<string, ComicOverride> = {};
  const movedReading = new Set<string>();
  const movedOverrides = new Set<string>();
  for (const id of orphans) {
    const rec = reading[id];
    if (rec) {
      const t = targetFor(id, rec.h, rec.p, (f) => !!reading[f.id] || !!readingOut[f.id]);
      if (t) {
        readingOut[t.id] = { ...rec, h: t.hash, p: t.path };
        movedReading.add(id);
      }
    }
    const ov = overrides[id];
    if (ov) {
      // Corrections saved before they carried a path follow the reading record's.
      const t = targetFor(id, ov.h ?? rec?.h, ov.p ?? rec?.p, (f) => !!overrides[f.id] || !!overridesOut[f.id]);
      if (t) {
        overridesOut[t.id] = { ...ov, h: t.hash, p: t.path };
        movedOverrides.add(id);
      }
    }
  }
  const moved = [...orphans].filter((id) => (!reading[id] || movedReading.has(id)) && (!overrides[id] || movedOverrides.has(id)) && (movedReading.has(id) || movedOverrides.has(id)));
  if (!movedReading.size && !movedOverrides.size) return null;
  return { reading: readingOut, overrides: overridesOut, moved };
}

/**
 * Re-attach reading records to files whose Dropbox id changed (deleted and
 * re-uploaded, or restored from backup) by matching content hash, then path.
 */
export function relinkReading(files: FileEntry[], reading: Record<string, ReadingRecord>): Record<string, ReadingRecord> | null {
  const ids = new Set(files.map((f) => f.id));
  const orphans = Object.entries(reading).filter(([id]) => !ids.has(id));
  if (!orphans.length) return null;
  const byHash = new Map<string, FileEntry>();
  const byPath = new Map<string, FileEntry>();
  for (const f of files) {
    if (!reading[f.id]) {
      byHash.set(f.hash, f);
      byPath.set(f.pathLower, f);
    }
  }
  const patch: Record<string, ReadingRecord> = {};
  for (const [, rec] of orphans) {
    const target = (rec.h && byHash.get(rec.h)) || (rec.p && byPath.get(rec.p.toLowerCase()));
    if (target && !patch[target.id]) patch[target.id] = { ...rec, h: target.hash, p: target.path };
  }
  return Object.keys(patch).length ? patch : null;
}
