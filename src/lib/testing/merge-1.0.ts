/* Longbox 1.0's merge rules, kept unchanged so tests can check 1.5 against devices still on 1.0. */
/**
 * Merging rules for the JSON files Longbox keeps in Dropbox. Every record
 * carries an updatedAt timestamp and the newer record wins, so two devices
 * that were both used offline end up with everything either of them did.
 */
import type { ComicMeta, CvArc, CvIssueDetail, CvVolume, SyncedCollection, SyncedMeta, SyncedState } from '../types';

type Stamped = { updatedAt: number };

export function mergeRecords<T extends Stamped>(a: Record<string, T>, b: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const mine = out[k];
    if (!mine || (v?.updatedAt ?? 0) > (mine.updatedAt ?? 0)) out[k] = v;
  }
  return out;
}

export function mergeState(local: SyncedState, remote: SyncedState): SyncedState {
  return {
    // Keep anything a newer version of Longbox wrote that this one doesn't know about.
    ...remote,
    ...local,
    version: 1,
    settings: (remote.settings?.updatedAt ?? 0) > (local.settings?.updatedAt ?? 0) ? { ...local.settings, ...remote.settings } : local.settings,
    reading: mergeRecords(local.reading ?? {}, remote.reading ?? {}),
    comicOverrides: mergeRecords(local.comicOverrides ?? {}, remote.comicOverrides ?? {}),
    seriesOverrides: mergeRecords(local.seriesOverrides ?? {}, remote.seriesOverrides ?? {}),
  };
}

export function mergeCollection(local: SyncedCollection, remote: SyncedCollection): SyncedCollection {
  return {
    ...remote,
    ...local,
    version: 1,
    notes: mergeRecords(local.notes ?? {}, remote.notes ?? {}),
    bookmarks: mergeRecords(local.bookmarks ?? {}, remote.bookmarks ?? {}),
  };
}

function betterMeta(a: ComicMeta | undefined, b: ComicMeta): boolean {
  if (!a) return true;
  if ((b.v ?? 0) !== (a.v ?? 0)) return (b.v ?? 0) > (a.v ?? 0);
  if (a.error && !b.error) return true;
  if (!a.info && b.info) return true;
  if (a.info && !b.info) return false;
  return (b.scannedAt ?? 0) > (a.scannedAt ?? 0);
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

export function mergeMeta(local: SyncedMeta, remote: SyncedMeta): SyncedMeta {
  const comics: Record<string, ComicMeta> = { ...(local.comics ?? {}) };
  for (const [k, v] of Object.entries(remote.comics ?? {})) if (betterMeta(comics[k], v)) comics[k] = v;
  const cv: Record<string, CvVolume> = { ...(local.cv ?? {}) };
  for (const [k, v] of Object.entries(remote.cv ?? {})) cv[k] = mergeVolume(cv[k], v);
  return {
    // Keep anything a newer version of Longbox wrote that this one doesn't know about.
    ...remote,
    ...local,
    version: 1,
    comics,
    cv,
    arcs: mergeArcs(local.arcs, remote.arcs),
    cvIssues: mergeIssueDetails(local.cvIssues, remote.cvIssues),
  };
}

function newerRecords<T extends Stamped>(local: Record<string, T>, remote: Record<string, T>): boolean {
  for (const [k, v] of Object.entries(local ?? {})) {
    const r = remote?.[k];
    if (!r || (v?.updatedAt ?? 0) > (r.updatedAt ?? 0)) return true;
  }
  return false;
}

/** Does this device know something the Dropbox copy doesn't? */
export function stateHasNews(local: SyncedState, remote: SyncedState | null): boolean {
  if (!remote) return true;
  return (
    (local.settings?.updatedAt ?? 0) > (remote.settings?.updatedAt ?? 0) ||
    newerRecords(local.reading, remote.reading) ||
    newerRecords(local.comicOverrides, remote.comicOverrides) ||
    newerRecords(local.seriesOverrides, remote.seriesOverrides)
  );
}

export function collectionHasNews(local: SyncedCollection, remote: SyncedCollection | null): boolean {
  if (!remote) return Object.keys(local.notes).length > 0 || Object.keys(local.bookmarks).length > 0;
  return newerRecords(local.notes, remote.notes) || newerRecords(local.bookmarks, remote.bookmarks);
}

export function metaHasNews(local: SyncedMeta, remote: SyncedMeta | null): boolean {
  if (!remote) return Object.keys(local.comics).length > 0 || Object.keys(local.cv).length > 0 || Object.keys(local.arcs ?? {}).length > 0;
  for (const [k, v] of Object.entries(local.comics)) if (betterMeta(remote.comics?.[k], v) && JSON.stringify(remote.comics?.[k]) !== JSON.stringify(v)) return true;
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

export function isSyncedState(x: unknown): x is SyncedState {
  return !!x && typeof x === 'object' && (x as SyncedState).version === 1 && typeof (x as SyncedState).reading === 'object';
}

export function isSyncedMeta(x: unknown): x is SyncedMeta {
  return !!x && typeof x === 'object' && (x as SyncedMeta).version === 1 && typeof (x as SyncedMeta).comics === 'object';
}

export function isSyncedCollection(x: unknown): x is SyncedCollection {
  const c = x as SyncedCollection;
  return !!x && typeof x === 'object' && c.version === 1 && typeof c.notes === 'object' && typeof c.bookmarks === 'object';
}
