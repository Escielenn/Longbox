/**
 * Merging rules for the JSON files Longbox keeps in Dropbox. Every record
 * carries an updatedAt timestamp and the newer record wins, so two devices
 * that were both used offline end up with everything either of them did.
 */
import type { ComicMeta, CvVolume, SyncedMeta, SyncedState } from './types';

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
    version: 1,
    settings: (remote.settings?.updatedAt ?? 0) > (local.settings?.updatedAt ?? 0) ? { ...local.settings, ...remote.settings } : local.settings,
    reading: mergeRecords(local.reading ?? {}, remote.reading ?? {}),
    comicOverrides: mergeRecords(local.comicOverrides ?? {}, remote.comicOverrides ?? {}),
    seriesOverrides: mergeRecords(local.seriesOverrides ?? {}, remote.seriesOverrides ?? {}),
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

export function mergeMeta(local: SyncedMeta, remote: SyncedMeta): SyncedMeta {
  const comics: Record<string, ComicMeta> = { ...(local.comics ?? {}) };
  for (const [k, v] of Object.entries(remote.comics ?? {})) if (betterMeta(comics[k], v)) comics[k] = v;
  const cv: Record<string, CvVolume> = { ...(local.cv ?? {}) };
  for (const [k, v] of Object.entries(remote.cv ?? {})) if (!cv[k] || (v.fetchedAt ?? 0) > (cv[k].fetchedAt ?? 0)) cv[k] = v;
  return { version: 1, comics, cv };
}

export function isSyncedState(x: unknown): x is SyncedState {
  return !!x && typeof x === 'object' && (x as SyncedState).version === 1 && typeof (x as SyncedState).reading === 'object';
}

export function isSyncedMeta(x: unknown): x is SyncedMeta {
  return !!x && typeof x === 'object' && (x as SyncedMeta).version === 1 && typeof (x as SyncedMeta).comics === 'object';
}
