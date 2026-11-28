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
import { identifyOnce, splitByEra, volumeKey, type Identity } from './library/identify';
import { buildCharacters } from './library/people';
import { publisherFromPath, publisherKey, publisherResolver } from './library/publishers';
import { buildLists } from './library/readingLists';
import { compareComics, creatorKey, fileAddedAt, mergeNames, mostCommon, newer, sortableName, surnameSort } from './library/shared';
import { buildStorylines, makeLocator } from './library/storylines';
import { naturalCompare } from './naturalSort';
import { parseSeriesFolder, type ComicFormat } from './parseFilename';
import type { Bookmark, ComicMeta, ComicOverride, CvArc, CvIssueDetail, CvVolume, FileEntry, GapStart, IssueNote, ReadingList, ReadingRecord, SeriesOverride, StorylineOrder } from './types';

export { publisherFromPath, publisherKey } from './library/publishers';
export { seriesStartYear, listItemsFrom, listItemsForComics } from './library/readingLists';
export { relinkBookmarks, relinkMovedFiles, relinkReading } from './library/relink';
export type { Relinked } from './library/relink';
export { bookmarkKey, compareComics, creatorKey, fileAddedAt, surnameSort, sortableName } from './library/shared';
export { entryKey, nextInStoryline, gapLabel } from './library/storylines';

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
  /** The file page (zero-based) that is printed page 1, when you've set it. */
  pageOne?: number | null;
  /** ComicVine's cover for this issue, when the series is matched (a fallback for files that can't give one). */
  cvCover: string | null;
  /** Show cvCover in place of the file's own cover: the series is set to official covers, and you haven't chosen one yourself. */
  preferCvCover: boolean;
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
  /** Archived, on its own or with its series: shown only on the Archived page. */
  archived: boolean;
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
  /**
   * What you archived: whole series, and single issues of series you keep.
   * They're left out of everything else (byId and seriesByKey still find them).
   */
  archived: { series: Series[]; comics: Comic[] };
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

function statusOf(rec: ReadingRecord | null, note: IssueNote | null): { status: IssueStatus; progress: number } {
  if (rec?.read || note?.read) return { status: 'read', progress: 1 };
  if (!rec) return { status: 'unread', progress: 0 };
  if (rec.page > 0 && rec.pages > 0) return { status: 'reading', progress: Math.min(0.99, (rec.page + 1) / rec.pages) };
  return { status: 'unread', progress: 0 };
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
  const archivedSeries: Series[] = [];
  const archivedComics: Comic[] = [];
  /** A series from some of a group's comics (`whole` is the group, which names it). */
  const makeSeries = (group: Identity[], whole: Identity[]): Series => {
    const head = group[0];
    const key = keyOf(head);
    const so = input.seriesOverrides[key] ?? null;
    // Comics moved here by hand don't get a say in the name: their own files disagree with it.
    const native = whole.filter((i) => !i.override?.seriesKey);
    const displayName =
      so?.name ||
      mostCommon(native.map((i) => i.info?.series)) ||
      mostCommon(native.map((i) => (i.folder ? parseSeriesFolder(i.folder).name : null))) ||
      mostCommon(whole.map((i) => i.name)) ||
      whole[0].name;

    const seriesNotes = notesBySeries.get(key);
    const cv = so?.cvId ? input.cv[String(so.cvId)] ?? null : null;
    const cvCovers = cvCoverUrls(cv);
    const seriesComics: Comic[] = group.map((i) => {
      const rec = input.reading[i.file.id] ?? null;
      const ik = comicIssueKey({ number: i.number, numberValue: i.numberValue, id: i.file.id });
      const note = newer(seriesNotes?.get(ik), notesByFile.get(i.file.id));
      const { status, progress } = statusOf(rec, note);
      // Metron's credits fill in; the file's own tags and your edits come first.
      const creators: Creators = { ...(input.meta[i.file.hash]?.metron?.creators ?? {}), ...(i.info?.creators ?? {}), ...(i.override?.creators ?? {}) };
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
        pageOne: i.override?.pageOne ?? null,
        cvCover: i.number != null ? (cvCovers?.[ik] ?? null) : null,
        preferCvCover: !!so?.officialCovers && i.number != null && !!cvCovers?.[ik] && !input.meta[i.file.hash]?.customCover,
        cvIssueId,
        taggedCvId,
        cvDetail,
        summary: tagSummary ? { text: tagSummary, source: 'tags' } : cvSummary ? { text: cvSummary, source: 'comicvine' } : null,
        characters: mergeNames(i.info?.characters, cvDetail?.characters.map((r) => r.name)),
        teams: mergeNames(i.info?.teams, cvDetail?.teams.map((r) => r.name)),
        storylines: [],
        archived: !!i.override?.archived || !!so?.archived,
      };
    });
    seriesComics.sort(compareComics);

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
    const addedAt = Math.max(0, ...seriesComics.map((c) => fileAddedAt(c.file)));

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

    return {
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
    };
  };

  // Archived series and issues are kept apart: they show only on the Archived page.
  for (const whole of finalGroups) {
    if (input.seriesOverrides[keyOf(whole[0])]?.archived) {
      archivedSeries.push(makeSeries(whole, whole));
      continue;
    }
    const kept = whole.filter((i) => !i.override?.archived);
    if (kept.length) {
      const s = makeSeries(kept, whole);
      series.push(s);
      comics.push(...s.comics);
    }
    if (kept.length < whole.length) archivedComics.push(...makeSeries(whole.filter((i) => i.override?.archived), whole).comics);
  }

  const bySeriesName = (a: Series, b: Series) => naturalCompare(sortableName(a.name), sortableName(b.name)) || naturalCompare(a.volumeLabel ?? '', b.volumeLabel ?? '');
  series.sort(bySeriesName);
  archivedSeries.sort(bySeriesName);
  archivedComics.sort((a, b) => naturalCompare(sortableName(a.seriesName), sortableName(b.seriesName)) || compareComics(a, b));
  // Archived ones can still be looked up (to read one, or open its series), just not listed.
  const byId = new Map([...comics, ...archivedSeries.flatMap((s) => s.comics), ...archivedComics].map((c) => [c.id, c]));
  const seriesByKey = new Map([...series, ...archivedSeries].map((s) => [s.key, s]));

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
    archived: { series: archivedSeries, comics: archivedComics },
  };
}
