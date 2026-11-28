/**
 * Backups: everything Longbox keeps that you made (reading, ratings, your
 * notes and marginalia, print copies, bookmarks, reading lists and your storyline orders,
 * corrections, the storylines you added and the covers you chose), with what
 * came from ComicVine, in one compressed file. Never your ComicVine key.
 *
 * Restoring merges a backup in the way your devices merge, the newest change
 * winning; or replaces everything with it, stamped as the newest change so
 * every device takes it and what isn't in it goes everywhere too. Either way
 * this device's comic folders and ComicVine key stay as they are.
 */
import { isSyncedAnnotations, mergeAnnotations } from './annotations';
import {
  isNewerVersion,
  isSyncedCollection,
  isSyncedLists,
  isSyncedState,
  mergeCollection,
  mergeComicVinePart,
  mergeDays,
  mergeLists,
  mergeState,
  seedStamps,
  SYNC_VERSION,
} from './merge';
import type {
  Annotation,
  Bookmark,
  ComicMeta,
  CvArc,
  CvIssueDetail,
  CvVolume,
  IssueNote,
  ReadingList,
  SeriesOverride,
  StorylineOrder,
  SyncedAnnotations,
  SyncedCollection,
  SyncedLists,
  SyncedMeta,
  SyncedSettings,
  SyncedState,
} from './types';

export const BACKUP_FORMAT = 'longbox-backup';
/** The backup format this Longbox writes. It reads any backup up to this one. */
export const BACKUP_VERSION = 1;

/** A cover you chose for a comic (by content hash), or that you went back to its own. */
export interface CoverChoice {
  customCover?: number;
  customCoverAt: number;
}

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: number;
  /** When it was made. */
  madeAt: number;
  /** The Longbox that made it. */
  app: string;
  state: SyncedState;
  collection: SyncedCollection;
  lists: SyncedLists;
  /** Your notes (absent in backups made before Longbox had them). */
  annotations?: SyncedAnnotations;
  meta: {
    covers: Record<string, CoverChoice>;
    cv: Record<string, CvVolume>;
    arcs: Record<string, CvArc>;
    cvIssues: Record<string, CvIssueDetail>;
  };
}

/** Everything Longbox keeps in Dropbox, as the store holds it. */
export interface Kept {
  state: SyncedState;
  collection: SyncedCollection;
  lists: SyncedLists;
  annotations: SyncedAnnotations;
  meta: SyncedMeta;
}

export class BackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupError';
  }
}

/** Settings without the ComicVine key, which a backup never holds. */
function withoutKey(s: SyncedSettings): SyncedSettings {
  const { comicvineKey: _key, ...rest } = s;
  if (rest.changedAt) {
    const { comicvineKey: _at, ...stamps } = rest.changedAt;
    rest.changedAt = stamps;
  }
  return rest;
}

/** A backup of what's kept now. */
export function makeBackup(kept: Kept, app: string, now = Date.now()): Backup {
  const covers: Record<string, CoverChoice> = {};
  for (const [hash, m] of Object.entries(kept.meta.comics)) {
    const at = m.customCoverAt ?? m.customCover;
    if (!at) continue;
    covers[hash] = m.customCover ? { customCover: m.customCover, customCoverAt: at } : { customCoverAt: at };
  }
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    madeAt: now,
    app,
    state: { ...kept.state, settings: withoutKey(kept.state.settings) },
    collection: kept.collection,
    lists: kept.lists,
    annotations: kept.annotations,
    meta: { covers, cv: kept.meta.cv ?? {}, arcs: kept.meta.arcs ?? {}, cvIssues: kept.meta.cvIssues ?? {} },
  };
}

/** The backup as a file: JSON, compressed where the browser can. */
export async function encodeBackup(b: Backup): Promise<Blob> {
  const json = new Blob([JSON.stringify(b)], { type: 'application/json' });
  if (typeof CompressionStream === 'undefined') return json;
  const gz = await new Response(json.stream().pipeThrough(new CompressionStream('gzip'))).blob();
  return new Blob([gz], { type: 'application/gzip' });
}

function isObject(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

/** Read a backup file, compressed or not. Says plainly why when it isn't one Longbox can use. */
export async function decodeBackup(bytes: Uint8Array): Promise<Backup> {
  let text: string;
  try {
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      if (typeof DecompressionStream === 'undefined') throw new BackupError('This browser can’t open compressed backups. Try another browser.');
      text = await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    } else text = new TextDecoder().decode(bytes);
  } catch (err) {
    if (err instanceof BackupError) throw err;
    throw new BackupError('This file is damaged: it couldn’t be unpacked.');
  }
  let x: unknown;
  try {
    x = JSON.parse(text);
  } catch {
    throw new BackupError('This isn’t a Longbox backup.');
  }
  if (!isObject(x) || x.format !== BACKUP_FORMAT) throw new BackupError('This isn’t a Longbox backup.');
  const newer = typeof x.version !== 'number' || x.version > BACKUP_VERSION || [x.state, x.collection, x.lists, x.annotations].some((p) => isObject(p) && isNewerVersion(p));
  if (newer) throw new BackupError('This backup was made by a newer Longbox. Reload Longbox to update it, then try again.');
  if (!isSyncedState(x.state) || !isSyncedCollection(x.collection) || !isSyncedLists(x.lists)) throw new BackupError('This backup is missing parts, so Longbox won’t restore it.');
  const meta = isObject(x.meta) ? x.meta : {};
  const part = <T>(v: unknown): Record<string, T> => (isObject(v) ? (v as Record<string, T>) : {});
  return {
    format: BACKUP_FORMAT,
    version: x.version as number,
    madeAt: typeof x.madeAt === 'number' ? x.madeAt : 0,
    app: typeof x.app === 'string' ? x.app : '',
    state: x.state,
    collection: x.collection,
    lists: x.lists,
    ...(isSyncedAnnotations(x.annotations) ? { annotations: x.annotations } : {}),
    meta: { covers: part<CoverChoice>(meta.covers), cv: part<CvVolume>(meta.cv), arcs: part<CvArc>(meta.arcs), cvIssues: part<CvIssueDetail>(meta.cvIssues) },
  };
}

export interface BackupSummary {
  madeAt: number;
  app: string;
  read: number;
  started: number;
  ratings: number;
  print: number;
  readElsewhere: number;
  bookmarks: number;
  /** Your notes and marginalia. */
  annotations: number;
  lists: number;
  listIssues: number;
  orders: number;
  corrections: number;
  storylines: number;
  covers: number;
}

function hasContent(o: object, ignore: string[]): boolean {
  return Object.entries(o).some(([k, v]) => !ignore.includes(k) && v != null && v !== '');
}

/** What a backup holds, counted for the restore preview. */
export function summarizeBackup(b: Backup): BackupSummary {
  const reading = Object.values(b.state.reading);
  const notes = Object.values(b.collection.notes);
  const lists = Object.values(b.lists.lists).filter((l) => !l.deleted);
  return {
    madeAt: b.madeAt,
    app: b.app,
    read: reading.filter((r) => r.read).length,
    started: reading.filter((r) => !r.read && r.page > 0).length,
    ratings: notes.filter((n) => n.rating).length,
    print: notes.filter((n) => n.print).length,
    readElsewhere: notes.filter((n) => n.read).length,
    bookmarks: Object.values(b.collection.bookmarks).filter((m) => !m.deleted).length,
    annotations: Object.values(b.annotations?.notes ?? {}).filter((n) => !n.deleted).length,
    lists: lists.length,
    listIssues: lists.reduce((n, l) => n + l.items.length, 0),
    orders: Object.values(b.lists.orders).filter((o) => o.keys.length).length,
    corrections:
      Object.values(b.state.comicOverrides).filter((o) => hasContent(o, ['updatedAt', 'h', 'p'])).length +
      Object.values(b.state.seriesOverrides).filter((o) => hasContent(o, ['updatedAt'])).length,
    storylines: Object.values(b.meta.arcs).filter((a) => !a.hidden).length,
    covers: Object.values(b.meta.covers).filter((c) => c.customCover).length,
  };
}

// --- Restoring -------------------------------------------------------------------

/** This device's folders and ComicVine key stay as they are, whatever a backup says. */
function keepFoldersAndKey(merged: SyncedSettings, mine: SyncedSettings): SyncedSettings {
  const out: SyncedSettings = { ...merged, roots: mine.roots };
  if (mine.comicvineKey) out.comicvineKey = mine.comicvineKey;
  else delete out.comicvineKey;
  const own = seedStamps(mine);
  out.changedAt = { ...merged.changedAt, roots: own.roots, comicvineKey: own.comicvineKey };
  if (out.changedAt.comicvineKey == null) delete out.changedAt.comicvineKey;
  return out;
}

/** A backup merged in the way devices merge: for each thing, the newest change wins. */
function mergeBackup(kept: Kept, b: Backup): Kept {
  const state = mergeState(kept.state, b.state);
  state.settings = keepFoldersAndKey(state.settings, kept.state.settings);
  const comics = { ...kept.meta.comics };
  for (const [hash, c] of Object.entries(b.meta.covers)) {
    const m = comics[hash];
    if (!m || c.customCoverAt <= (m.customCoverAt ?? m.customCover ?? 0)) continue;
    comics[hash] = withCover(m, c.customCover, c.customCoverAt);
  }
  return {
    state,
    collection: mergeCollection(kept.collection, b.collection),
    lists: mergeLists(kept.lists, b.lists),
    annotations: b.annotations ? mergeAnnotations(kept.annotations, b.annotations) : kept.annotations,
    meta: { ...kept.meta, comics, ...mergeComicVinePart(kept.meta, b.meta) },
  };
}

function withCover(m: ComicMeta, customCover: number | undefined, at: number): ComicMeta {
  const out: ComicMeta = { ...m, customCoverAt: at };
  if (customCover) out.customCover = customCover;
  else delete out.customCover;
  return out;
}

/** Each record stamped as changed at `at`. */
function restamp<T extends { updatedAt: number }>(records: Record<string, T>, at: number): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(records)) out[k] = { ...v, updatedAt: at };
  return out;
}

/**
 * Everything replaced with the backup. What it holds is stamped as changed
 * now, so it wins on every device; what it doesn't hold is taken away the
 * way Longbox takes things away everywhere (a tombstone, an emptied note, a
 * deleted list), stamped a moment earlier.
 */
function replaceWithBackup(kept: Kept, b: Backup, now: number): Kept {
  const gone = now;
  const put = now + 1;

  // Reading and corrections: ids the backup doesn't have go through the same tombstones a re-uploaded file uses.
  const pruned: Record<string, number> = { ...(kept.state.pruned ?? {}) };
  for (const [id, t] of Object.entries(b.state.pruned ?? {})) pruned[id] = Math.max(pruned[id] ?? 0, t);
  for (const id of Object.keys(kept.state.reading)) if (!(id in b.state.reading)) pruned[id] = gone;
  for (const id of Object.keys(kept.state.comicOverrides)) if (!(id in b.state.comicOverrides)) pruned[id] = gone;
  const seriesOverrides: Record<string, SeriesOverride> = restamp(b.state.seriesOverrides, put);
  for (const k of Object.keys(kept.state.seriesOverrides)) if (!(k in seriesOverrides)) seriesOverrides[k] = { updatedAt: put };

  const mine = kept.state.settings;
  const theirs = b.state.settings;
  const publishers: Record<string, number> = {};
  for (const k of new Set([...Object.keys(mine.publisherNames ?? {}), ...Object.keys(mine.changedAt?.publishers ?? {}), ...Object.keys(theirs.publisherNames ?? {})])) publishers[k] = put;
  const settings: SyncedSettings = keepFoldersAndKey(
    { ...mine, gapStart: theirs.gapStart ?? mine.gapStart, publisherNames: { ...(theirs.publisherNames ?? {}) }, updatedAt: put, changedAt: { ...seedStamps(mine), gapStart: put, publishers } },
    mine,
  );
  const state: SyncedState = {
    ...kept.state,
    version: SYNC_VERSION,
    settings,
    reading: restamp(b.state.reading, put),
    comicOverrides: restamp(b.state.comicOverrides, put),
    seriesOverrides,
    pruned,
    // The day-by-day reading log records what happened, so neither side's days are lost.
    days: mergeDays(kept.state.days, b.state.days),
  };

  const notes: Record<string, IssueNote> = restamp(b.collection.notes, put);
  for (const k of Object.keys(kept.collection.notes)) if (!(k in notes)) notes[k] = { updatedAt: put };
  const bookmarks: Record<string, Bookmark> = restamp(b.collection.bookmarks, put);
  for (const [k, m] of Object.entries(kept.collection.bookmarks)) if (!(k in bookmarks) && !m.deleted) bookmarks[k] = { ...m, deleted: true, updatedAt: put };

  // Notes: the backup's, stamped as the newest change; any others deleted. A backup made before
  // Longbox had notes says nothing about them, so they stay as they are.
  let annotations = kept.annotations;
  if (b.annotations) {
    const notes: Record<string, Annotation> = {};
    for (const [id, n] of Object.entries(b.annotations.notes)) notes[id] = { ...n, updatedAt: put, prev: [n.updatedAt, ...(kept.annotations.notes[id] ? [kept.annotations.notes[id].updatedAt] : [])] };
    for (const [id, n] of Object.entries(kept.annotations.notes)) if (!(id in notes) && !n.deleted) notes[id] = { ...n, deleted: true, updatedAt: put, prev: [n.updatedAt] };
    annotations = { ...kept.annotations, version: SYNC_VERSION, notes };
  }

  const lists: Record<string, ReadingList> = {};
  for (const [id, l] of Object.entries(b.lists.lists)) {
    // The issues in it as the backup left them (one taken out after it was added stays out).
    const live = l.items.filter((it) => !((l.removed?.[it.id] ?? -1) >= (it.at ?? 0)));
    const liveIds = new Set(live.map((it) => it.id));
    const removed: Record<string, number> = {};
    for (const [rid, t] of Object.entries(l.removed ?? {})) if (!liveIds.has(rid)) removed[rid] = t;
    for (const it of kept.lists.lists[id]?.items ?? []) if (!liveIds.has(it.id)) removed[it.id] = put;
    const out: ReadingList = {
      ...l,
      items: live.map((it, i) => ({ ...it, pos: it.pos ?? i, at: put, movedAt: put })),
      nameAt: put,
      deletedAt: put,
      updatedAt: put,
    };
    if (Object.keys(removed).length) out.removed = removed;
    else delete out.removed;
    if (!l.deleted) delete out.deleted;
    lists[id] = out;
  }
  for (const [id, l] of Object.entries(kept.lists.lists)) if (!(id in lists)) lists[id] = l.deleted ? l : { ...l, deleted: true, deletedAt: put, updatedAt: put };
  const orders: Record<string, StorylineOrder> = restamp(b.lists.orders, put);
  for (const k of Object.keys(kept.lists.orders)) if (!(k in orders)) orders[k] = { keys: [], updatedAt: put };

  const arcs: Record<string, CvArc> = restamp(b.meta.arcs, put);
  for (const [k, a] of Object.entries(kept.meta.arcs ?? {})) if (!(k in arcs)) arcs[k] = { ...a, hidden: true, updatedAt: put };
  const comics = { ...kept.meta.comics };
  for (const [hash, m] of Object.entries(comics)) {
    const choice = b.meta.covers[hash]?.customCover;
    if (choice) comics[hash] = withCover(m, choice, put);
    else if (m.customCover) comics[hash] = withCover(m, undefined, put);
  }
  const cvPart = mergeComicVinePart(kept.meta, b.meta);

  return {
    state,
    collection: { ...kept.collection, version: SYNC_VERSION, notes, bookmarks },
    lists: { ...kept.lists, version: SYNC_VERSION, lists, orders },
    annotations,
    meta: { ...kept.meta, comics, cv: cvPart.cv, cvIssues: cvPart.cvIssues, arcs },
  };
}

/** What's kept after restoring a backup: merged in (the newest change winning), or in place of everything. */
export function restoreBackup(kept: Kept, b: Backup, mode: 'merge' | 'replace', now = Date.now()): Kept {
  return mode === 'merge' ? mergeBackup(kept, b) : replaceWithBackup(kept, b, now);
}
