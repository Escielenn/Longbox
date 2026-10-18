/**
 * Builds the browsable library (series, issues, creators, runs) from the raw
 * file list plus everything Longbox knows: archive metadata, reading state and
 * the user's own corrections. Pure and deterministic, so it is cheap to rerun
 * whenever anything changes.
 */
import { CREATOR_ROLES, type ComicInfo, type CreatorRole, type Creators } from './comicInfo';
import { cvImageUrl } from './comicvine';
import { computeRun, issueKey, type IssueStatus, type RunResult } from './gaps';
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
  CvVolume,
  FileEntry,
  GapStart,
  IssueNote,
  ReadingRecord,
  SeriesOverride,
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

export interface Library {
  comics: Comic[];
  byId: Map<string, Comic>;
  series: Series[];
  seriesByKey: Map<string, Series>;
  creators: CreatorEntry[];
  creatorsByKey: Map<string, CreatorEntry>;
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
  gapStart: GapStart;
  notes?: Record<string, IssueNote>;
  bookmarks?: Record<string, Bookmark>;
  /** Publisher names chosen by hand, by publisher key. */
  publisherNames?: Record<string, string>;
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
  const ids = input.files.map((f) => identify(f, input.meta[f.hash], input.comicOverrides[f.id]));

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
      return {
        id: i.file.id,
        file: i.file,
        seriesKey: key,
        seriesName: displayName,
        number: i.number,
        numberValue: i.numberValue,
        title: i.title,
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

  return {
    comics,
    byId,
    series,
    seriesByKey,
    creators,
    creatorsByKey: new Map(creators.map((c) => [c.key, c])),
    bookmarks,
    publishers,
  };
}

export function creatorKey(name: string): string {
  return name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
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
