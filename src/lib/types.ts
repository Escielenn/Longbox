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
  modified: string;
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
}

export interface ReadingRecord {
  read: boolean;
  /** Zero-based page the reader was last on. */
  page: number;
  pages: number;
  updatedAt: number;
  readAt?: number;
  openedAt?: number;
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
  updatedAt: number;
}

export interface SeriesOverride {
  name?: string;
  ranges?: string;
  cvId?: number;
  publisher?: string;
  manga?: boolean;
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
  updatedAt: number;
}

/** Everything that syncs through Dropbox as state.json. */
export interface SyncedState {
  version: 1;
  settings: SyncedSettings;
  reading: Record<string, ReadingRecord>;
  comicOverrides: Record<string, ComicOverride>;
  seriesOverrides: Record<string, SeriesOverride>;
}

/** Cache of archive metadata and ComicVine lookups, synced as metadata.json. */
export interface SyncedMeta {
  version: 1;
  comics: Record<string, ComicMeta>;
  cv: Record<string, CvVolume>;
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
  version: 1;
  notes: Record<string, IssueNote>;
  bookmarks: Record<string, Bookmark>;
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
