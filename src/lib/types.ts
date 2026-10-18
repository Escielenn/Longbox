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
}

export type GapStart = 'one' | 'first-owned';
export type ThemeChoice = 'system' | 'light' | 'dark';

export interface SyncedSettings {
  roots: string[];
  gapStart: GapStart;
  comicvineKey?: string;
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
