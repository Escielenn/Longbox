/**
 * Merging rules for the JSON files Longbox keeps in Dropbox. Every record
 * carries an updatedAt timestamp and the newer record wins, so two devices
 * that were both used offline end up with everything either of them did.
 */
import { sortItems } from './lists';
import { settlePruned } from './metaPrune';
import type {
  ComicMeta,
  CvArc,
  CvIssueDetail,
  CvVolume,
  ReadingList,
  ReadingListItem,
  SettingsStamps,
  SyncedCollection,
  SyncedLists,
  SyncedMeta,
  SyncedSettings,
  SyncedState,
} from './types';

/**
 * The newest file format this version of Longbox writes and understands. It
 * reads files with a higher version (what it knows of them still applies) but
 * won't save over them: a newer Longbox wrote those, and this one would drop
 * whatever the newer one added.
 */
export const SYNC_VERSION = 1;

type Stamped = { updatedAt: number };

export function mergeRecords<T extends Stamped>(a: Record<string, T>, b: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const mine = out[k];
    if (!mine || (v?.updatedAt ?? 0) > (mine.updatedAt ?? 0)) out[k] = v;
  }
  return out;
}

// --- Settings ----------------------------------------------------------------

type SettingField = 'roots' | 'gapStart' | 'comicvineKey' | 'weeklyBackups' | 'annotations' | 'citationStyle' | 'noteViews';
const SETTING_FIELDS: SettingField[] = ['roots', 'gapStart', 'comicvineKey', 'weeklyBackups', 'annotations', 'citationStyle', 'noteViews'];

/**
 * When a setting last changed on one side of a merge.
 *
 * - Settings saved before Longbox stamped them have only updatedAt, which
 *   stands for every field.
 * - Stamped settings say when each field changed; a field without a stamp
 *   never changed on that device (a new device's defaults never win).
 * - A device still running a Longbox that doesn't stamp settings keeps the
 *   stamps it pulled and moves only updatedAt. Settings changed after their
 *   newest stamp were edited that way, so each field that differs from the
 *   other side's counts as changed then, as all of them did before.
 */
function stampOf(s: SyncedSettings, field: number | undefined, differs: boolean): number {
  if (!s.changedAt) return s.updatedAt ?? 0;
  const own = field ?? 0;
  const edited = unstampedEdit(s);
  return differs && edited > own ? edited : own;
}

/** When a device that doesn't stamp settings last changed these (0: none since the newest stamp). */
function unstampedEdit(s: SyncedSettings): number {
  const c = s.changedAt;
  if (!c) return 0;
  let newest = Math.max(c.roots ?? 0, c.gapStart ?? 0, c.comicvineKey ?? 0, c.weeklyBackups ?? 0, c.annotations ?? 0, c.citationStyle ?? 0, c.noteViews ?? 0);
  for (const t of Object.values(c.publishers ?? {})) newest = Math.max(newest, t);
  return (s.updatedAt ?? 0) > newest ? (s.updatedAt ?? 0) : 0;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function fieldStamps(local: SyncedSettings, remote: SyncedSettings, f: SettingField): [number, number] {
  const differs = !same(local[f], remote[f]);
  return [stampOf(local, local.changedAt?.[f], differs), stampOf(remote, remote.changedAt?.[f], differs)];
}

function publisherStamps(local: SyncedSettings, remote: SyncedSettings, key: string): [number, number] {
  const differs = (local.publisherNames?.[key] ?? '') !== (remote.publisherNames?.[key] ?? '');
  const side = (s: SyncedSettings) =>
    s.changedAt ? stampOf(s, s.changedAt.publishers?.[key], differs) : s.publisherNames && key in s.publisherNames ? (s.updatedAt ?? 0) : differs ? (s.updatedAt ?? 0) : 0;
  return [side(local), side(remote)];
}

function publisherKeys(s: SyncedSettings | undefined): string[] {
  return [...Object.keys(s?.publisherNames ?? {}), ...Object.keys(s?.changedAt?.publishers ?? {})];
}

/**
 * The stamps a device should start from the first time it changes settings
 * that were saved before Longbox stamped them: every field as of updatedAt,
 * so stamping one change doesn't make the rest look as if they never changed.
 */
export function seedStamps(s: SyncedSettings): SettingsStamps {
  if (s.changedAt) return s.changedAt;
  const at = s.updatedAt ?? 0;
  const publishers: Record<string, number> = {};
  for (const k of Object.keys(s.publisherNames ?? {})) publishers[k] = at;
  return { roots: at, gapStart: at, comicvineKey: at, weeklyBackups: at, annotations: at, citationStyle: at, noteViews: at, publishers };
}

/**
 * Settings merge one by one: the folders you chose on your phone and a
 * publisher merge you made on your laptop both survive. On a tie this device's
 * setting stays.
 */
export function mergeSettings(local: SyncedSettings | undefined, remote: SyncedSettings | undefined): SyncedSettings {
  if (!remote) return local!;
  if (!local) return remote;
  // Keep settings a newer version of Longbox added that this one doesn't know about.
  const out: SyncedSettings = { ...remote, ...local };
  const stamps: SettingsStamps = { ...remote.changedAt, ...local.changedAt };
  for (const f of SETTING_FIELDS) {
    const [l, r] = fieldStamps(local, remote, f);
    const winner = r > l ? remote : local;
    const loser = winner === remote ? local : remote;
    if (f === 'comicvineKey') {
      if (winner.comicvineKey) out.comicvineKey = winner.comicvineKey;
      else delete out.comicvineKey;
    } else if (f === 'roots') {
      out.roots = Array.isArray(winner.roots) ? winner.roots : loser.roots;
    } else if (f === 'weeklyBackups') {
      if (winner.weeklyBackups === false) out.weeklyBackups = false;
      else delete out.weeklyBackups;
    } else if (f === 'annotations') {
      if (winner.annotations === true) out.annotations = true;
      else delete out.annotations;
    } else if (f === 'citationStyle') {
      if (winner.citationStyle === 'chicago') out.citationStyle = 'chicago';
      else delete out.citationStyle;
    } else if (f === 'noteViews') {
      if (Array.isArray(winner.noteViews) && winner.noteViews.length) out.noteViews = winner.noteViews;
      else delete out.noteViews;
    } else {
      out.gapStart = winner.gapStart ?? loser.gapStart;
    }
    stamps[f] = Math.max(l, r);
  }
  const keys = new Set([...publisherKeys(local), ...publisherKeys(remote)]);
  if (keys.size) {
    const names: Record<string, string> = {};
    const when: Record<string, number> = {};
    for (const k of keys) {
      const [l, r] = publisherStamps(local, remote, k);
      const name = (r > l ? remote : local).publisherNames?.[k];
      if (name) names[k] = name;
      const at = Math.max(l, r);
      if (at) when[k] = at;
    }
    out.publisherNames = names;
    stamps.publishers = when;
  }
  out.changedAt = stamps;
  out.updatedAt = Math.max(local.updatedAt ?? 0, remote.updatedAt ?? 0);
  return out;
}

/** A setting this device changed later than the Dropbox copy, to a different value. */
function settingsHaveNews(local: SyncedSettings | undefined, remote: SyncedSettings | undefined): boolean {
  if (!local) return false;
  if (!remote) return true;
  for (const f of SETTING_FIELDS) {
    if (same(local[f], remote[f])) continue;
    const [l, r] = fieldStamps(local, remote, f);
    if (l > r) return true;
  }
  for (const k of publisherKeys(local)) {
    if ((local.publisherNames?.[k] ?? '') === (remote.publisherNames?.[k] ?? '')) continue;
    const [l, r] = publisherStamps(local, remote, k);
    if (l > r) return true;
  }
  return false;
}

// --- Records that moved to a re-uploaded file -------------------------------

function mergePruned(a: Record<string, number> = {}, b: Record<string, number> = {}): Record<string, number> {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) if (!(out[k] >= v)) out[k] = v;
  return out;
}

/** Records under a pruned file id that are no newer than the pruning go. */
function dropPruned<T extends Stamped>(records: Record<string, T>, pruned: Record<string, number>): Record<string, T> {
  let out = records;
  for (const [id, at] of Object.entries(pruned)) {
    const r = out[id];
    if (r && (r.updatedAt ?? 0) <= at) {
      if (out === records) out = { ...records };
      delete out[id];
    }
  }
  return out;
}

// --- Reading day by day -------------------------------------------------------

type Days = NonNullable<SyncedState['days']>;

/** Each device only adds to its own counts, so the higher of two copies of a count is the newer. */
export function mergeDays(a: Days = {}, b: Days = {}): Days {
  const out: Days = { ...a };
  for (const [day, devices] of Object.entries(b)) {
    const mine = out[day];
    if (!mine) {
      out[day] = devices;
      continue;
    }
    const merged = { ...mine };
    for (const [device, c] of Object.entries(devices)) {
      const m = merged[device];
      merged[device] = m ? { pages: Math.max(m.pages ?? 0, c.pages ?? 0), finished: Math.max(m.finished ?? 0, c.finished ?? 0) } : c;
    }
    out[day] = merged;
  }
  return out;
}

function daysHaveNews(local: Days | undefined, remote: Days | undefined): boolean {
  for (const [day, devices] of Object.entries(local ?? {})) {
    for (const [device, c] of Object.entries(devices)) {
      const r = remote?.[day]?.[device];
      if (!r || (c.pages ?? 0) > (r.pages ?? 0) || (c.finished ?? 0) > (r.finished ?? 0)) return true;
    }
  }
  return false;
}

// --- The three files -----------------------------------------------------------

export function mergeState(local: SyncedState, remote: SyncedState): SyncedState {
  const merged: SyncedState = {
    // Keep anything a newer version of Longbox wrote that this one doesn't know about.
    ...remote,
    ...local,
    version: SYNC_VERSION,
    settings: mergeSettings(local.settings, remote.settings),
    reading: mergeRecords(local.reading ?? {}, remote.reading ?? {}),
    comicOverrides: mergeRecords(local.comicOverrides ?? {}, remote.comicOverrides ?? {}),
    seriesOverrides: mergeRecords(local.seriesOverrides ?? {}, remote.seriesOverrides ?? {}),
  };
  const pruned = mergePruned(local.pruned, remote.pruned);
  if (Object.keys(pruned).length) {
    merged.pruned = pruned;
    merged.reading = dropPruned(merged.reading, pruned);
    merged.comicOverrides = dropPruned(merged.comicOverrides, pruned);
  }
  if (local.days || remote.days) merged.days = mergeDays(local.days, remote.days);
  return merged;
}

export function mergeCollection(local: SyncedCollection, remote: SyncedCollection): SyncedCollection {
  return {
    ...remote,
    ...local,
    version: SYNC_VERSION,
    notes: mergeRecords(local.notes ?? {}, remote.notes ?? {}),
    bookmarks: mergeRecords(local.bookmarks ?? {}, remote.bookmarks ?? {}),
  };
}

// --- Reading lists -------------------------------------------------------------

/** JSON with keys in order, for telling whether two records say the same. */
export function stableJson(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(stableJson).join(',')}]`;
  if (x && typeof x === 'object') {
    const entries = Object.entries(x as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(x ?? null);
}

/** The newer of two by a stamp; on a tie the same one on every device. */
function newer<T>(a: T, b: T, stamp: (x: T) => number): T {
  const sa = stamp(a);
  const sb = stamp(b);
  if (sa !== sb) return sb > sa ? b : a;
  return stableJson(b) < stableJson(a) ? b : a;
}

const nameStamp = (l: ReadingList) => l.nameAt ?? l.updatedAt ?? 0;
const deletedStamp = (l: ReadingList) => l.deletedAt ?? (l.deleted ? (l.updatedAt ?? 0) : 0);
const placeStamp = (i: ReadingListItem) => i.movedAt ?? i.at ?? 0;

/**
 * Two copies of one reading list. Each change merges on its own: the name by
 * its last rename, deleting by its last delete or undo, each item by its last
 * move, and items added on either device are kept unless taken out after
 * they were added.
 */
export function mergeList(a: ReadingList, b: ReadingList): ReadingList {
  const removed = mergePruned(a.removed, b.removed);
  const items = new Map<string, ReadingListItem>();
  for (const side of [a, b]) {
    side.items.forEach((raw, i) => {
      const item = raw.pos == null ? { ...raw, pos: i } : raw;
      const have = items.get(item.id);
      if (!have) {
        items.set(item.id, item);
        return;
      }
      const added = Math.max(have.at ?? 0, item.at ?? 0);
      const won = newer(have, item, placeStamp);
      items.set(item.id, added ? { ...won, at: added } : won);
    });
  }
  const kept = [...items.values()].filter((item) => !(removed[item.id] != null && removed[item.id] >= (item.at ?? 0)));

  const named = newer(a, b, nameStamp);
  const gone = newer(a, b, deletedStamp);
  // Keep anything a newer version of Longbox wrote that this one doesn't know about.
  const out: ReadingList = { ...b, ...a, name: named.name, items: sortItems(kept) };
  out.createdAt = Math.min(a.createdAt ?? b.createdAt, b.createdAt ?? a.createdAt);
  out.updatedAt = Math.max(a.updatedAt ?? 0, b.updatedAt ?? 0);
  out.nameAt = Math.max(nameStamp(a), nameStamp(b));
  const deletedAt = Math.max(deletedStamp(a), deletedStamp(b));
  if (deletedAt) out.deletedAt = deletedAt;
  else delete out.deletedAt;
  if (gone.deleted) out.deleted = true;
  else delete out.deleted;
  if (Object.keys(removed).length) out.removed = removed;
  else delete out.removed;
  if (!out.source) delete out.source;
  return out;
}

/** Lists merge change by change (mergeList); each storyline order goes by its own last change. */
export function mergeLists(local: SyncedLists, remote: SyncedLists): SyncedLists {
  const lists: Record<string, ReadingList> = { ...(remote.lists ?? {}) };
  for (const [id, list] of Object.entries(local.lists ?? {})) lists[id] = lists[id] ? mergeList(list, lists[id]) : list;
  return {
    ...remote,
    ...local,
    version: SYNC_VERSION,
    lists,
    orders: mergeRecords(local.orders ?? {}, remote.orders ?? {}),
  };
}

/** Which of two looks inside the same file to keep: a newer format, a successful read, then the more recent. */
function betterMeta(a: ComicMeta | undefined, b: ComicMeta): boolean {
  if (!a) return true;
  if ((b.v ?? 0) !== (a.v ?? 0)) return (b.v ?? 0) > (a.v ?? 0);
  if (a.error && !b.error) return true;
  if (!a.info && b.info) return true;
  if (a.info && !b.info) return false;
  return (b.scannedAt ?? 0) > (a.scannedAt ?? 0);
}

/** When the cover choice on this record last changed (0: never). */
function coverStamp(m: ComicMeta): number {
  return m.customCoverAt ?? m.customCover ?? 0;
}

/**
 * Two records for the same file. What was learned by looking inside it goes
 * by betterMeta; your cover choice goes by when it last changed, so opening a
 * comic (which records what's inside it afresh) never drops the cover you
 * picked, and a known page count isn't lost to a look that didn't count pages.
 */
export function mergeComicMeta(a: ComicMeta | undefined, b: ComicMeta): ComicMeta {
  if (!a) return b;
  const base = betterMeta(a, b) ? b : a;
  const other = base === b ? a : b;
  const out: ComicMeta = { ...base };
  if (out.pages == null && other.pages != null) out.pages = other.pages;
  const cover = coverStamp(b) > coverStamp(a) ? b : a;
  delete out.customCover;
  delete out.customCoverAt;
  if (cover.customCover) out.customCover = cover.customCover;
  const at = coverStamp(cover);
  if (at) out.customCoverAt = at;
  // The page the cover came from: a cover put right on opening beats any quick one made since.
  const fixed = (b.coverAt ?? 0) > (a.coverAt ?? 0) ? b : a;
  if (fixed.coverAt) {
    out.coverAt = fixed.coverAt;
    out.coverFrom = fixed.coverFrom;
  } else if (out.coverFrom == null && other.coverFrom != null) out.coverFrom = other.coverFrom;
  if (out.coverFrom == null) delete out.coverFrom;
  // Credits from Metron: the more recently fetched.
  const credits = (b.metron?.at ?? 0) > (a.metron?.at ?? 0) ? b.metron : a.metron;
  if (credits) out.metron = credits;
  else delete out.metron;
  return out;
}

/**
 * Two copies of one ComicVine volume: the more recently fetched record, with
 * the more recently fetched issue covers (a refreshed match has none of its own).
 */
export function mergeVolume(a: CvVolume | undefined, b: CvVolume): CvVolume {
  if (!a) return b;
  const base = (b.fetchedAt ?? 0) > (a.fetchedAt ?? 0) ? b : a;
  const other = base === b ? a : b;
  if (other.covers && (!base.covers || (other.coversAt ?? 0) > (base.coversAt ?? 0))) return { ...base, covers: other.covers, coversAt: other.coversAt };
  return base;
}

/** Storylines: the more recent change wins (a refresh, or taking it off your storylines). */
function mergeArcs(a: Record<string, CvArc> = {}, b: Record<string, CvArc> = {}): Record<string, CvArc> {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) if (!out[k] || (v.updatedAt ?? 0) > (out[k].updatedAt ?? 0)) out[k] = v;
  return out;
}

/** Issue details: the more recently fetched copy wins. */
function mergeIssueDetails(a: Record<string, CvIssueDetail> = {}, b: Record<string, CvIssueDetail> = {}): Record<string, CvIssueDetail> {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) if (!out[k] || (v.fetchedAt ?? 0) > (out[k].fetchedAt ?? 0)) out[k] = v;
  return out;
}

/** What Longbox learned about comics, by content hash, and the records dropped for files long gone. */
export interface ComicsPart {
  comics: Record<string, ComicMeta>;
  pruned?: Record<string, number>;
}

/** What Longbox fetched from ComicVine: volumes, storylines and issue details. */
export interface ComicVinePart {
  cv: Record<string, CvVolume>;
  arcs?: Record<string, CvArc>;
  cvIssues?: Record<string, CvIssueDetail>;
}

/** Two copies of the comics' records: each record merges on its own, and tombstones drop what they name. */
export function mergeComicsPart(local: ComicsPart, remote: ComicsPart): Required<Pick<ComicsPart, 'comics'>> & ComicsPart {
  let comics: Record<string, ComicMeta> = { ...(local.comics ?? {}) };
  for (const [k, v] of Object.entries(remote.comics ?? {})) comics[k] = mergeComicMeta(comics[k], v);
  // Records dropped on another device for files long gone go here too.
  let pruned = mergePruned(local.pruned, remote.pruned);
  if (Object.keys(pruned).length) ({ comics, pruned } = settlePruned(comics, pruned));
  return Object.keys(pruned).length ? { comics, pruned } : { comics };
}

/** Two copies of what came from ComicVine: the more recently fetched of each. */
export function mergeComicVinePart(local: ComicVinePart, remote: ComicVinePart): Required<ComicVinePart> {
  const cv: Record<string, CvVolume> = { ...(local.cv ?? {}) };
  for (const [k, v] of Object.entries(remote.cv ?? {})) cv[k] = mergeVolume(cv[k], v);
  return { cv, arcs: mergeArcs(local.arcs, remote.arcs), cvIssues: mergeIssueDetails(local.cvIssues, remote.cvIssues) };
}

export function mergeMeta(local: SyncedMeta, remote: SyncedMeta): SyncedMeta {
  const part = mergeComicsPart(local, remote);
  const out: SyncedMeta = {
    // Keep anything a newer version of Longbox wrote that this one doesn't know about.
    ...remote,
    ...local,
    version: SYNC_VERSION,
    comics: part.comics,
    ...mergeComicVinePart(local, remote),
  };
  if (part.pruned) out.pruned = part.pruned;
  else delete out.pruned;
  return out;
}

// --- What still needs saving ---------------------------------------------------

function newerRecords<T extends Stamped>(local: Record<string, T>, remote: Record<string, T>): boolean {
  for (const [k, v] of Object.entries(local ?? {})) {
    const r = remote?.[k];
    if (!r || (v?.updatedAt ?? 0) > (r.updatedAt ?? 0)) return true;
  }
  return false;
}

function newerPruned(local: Record<string, number> | undefined, remote: Record<string, number> | undefined): boolean {
  for (const [k, v] of Object.entries(local ?? {})) if ((remote?.[k] ?? 0) < v) return true;
  return false;
}

/** Does this device know something the Dropbox copy doesn't? */
export function stateHasNews(local: SyncedState, remote: SyncedState | null): boolean {
  if (!remote) return true;
  return (
    settingsHaveNews(local.settings, remote.settings) ||
    newerRecords(local.reading, remote.reading) ||
    newerRecords(local.comicOverrides, remote.comicOverrides) ||
    newerRecords(local.seriesOverrides, remote.seriesOverrides) ||
    newerPruned(local.pruned, remote.pruned) ||
    daysHaveNews(local.days, remote.days)
  );
}

export function listsHaveNews(local: SyncedLists, remote: SyncedLists | null): boolean {
  if (!remote) return Object.keys(local.lists).length > 0 || Object.keys(local.orders).length > 0;
  for (const [id, list] of Object.entries(local.lists ?? {})) {
    const r = remote.lists?.[id];
    if (!r || stableJson(mergeList(list, r)) !== stableJson(r)) return true;
  }
  return newerRecords(local.orders, remote.orders);
}

export function collectionHasNews(local: SyncedCollection, remote: SyncedCollection | null): boolean {
  if (!remote) return Object.keys(local.notes).length > 0 || Object.keys(local.bookmarks).length > 0;
  return newerRecords(local.notes, remote.notes) || newerRecords(local.bookmarks, remote.bookmarks);
}

function sameMeta(a: ComicMeta, b: ComicMeta): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Does this device know something about comics that this copy of them doesn't? */
export function comicsHaveNews(local: ComicsPart, remote: ComicsPart | null): boolean {
  if (!remote) return Object.keys(local.comics).length > 0 || Object.keys(local.pruned ?? {}).length > 0;
  for (const [k, v] of Object.entries(local.comics)) {
    const r = remote.comics?.[k];
    if (!r || !sameMeta(mergeComicMeta(r, v), r)) return true;
  }
  return newerPruned(local.pruned, remote.pruned);
}

/** Does this device know something from ComicVine that this copy doesn't? */
export function comicVineHasNews(local: ComicVinePart, remote: ComicVinePart | null): boolean {
  if (!remote) return Object.keys(local.cv).length > 0 || Object.keys(local.arcs ?? {}).length > 0 || Object.keys(local.cvIssues ?? {}).length > 0;
  for (const [k, v] of Object.entries(local.cv)) {
    const r = remote.cv?.[k];
    if (!r || (v.fetchedAt ?? 0) > (r.fetchedAt ?? 0) || (v.coversAt ?? 0) > (r.coversAt ?? 0)) return true;
  }
  for (const [k, v] of Object.entries(local.arcs ?? {})) {
    const r = remote.arcs?.[k];
    if (!r || (v.updatedAt ?? 0) > (r.updatedAt ?? 0)) return true;
  }
  for (const [k, v] of Object.entries(local.cvIssues ?? {})) {
    const r = remote.cvIssues?.[k];
    if (!r || (v.fetchedAt ?? 0) > (r.fetchedAt ?? 0)) return true;
  }
  return false;
}

export function metaHasNews(local: SyncedMeta, remote: SyncedMeta | null): boolean {
  return comicsHaveNews(local, remote) || comicVineHasNews(local, remote);
}

// --- Reading the files ---------------------------------------------------------

function hasVersion(x: unknown): boolean {
  const v = (x as { version?: unknown }).version;
  return typeof v === 'number' && Number.isInteger(v) && v >= 1;
}

function isObject(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

export function isSyncedState(x: unknown): x is SyncedState {
  return isObject(x) && hasVersion(x) && isObject(x.reading) && isObject(x.settings);
}

export function isSyncedMeta(x: unknown): x is SyncedMeta {
  return isObject(x) && hasVersion(x) && isObject(x.comics);
}

export function isSyncedCollection(x: unknown): x is SyncedCollection {
  return isObject(x) && hasVersion(x) && isObject(x.notes) && isObject(x.bookmarks);
}

export function isSyncedLists(x: unknown): x is SyncedLists {
  return isObject(x) && hasVersion(x) && isObject(x.lists) && isObject(x.orders);
}

/** Written by a newer Longbox than this one. */
export function isNewerVersion(x: { version?: unknown } | null | undefined): boolean {
  return typeof x?.version === 'number' && x.version > SYNC_VERSION;
}
