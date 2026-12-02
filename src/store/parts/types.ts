/** The store's shapes: what it holds and what it can do. */
import type { TagMatchResult } from '../../lib/autoMatch';
import type { Library } from '../../lib/library';
import type { NewListItem } from '../../lib/lists';
import type { AnnotationPatch } from '../../lib/annotations';
import type { Annotation, AnnotationAnchor, ComicMeta, ComicOverride, CvArc, CvIssueDetail, CvVolume, FileEntry, IssueNote, ReadingListItem, SeriesOverride, SyncedAnnotations, SyncedCollection, SyncedLists, SyncedMeta, SyncedSettings, SyncedState, ThemeChoice } from '../../lib/types';
import type { Backup } from '../../lib/backup';
import type { DropboxBackup } from '../../lib/dropbox/backups';
import type { Provider } from '../../lib/account/config';

export type Phase = 'boot' | 'setup' | 'signed-out' | 'folders' | 'ready';

/** Comic corrections as they were before a change, for Undo (null: there were none). */
export type OverrideSnapshot = Record<string, Omit<ComicOverride, 'updatedAt'> | null>;

/** Which issue a note is about: its note key, plus the file when there is a digital copy. */
export interface NoteTarget {
  key: string;
  fileId?: string;
  /** The note as currently shown, so a change keeps the rest of it. */
  current?: IssueNote | null;
}

export interface NotePatch {
  rating?: number | null;
  print?: boolean;
  read?: boolean;
}

export type FitMode = 'page' | 'width' | 'height' | 'original';

export type LayoutMode = 'auto' | 'single' | 'double';

export interface ReaderPrefs {
  fit: FitMode;
  layout: LayoutMode;
  direction: 'ltr' | 'rtl';
  continuous: boolean;
  background: 'ink' | 'slate' | 'paper';
  /** Outline the boxes notes are about on the page as the reader opens (notes turned on). */
  noteBoxes?: boolean;
}

export interface LocalSettings {
  theme: ThemeChoice;
  archiveCacheMB: number;
  /** Space for comics downloaded for offline reading. */
  offlineMB: number;
  shareCovers: boolean;
  reader: ReaderPrefs;
  /** Your Metron sign-in, for each issue's credits. Kept on this device only, never in Dropbox. */
  metron?: { user: string; password: string };
}

export interface ScanStatus {
  running: boolean;
  seen: number;
  error: string | null;
  lastScan: number | null;
}

export interface SyncStatus {
  status: 'idle' | 'pending' | 'saving' | 'error' | 'offline';
  error: string | null;
  lastSaved: number | null;
  /** How big Longbox's own files in Dropbox were when last seen, in bytes (null: not known). */
  sizes?: { state: number | null; meta: number | null; metaLargest: number | null; collection: number | null; lists: number | null; annotations?: number | null };
}

export interface Account {
  name: string;
  email: string;
}

/** The Longbox account signed in on this device (see lib/account). */
export interface Member {
  name: string;
  email: string | null;
  role: 'owner' | 'member';
  /** The Dropbox the account keeps, when it has one. */
  dropbox: { accountId: string; name: string | null; email: string | null } | null;
  /** The Dropbox app key this account's devices connect with. */
  appKey: string | null;
}

export interface StoreData {
  phase: Phase;
  authError: string | null;
  account: Account | null;
  /** The Longbox account signed in here, once looked up; null when none (or not looked up yet). */
  member: Member | null;
  files: FileEntry[];
  cursors: Record<string, string>;
  state: SyncedState;
  meta: SyncedMeta;
  collection: SyncedCollection;
  /** Reading lists and your storyline orders (lists.json). */
  lists: SyncedLists;
  /** Your notes and marginalia (annotations/notes-*.json). */
  annotations: SyncedAnnotations;
  library: Library;
  scan: ScanStatus;
  sync: SyncStatus;
  local: LocalSettings;
}

export interface StoreActions {
  boot(): Promise<void>;
  saveAppKey(key: string): void;
  connect(): Promise<void>;
  /**
   * Disconnect Dropbox and clear this account's library from the device.
   * Resolves 'unsaved' (and stays connected) when recent changes couldn't
   * reach Dropbox, unless `force` says to go ahead anyway.
   */
  signOut(force?: boolean): Promise<'done' | 'unsaved'>;
  /** Look up the Longbox account signed in on this device. Null when there's none, or it was signed out or removed. */
  loadMember(): Promise<Member | null>;
  /** Sign in to a Longbox account with a passkey; this device then reads the account's Dropbox. */
  signInWithPasskey(): Promise<void>;
  /** Sign in to a Longbox account with Google or Apple: leaves the page, and finishes when it comes back (in boot). */
  signInWithProvider(provider: Provider): Promise<void>;
  /**
   * Sign in with a sign-in code made on another device (or a pasted sign-in
   * link); this device then reads the account's Dropbox. Resolves 'join' and
   * signs nothing in when the code is an invite to make an account.
   */
  signInWithCode(code: string): Promise<'signed-in' | 'join'>;
  /** An account was just signed in here (Google, Apple, a passkey, a code or an invite link): take its Dropbox, or ask for one. */
  accountSignedIn(): Promise<void>;
  /** Keep this device's Dropbox connection with the account, so other devices can use it. */
  keepDropboxWithAccount(): Promise<void>;
  /** Read the account's Dropbox on this device in place of the one it connected itself. */
  useAccountDropbox(): Promise<void>;
  /** Take Dropbox off the account (every device signed in to it loses Dropbox), then sign this device out. */
  removeDropboxFromAccount(): Promise<void>;
  setRoots(roots: string[]): Promise<void>;
  rescan(full?: boolean): Promise<void>;
  recordPage(fileId: string, page: number, pages: number): void;
  markRead(fileIds: string[], read: boolean): void;
  setComicOverride(fileId: string, patch: Omit<ComicOverride, 'updatedAt'> | null): void;
  /** Change some fields of several comics' corrections, keeping the rest. Returns what to restore for Undo. */
  patchComicOverrides(fileIds: string[], patch: Partial<Omit<ComicOverride, 'updatedAt'>>): OverrideSnapshot;
  /** File comics under an existing series (by key), or a new one (by name). Returns what to restore for Undo. */
  moveComics(fileIds: string[], target: { key: string; name: string } | { name: string }): OverrideSnapshot;
  restoreComicOverrides(snapshot: OverrideSnapshot): void;
  /** Show these publishers (and every spelling of them) under one name. */
  mergePublishers(keys: string[], name: string): void;
  /** Undo a merge: let these publisher keys show under their own names again. */
  separatePublishers(keys: string[]): void;
  setSeriesOverride(key: string, patch: Partial<Omit<SeriesOverride, 'updatedAt'>> | null): void;
  /** The same change to many series at once, in one rebuild. */
  setSeriesOverrides(keys: string[], patch: Partial<Omit<SeriesOverride, 'updatedAt'>>): void;
  setSettings(patch: Partial<Omit<SyncedSettings, 'updatedAt'>>): void;
  setLocal(patch: Partial<LocalSettings>): void;
  setReaderPrefs(patch: Partial<ReaderPrefs>): void;
  recordMeta(hash: string, meta: ComicMeta): void;
  setCvVolume(volume: CvVolume): void;
  /** Fetch the cover of every issue in a matched ComicVine volume (for missing issues). Resolves to how many it found. */
  loadCvCovers(volumeId: number, fresh?: boolean): Promise<number>;
  /** Fetch a matched volume again: its issue list, credits and covers. */
  refreshCvVolume(volumeId: number): Promise<{ issues: number; covers: number }>;
  /** Fetch a matched volume's description, cast and issue ids if this record predates them. */
  ensureCvDetails(volumeId: number): Promise<void>;
  /** Keep one issue's ComicVine details. */
  recordCvIssue(detail: CvIssueDetail): void;
  /** Fetch a ComicVine storyline with all its issues and add it to your storylines. */
  addStoryline(arcId: number, fresh?: boolean): Promise<CvArc>;
  /** Take a storyline off your storylines, or put it back. */
  setStorylineHidden(arcId: number, hidden: boolean): void;
  setIssueNotes(targets: NoteTarget[], patch: NotePatch): void;
  /** Adds a bookmark, or removes it if the page already has one. Resolves to true when added. */
  toggleBookmark(fileId: string, page: number): boolean;
  removeBookmark(fileId: string, page: number): void;
  setBookmarkNote(fileId: string, page: number, note: string): void;
  /** A new note. Returns its id. */
  /** Write a note; returns its id. `extra` holds its subjects and quotation. */
  addAnnotation(anchor: AnnotationAnchor, text: string, tags?: string[], label?: string, extra?: Pick<AnnotationPatch, 'subjects' | 'quote'>): string;
  /** Change a note's text, tags, or what it's attached to. */
  /** Change a note. `quiet` is for Longbox's own bookkeeping (a page's fingerprint): the note doesn't count as changed by you. */
  updateAnnotation(id: string, patch: AnnotationPatch, opts?: { quiet?: boolean }): void;
  /** Delete a note; it stays as a tombstone so the deletion syncs, and restoreAnnotation brings it back. */
  deleteAnnotation(id: string): void;
  restoreAnnotation(id: string): void;
  /** Put notes read from an export in, as planned by planImport (already merged with the ones here). */
  importAnnotations(notes: Record<string, Annotation>): void;
  /** A new reading list, empty or with these issues. Returns its id. */
  createList(name: string, items?: NewListItem[], source?: string): string;
  renameList(id: string, name: string): void;
  /** Delete a list; it stays as a tombstone so the deletion syncs, and restoreList brings it back. */
  deleteList(id: string): void;
  restoreList(id: string): void;
  /** Add issues to the end of a list, leaving out ones it has already. Returns how many went in. */
  addToList(id: string, items: NewListItem[]): number;
  /** Move an issue in a list to sit between two others (null: the start or the end). */
  moveListItem(id: string, itemId: string, place: { after: string | null; before: string | null }): void;
  /** Take an issue out of a list; putBackListItem undoes it. */
  removeListItem(id: string, itemId: string): void;
  putBackListItem(id: string, item: ReadingListItem): void;
  /** Your own order for a storyline, by entry key; null goes back to the usual order. */
  setStorylineOrder(key: string, keys: string[] | null): void;
  /** Link a series to a ComicVine volume (one of many, perhaps: the library catches up a moment later). */
  matchSeries(seriesKey: string, volume: CvVolume): void;
  /** Match every series whose files' tags name its ComicVine issue. */
  matchTagged(opts?: { stop?: () => boolean; onStep?: (done: number, total: number) => void }): Promise<TagMatchResult>;
  /** A backup of everything Longbox keeps that you made, and what came from ComicVine (never the ComicVine key). */
  makeBackup(): Backup;
  /** Merge a backup in (the newest change winning), or replace everything with it on every device. */
  restoreBackup(backup: Backup, mode: 'merge' | 'replace'): void;
  /** Save a backup to Dropbox now; resolves with the backups kept there, newest first. */
  backUpToDropbox(): Promise<DropboxBackup[]>;
  flush(): Promise<void>;
  /** Write the local copy now and send pending changes to Dropbox (before the page goes away). */
  saveNow(): Promise<void>;
  /** The reader closed: bring the library up to date with the pages just read. */
  settleReading(): void;
}

export type Store = StoreData & StoreActions;
