import type { ComicInfo, Creators } from './comicInfo';

/** One comic file found in Dropbox. */
export interface FileEntry {
  /** Dropbox file id ("id:..."). Survives renames and moves. */
  id: string;
  path: string;
  pathLower: string;
  name: string;
  size: number;
  /** Dropbox content_hash. Used to key covers and metadata so they survive moves. */
  hash: string;
  /** Dropbox server_modified: when the file's current contents were saved. */
  modified: string;
  /**
   * When Longbox first saw this file, kept when the file is rewritten (say,
   * with its details saved into it) or moved. Older entries lack it; read
   * it through fileAddedAt, which falls back to modified.
   */
  added?: string;
  root: string;
}

/** What Longbox learned by looking inside an archive. Keyed by content hash. */
export interface ComicMeta {
  v: number;
  info?: ComicInfo | null;
  pages?: number;
  scannedAt: number;
  error?: string;
  /**
   * The file itself can't give a cover (password-protected, not a comic
   * archive, damaged). `v` is the cover code's version, so a later fix retries.
   */
  noCover?: { code: string; v: number };
  /** When you chose your own cover image (kept in Apps/Longbox/covers/custom). */
  customCover?: number;
  /**
   * When the cover choice last changed: set to customCover when you choose an
   * image, and to the time you went back to the comic's own cover (with no
   * customCover). The cover choice merges on this, apart from what was learned
   * by looking inside the file, so opening a comic can't undo it.
   */
  customCoverAt?: number;
  /** The page the cover was made from, when Longbox noted it: opening the comic puts the cover right when its first page is another. */
  coverFrom?: string;
  /** When opening the comic put its cover right: a device whose copy of the cover is older fetches the new one. */
  coverAt?: number;
  /** Who worked on the issue, from Metron. Merges on its own `at`, apart from what was learned from the file. */
  metron?: MetronCredits;
}

/** An issue's credits from Metron (metron.cloud). */
export interface MetronCredits {
  /** Metron's issue id. */
  id: number;
  creators: Creators;
  /** Story arcs Metron puts the issue in, by name. */
  arcs?: string[];
  at: number;
}

export interface ReadingRecord {
  read: boolean;
  /** Zero-based page the reader was last on. */
  page: number;
  pages: number;
  updatedAt: number;
  readAt?: number;
  openedAt?: number;
  /** Marked read from a menu rather than finished in the reader: reading stats count it apart. */
  marked?: boolean;
  /** Content hash and path, kept so the record can follow a file that was re-uploaded. */
  h?: string;
  p?: string;
}

export interface ComicOverride {
  series?: string;
  /**
   * Filed by hand under this exact series (a Series key), from "Move to
   * series" or by dropping one series onto another. `series` then holds the
   * name it had when moved, for display.
   */
  seriesKey?: string;
  number?: string;
  volumeYear?: number;
  title?: string;
  publisher?: string;
  creators?: Creators;
  /** The file page (zero-based) that is printed page 1, so notes can cite the printed page number. */
  pageOne?: number;
  updatedAt: number;
  /** Archived: hidden from everything but the Archived page. The file stays in Dropbox. */
  archived?: boolean;
  /** Content hash and path of the file when corrected, so the corrections can follow a re-uploaded file. */
  h?: string;
  p?: string;
}

export interface SeriesOverride {
  name?: string;
  ranges?: string;
  cvId?: number;
  /** You took a ComicVine match off: don't match it again from the files' tags. */
  noAutoMatch?: boolean;
  publisher?: string;
  manga?: boolean;
  /** You follow the series: its new issues show under New issues (it needs a ComicVine match). */
  follow?: boolean;
  /** Show ComicVine's official cover for your issues instead of each file's first page (a cover you chose still wins). */
  officialCovers?: boolean;
  /** Archived: the series and its issues are hidden from everything but the Archived page. The files stay in Dropbox. */
  archived?: boolean;
  updatedAt: number;
}

export interface CvVolume {
  id: number;
  name: string;
  startYear: number | null;
  publisher: string | null;
  countOfIssues: number;
  issues: string[];
  people: Array<{ name: string; count: number }>;
  url: string | null;
  image: string | null;
  fetchedAt: number;
  /** Cover image of each issue, by issue key (see issueKey), for showing missing issues. */
  covers?: Record<string, string>;
  coversAt?: number;
  /** ComicVine's one-line summary of the series. */
  deck?: string | null;
  /** ComicVine's description as plain text (paragraphs split by blank lines), trimmed. */
  description?: string;
  /** Characters ComicVine lists for the run, most frequent first, with how many issues each is in. */
  characters?: Array<{ id: number; name: string; count: number }>;
  /** ComicVine issue ids by issue key, for looking up one issue's details. */
  issueIds?: Record<string, number>;
  /** Version of the fields fetched with the volume (see CV_DETAIL_VERSION); older records are fetched again. */
  detailV?: number;
}

/** A character, team or story arc as ComicVine names it. */
export interface CvRef {
  id: number;
  name: string;
}

/** One issue's details from ComicVine: what it's about, who's in it, which storylines it's part of. */
export interface CvIssueDetail {
  id: number;
  volumeId: number | null;
  number: string | null;
  name: string | null;
  deck: string | null;
  /** Plain text, trimmed. */
  description: string;
  coverDate: string | null;
  characters: CvRef[];
  teams: CvRef[];
  arcs: CvRef[];
  url: string | null;
  fetchedAt: number;
}

/** An issue in a ComicVine story arc. */
export interface CvArcIssue {
  id: number;
  /** Missing until the issue's series and number were looked up. */
  volumeId?: number;
  volumeName?: string;
  number?: string;
  coverDate?: string | null;
  name?: string | null;
  /** Packed cover URL (see packCvImage). */
  image?: string | null;
}

/** A storyline from ComicVine (a story arc), which can run through many series. */
export interface CvArc {
  id: number;
  name: string;
  publisher: string | null;
  deck: string | null;
  description: string;
  image: string | null;
  url: string | null;
  /** Reading order. */
  issues: CvArcIssue[];
  fetchedAt: number;
  /** Taken off your storylines. Kept (not deleted) so the removal syncs. */
  hidden?: boolean;
  updatedAt: number;
}

export type GapStart = 'one' | 'first-owned';
export type ThemeChoice = 'system' | 'light' | 'dark';

export interface SyncedSettings {
  roots: string[];
  gapStart: GapStart;
  comicvineKey?: string;
  /**
   * Publisher names chosen by hand, by publisher key (see publisherKey):
   * merging "Atlas" into "Marvel" files the key "atlas" under "Marvel".
   */
  publisherNames?: Record<string, string>;
  /** Save a backup to Dropbox each week, keeping the last four. On unless turned off. */
  weeklyBackups?: boolean;
  /** Notes and marginalia are turned on (absent: off, the default). */
  annotations?: boolean;
  /** The citation style notes are exported in (absent: MLA 9, the default). */
  citationStyle?: 'chicago';
  /** Filters saved on the Notes page, under a name, in the order saved (absent: none). */
  noteViews?: NoteView[];
  updatedAt: number;
  /**
   * When each setting last changed, so settings changed on two devices merge
   * one by one instead of the newer device's settings replacing all of them.
   * `publishers` stamps each publisher key, including ones taken back out of
   * publisherNames. Settings without a stamp count as changed at updatedAt.
   */
  changedAt?: SettingsStamps;
}

export interface SettingsStamps {
  roots?: number;
  gapStart?: number;
  comicvineKey?: number;
  weeklyBackups?: number;
  annotations?: number;
  citationStyle?: number;
  noteViews?: number;
  publishers?: Record<string, number>;
}

/** A filter on the Notes page, saved under a name. Each part left out means "any". */
export interface NoteView {
  id: string;
  name: string;
  /** Words to find. */
  q?: string;
  seriesKey?: string;
  /** What notes are on: issue, page, series, character, or with a quotation. */
  kind?: 'issue' | 'page' | 'series' | 'character' | 'quote' | 'run';
  /** A subject id ("character:hazel"). */
  subject?: string;
  tag?: string;
}

/** Everything that syncs through Dropbox as state.json. */
export interface SyncedState {
  /** File format version. Longbox reads any version and won't save over one newer than it knows (see SYNC_VERSION). */
  version: number;
  settings: SyncedSettings;
  reading: Record<string, ReadingRecord>;
  comicOverrides: Record<string, ComicOverride>;
  seriesOverrides: Record<string, SeriesOverride>;
  /**
   * Dropbox file ids whose reading record and corrections moved to a
   * re-uploaded copy of the file, with when. Older records under these ids
   * are dropped when merging, so they don't come back from another device.
   */
  pruned?: Record<string, number>;
  /**
   * Reading day by day (from 1.6 on), by local date (YYYY-MM-DD) and then by
   * device, so devices add up without counting anything twice: each only ever
   * adds to its own counts.
   */
  days?: Record<string, Record<string, DayCount>>;
}

/** One device's reading on one day. */
export interface DayCount {
  /** Pages turned to in the reader. */
  pages: number;
  /** Issues finished in the reader. */
  finished: number;
}

/** Cache of archive metadata and ComicVine lookups, synced as metadata.json. */
export interface SyncedMeta {
  version: number;
  comics: Record<string, ComicMeta>;
  cv: Record<string, CvVolume>;
  /** Storylines fetched from ComicVine, by story arc id. */
  arcs?: Record<string, CvArc>;
  /** Issue details fetched from ComicVine, by ComicVine issue id. */
  cvIssues?: Record<string, CvIssueDetail>;
  /**
   * Records dropped because their file was gone from your folders a month, by
   * content hash, and when: so every device drops them rather than putting
   * them back. Kept for six months.
   */
  pruned?: Record<string, number>;
  /** On this device only: the revision of Longbox 1.5's metadata.json last merged in. */
  legacyRev?: string;
}

/**
 * What you know about one issue beyond reading it here: your rating, whether
 * you own it in print, and whether you've read it some other way. Keyed by
 * series and issue number (see noteKey), so it works for issues that aren't
 * in Dropbox at all.
 */
export interface IssueNote {
  /** 1 to 5 stars; absent when unrated. */
  rating?: number;
  print?: boolean;
  /** Read outside Longbox, or marked read without a digital copy. */
  read?: boolean;
  /** Dropbox file id when the note was made on a digital copy, so it can follow a renamed series. */
  f?: string;
  updatedAt: number;
}

/** A page you marked to come back to. Keyed by `${fileId}@${page}`. */
export interface Bookmark {
  f: string;
  /** Zero-based page index. */
  page: number;
  note?: string;
  createdAt: number;
  updatedAt: number;
  /** Removed bookmarks stay as tombstones so the removal syncs. */
  deleted?: boolean;
  h?: string;
  p?: string;
}

/** Ratings, print copies and bookmarks, synced as collection.json. */
export interface SyncedCollection {
  version: number;
  notes: Record<string, IssueNote>;
  bookmarks: Record<string, Bookmark>;
}

/**
 * Where a note is attached. Called an annotation in the code, since "notes"
 * already means ratings and print copies there (IssueNote); the app calls it
 * a note.
 */
export type AnnotationAnchor =
  /**
   * One issue: its note key (see noteKey), plus the file when there's a
   * digital copy, so the note follows a renamed series. A note on one page
   * has its page (zero-based, the image's place in the file), and a note on a
   * part of a page (a panel, a balloon) has that part as a box too.
   */
  | {
      kind: 'issue';
      key: string;
      f?: string;
      h?: string;
      page?: number;
      rect?: NoteRect;
      /** A note on a page: a tiny fingerprint of the page's image (see pageFingerprint), to tell whether a replaced file still has the same page there. */
      fp?: string;
    }
  /**
   * A whole series, by series key. A note on a character in general is a
   * series note whose key is "@character:<character key>" (see
   * characterAnchor), so a Longbox that doesn't know character notes still
   * keeps them when it syncs.
   */
  | {
      kind: 'series';
      key: string;
      /**
       * A note on a run of issues (#1 to #6): their issue keys in the
       * series, in order. It's on the series' page and each issue's card. A
       * Longbox that doesn't know runs shows it as a note on the series.
       */
      issues?: string[];
    };

/** What a note can be about, besides where it's attached. */
export type NoteSubjectKind = 'character' | 'creator' | 'storyline' | 'series' | 'other';

/** A character, creator, storyline or series a note is about (or a subject typed with no match: kind "other", key ""). */
export interface NoteSubject {
  kind: NoteSubjectKind;
  key: string;
  /** As it was shown when picked, so it still reads well if it leaves the library. */
  name: string;
}

/** A box on a page, in fractions of the page's width and height (0 to 1), so it lands in the same place at any size. */
export interface NoteRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A note you wrote. Keyed by a random id. */
export interface Annotation {
  anchor: AnnotationAnchor;
  /** What it was attached to when last written ("Watchmen #1"), so it still reads well if the comic goes. */
  label?: string;
  /** The note itself, in Markdown. */
  text: string;
  tags?: string[];
  /** The characters, creators, storylines or series it's about. */
  subjects?: NoteSubject[];
  /** The exact words from a balloon or caption, kept apart from the note so exports can set them as a quotation. */
  quote?: string;
  createdAt: number;
  updatedAt: number;
  /** When this note changed before, newest first: how a merge tells an edit made on top of another from two made at once. */
  prev?: number[];
  /** When the image of its box was made: the image is annotation-images/<id>.jpg in Dropbox. */
  crop?: number;
  /** The id of the note this is the other version of, kept when two devices changed that note at once. */
  conflictOf?: string;
  /** Deleted notes stay as tombstones so the deletion syncs. */
  deleted?: boolean;
}

/** Your notes, synced as annotations/notes-0.json to notes-f.json (by the first character of each id). */
export interface SyncedAnnotations {
  version: number;
  notes: Record<string, Annotation>;
}

export function emptyAnnotations(): SyncedAnnotations {
  return { version: 1, notes: {} };
}

/** One issue in a reading list: enough to find it in your library, or to show it as missing. */
export interface ReadingListItem {
  /** Stable within the list. */
  id: string;
  series: string;
  number: string | null;
  /** The year the series started (ComicRack calls it Volume), when known. */
  volume?: number | null;
  /** The issue's own year, when known. */
  year?: number | null;
  cvIssueId?: number | null;
  cvSeriesId?: number | null;
  /** Dropbox file id of the comic it was added from, when there was one. */
  f?: string;
  /**
   * Its place: items go in order of this, then of id (so two devices adding
   * at once agree on the order). Lists saved before places go by position.
   */
  pos?: number;
  /** When it was added, or put back after being taken out. */
  at?: number;
  /** When it was last moved. */
  movedAt?: number;
}

/** A reading list: issues from any series, in the order you want to read them. */
export interface ReadingList {
  name: string;
  items: ReadingListItem[];
  /** The name of the CBL file it was imported from. */
  source?: string;
  createdAt: number;
  /** Its last change of any kind. */
  updatedAt: number;
  /** Deleted lists stay as tombstones so the deletion syncs. */
  deleted?: boolean;
  /**
   * When it was last renamed, and last deleted or brought back. Each change
   * merges on its own, so renaming a list on one device and adding to it on
   * another keeps both. Lists saved before these go by updatedAt.
   */
  nameAt?: number;
  deletedAt?: number;
  /** Items taken out, by id, with when: so taking one out reaches your other devices. */
  removed?: Record<string, number>;
}

/** Your own order for a storyline: its entries' keys, first to last. No keys: back to the usual order. */
export interface StorylineOrder {
  keys: string[];
  updatedAt: number;
}

/**
 * Reading lists and your storyline orders, synced as lists.json: a file of
 * their own, which versions of Longbox from before them never touch.
 */
export interface SyncedLists {
  version: number;
  lists: Record<string, ReadingList>;
  /** By storyline key. */
  orders: Record<string, StorylineOrder>;
}

export function emptyLists(): SyncedLists {
  return { version: 1, lists: {}, orders: {} };
}

export function emptyCollection(): SyncedCollection {
  return { version: 1, notes: {}, bookmarks: {} };
}

export function emptyState(): SyncedState {
  return {
    version: 1,
    settings: { roots: [], gapStart: 'one', updatedAt: 0 },
    reading: {},
    comicOverrides: {},
    seriesOverrides: {},
  };
}

export function emptyMeta(): SyncedMeta {
  return { version: 1, comics: {}, cv: {} };
}
