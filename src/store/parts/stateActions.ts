/**
 * Changes to the synced reading state: pages read and issues marked read,
 * corrections to comics and series, publisher names, and synced settings.
 */
import { seedStamps } from '../../lib/merge';
import { deviceId } from '../../lib/device';
import { dayStamp } from '../../lib/saveFile';
import type { ComicOverride, ReadingRecord, SeriesOverride, SettingsStamps, SyncedSettings, SyncedState } from '../../lib/types';
import type { OverrideSnapshot, Store, StoreActions } from './types';

export interface StateContext {
  get(): Store;
  updateState(mutate: (s: SyncedState) => SyncedState, rebuild?: 'now' | 'later' | 'reading'): void;
  /** The reader closed: rebuild now if page turns left a rebuild waiting. */
  settleReadingRebuild(): void;
}

type StateActions = Pick<
  StoreActions,
  | 'recordPage'
  | 'markRead'
  | 'setComicOverride'
  | 'patchComicOverrides'
  | 'moveComics'
  | 'restoreComicOverrides'
  | 'mergePublishers'
  | 'separatePublishers'
  | 'setSeriesOverride'
  | 'setSeriesOverrides'
  | 'setSettings'
  | 'settleReading'
>;

/** One device's reading on one day, added to. */
function addToDay(days: SyncedState['days'], day: string, device: string, pages: number, finished: number): NonNullable<SyncedState['days']> {
  const all = days ?? {};
  const mine = all[day]?.[device] ?? { pages: 0, finished: 0 };
  return { ...all, [day]: { ...all[day], [device]: { pages: mine.pages + pages, finished: mine.finished + finished } } };
}

export function stateActions({ get, updateState, settleReadingRebuild }: StateContext): StateActions {
  /** The furthest page reached in each issue since the reader last closed: pages past it count as read today. */
  const reached = new Map<string, number>();

  return {
    recordPage(fileId, page, pages) {
      const file = get().files.find((f) => f.id === fileId);
      const prev = get().state.reading[fileId];
      const now = Date.now();
      const finished = pages > 0 && page >= pages - 1;
      if (prev && prev.page === page && prev.pages === pages && (prev.read || !finished)) {
        if (now - (prev.openedAt ?? 0) < 60_000) return;
      }
      const finishedNow = finished && !prev?.read;
      const rec: ReadingRecord = {
        read: prev?.read || finished,
        page,
        pages,
        updatedAt: now,
        openedAt: now,
        readAt: finishedNow ? now : prev?.readAt,
        h: file?.hash ?? prev?.h,
        p: file?.path ?? prev?.p,
      };
      // Read in the reader now; an issue marked read earlier and only re-read stays counted as marked.
      if (prev?.marked && !finishedNow) rec.marked = true;
      // Pages read today: the page it opened on, then each page past the furthest one reached since.
      // A jump of more than a spread (the slider, a thumbnail) counts only the page it lands on.
      const before = reached.get(fileId);
      const turned = before == null ? 1 : page <= before ? 0 : page - before <= 2 ? page - before : 1;
      if (before == null || page > before) reached.set(fileId, page);
      // Page turns don't need the library rebuilt on the spot; finishing an issue does.
      updateState(
        (s) => ({
          ...s,
          reading: { ...s.reading, [fileId]: rec },
          days: turned || finishedNow ? addToDay(s.days, dayStamp(now), deviceId(), turned, finishedNow ? 1 : 0) : s.days,
        }),
        finishedNow ? 'now' : 'reading',
      );
    },

    markRead(fileIds, read) {
      const now = Date.now();
      if (!read) {
        // Unread means unread: clear "read elsewhere" too, or the issue would stay ticked.
        const elsewhere = fileIds
          .map((id) => get().library.byId.get(id))
          .filter((c) => !!c?.note?.read)
          .map((c) => ({ key: c!.noteKey, fileId: c!.id, current: c!.note }));
        if (elsewhere.length) get().setIssueNotes(elsewhere, { read: false });
      }
      updateState((s) => {
        const reading = { ...s.reading };
        for (const id of fileIds) {
          const prev = reading[id];
          // Already read: it keeps when, and whether it was finished in the reader.
          if (read && prev?.read) continue;
          const file = get().library.byId.get(id);
          const pages = prev?.pages || file?.pages || 0;
          reading[id] = {
            read,
            page: read ? Math.max(0, pages - 1) : 0,
            pages,
            updatedAt: now,
            readAt: read ? now : undefined,
            openedAt: prev?.openedAt,
            // Marked from a menu: reading stats count it apart from issues finished in the reader.
            marked: read ? true : undefined,
            h: file?.file.hash ?? prev?.h,
            p: file?.file.path ?? prev?.p,
          };
        }
        return { ...s, reading };
      });
    },

    setComicOverride(fileId, patch) {
      // A patch changes only the fields it names (an issue moved to another series stays there);
      // null goes back to what the file says, an empty record that wins on every device.
      if (patch) get().patchComicOverrides([fileId], patch);
      // Archiving and the printed page numbering aren't details from the file, so they stay.
      else
        updateState((s) => {
          const prev = s.comicOverrides[fileId];
          const kept: ComicOverride = { updatedAt: Date.now() };
          if (prev?.archived) kept.archived = true;
          if (prev?.pageOne != null) kept.pageOne = prev.pageOne;
          return { ...s, comicOverrides: { ...s.comicOverrides, [fileId]: kept } };
        });
    },

    patchComicOverrides(fileIds, patch) {
      const snapshot: OverrideSnapshot = {};
      const now = Date.now();
      const byId = get().library.byId;
      updateState((s) => {
        const comicOverrides = { ...s.comicOverrides };
        for (const id of fileIds) {
          const prev = comicOverrides[id];
          snapshot[id] = prev ? { ...prev } : null;
          // Where the file is, so the corrections can follow it if it's uploaded again.
          const file = byId.get(id)?.file;
          const next: ComicOverride = { ...(prev ?? {}), ...patch, updatedAt: now, h: file?.hash ?? prev?.h, p: file?.path ?? prev?.p };
          for (const k of Object.keys(next) as Array<keyof ComicOverride>) if (next[k] === undefined) delete next[k];
          comicOverrides[id] = next;
        }
        return { ...s, comicOverrides };
      });
      return snapshot;
    },

    moveComics(fileIds, target) {
      return get().patchComicOverrides(
        fileIds,
        'key' in target ? { seriesKey: target.key, series: target.name, volumeYear: undefined } : { seriesKey: undefined, series: target.name.trim(), volumeYear: undefined },
      );
    },

    restoreComicOverrides(snapshot) {
      const now = Date.now();
      updateState((s) => {
        const comicOverrides = { ...s.comicOverrides };
        // A newer record, even an empty one, so the undo wins on every device.
        for (const [id, prev] of Object.entries(snapshot)) comicOverrides[id] = { ...(prev ?? {}), updatedAt: now };
        return { ...s, comicOverrides };
      });
    },

    mergePublishers(keys, name) {
      const chosen = { ...(get().state.settings.publisherNames ?? {}) };
      for (const k of keys) chosen[k] = name.trim();
      get().setSettings({ publisherNames: chosen });
    },

    separatePublishers(keys) {
      const chosen = { ...(get().state.settings.publisherNames ?? {}) };
      for (const k of keys) delete chosen[k];
      get().setSettings({ publisherNames: chosen });
    },

    setSeriesOverride(key, patch) {
      updateState((s) => {
        const prev = s.seriesOverrides[key];
        const next: SeriesOverride = patch == null ? { updatedAt: Date.now() } : { ...prev, ...patch, updatedAt: Date.now() };
        return { ...s, seriesOverrides: { ...s.seriesOverrides, [key]: next } };
      });
    },

    setSeriesOverrides(keys, patch) {
      if (!keys.length) return;
      const now = Date.now();
      updateState((s) => {
        const seriesOverrides = { ...s.seriesOverrides };
        for (const key of keys) seriesOverrides[key] = { ...seriesOverrides[key], ...patch, updatedAt: now };
        return { ...s, seriesOverrides };
      });
    },

    setSettings(patch) {
      const now = Date.now();
      updateState((s) => {
        // Stamp what changed, so it merges on its own with settings changed on another device.
        const changedAt: SettingsStamps = { ...seedStamps(s.settings) };
        if ('roots' in patch) changedAt.roots = now;
        if ('gapStart' in patch) changedAt.gapStart = now;
        if ('comicvineKey' in patch) changedAt.comicvineKey = now;
        if ('weeklyBackups' in patch) changedAt.weeklyBackups = now;
        if ('annotations' in patch) changedAt.annotations = now;
        if ('citationStyle' in patch) changedAt.citationStyle = now;
        if ('noteViews' in patch) changedAt.noteViews = now;
        if ('publisherNames' in patch) {
          const before = s.settings.publisherNames ?? {};
          const after = patch.publisherNames ?? {};
          const publishers = { ...changedAt.publishers };
          for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) if (before[k] !== after[k]) publishers[k] = now;
          changedAt.publishers = publishers;
        }
        const settings: SyncedSettings = { ...s.settings, ...patch, changedAt, updatedAt: now };
        if ('comicvineKey' in patch && !patch.comicvineKey) delete settings.comicvineKey;
        if ('annotations' in patch && !patch.annotations) delete settings.annotations;
        if ('citationStyle' in patch && patch.citationStyle !== 'chicago') delete settings.citationStyle;
        if ('noteViews' in patch && !patch.noteViews?.length) delete settings.noteViews;
        return { ...s, settings };
      });
    },

    settleReading() {
      settleReadingRebuild();
      // Opened again, an issue counts from the page it opens on.
      reached.clear();
    },
  };
}
