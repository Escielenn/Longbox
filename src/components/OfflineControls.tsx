/**
 * Downloading a series, storyline or reading list for offline reading: the
 * menu item that starts it (or takes the copies off again) and a line that
 * says how far along it is.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { bytes, plural } from '../lib/format';
import {
  downloadForOffline,
  groupStatus,
  offlineProgress,
  removeOffline,
  subscribeOffline,
  subscribeOfflineChanges,
  type OfflineGroup,
} from '../lib/offline';
import type { FileEntry } from '../lib/types';
import { useStore } from '../store/store';
import type { MenuItem } from './Menu';
import { toast } from './Toast';

export function useOfflineProgress() {
  return useSyncExternalStore((cb) => subscribeOffline(() => cb()), offlineProgress, offlineProgress);
}

type Status = { have: number; total: number; queued: number };

function useGroupStatus(key: string, files: FileEntry[]): Status | null {
  const [status, setStatus] = useState<Status | null>(null);
  const sig = useMemo(() => files.map((f) => f.hash).join(','), [files]);
  useEffect(() => {
    let live = true;
    const refresh = () =>
      void groupStatus(key, files).then((s) => {
        if (live) setStatus((prev) => (prev && prev.have === s.have && prev.total === s.total && prev.queued === s.queued ? prev : s));
      });
    refresh();
    // What's kept and what's waiting, not every few bytes of a download.
    const offChanges = subscribeOfflineChanges(refresh);
    return () => {
      live = false;
      offChanges();
    };
    // `sig` stands for the files.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, sig]);
  return status;
}

/** "Download for offline reading" (or "Remove offline copies"), and what to say about it. */
export function useOffline(group: OfflineGroup, files: FileEntry[]): { item: MenuItem | null; line: string | null } {
  const budgetMB = useStore((s) => s.local.offlineMB);
  const status = useGroupStatus(group.key, files);
  if (!status || !files.length) return { item: null, line: null };
  const all = status.total > 0 && status.have === status.total;

  const start = async () => {
    const plan = await downloadForOffline(group, files, budgetMB);
    if (!plan.ok) {
      toast(
        `That needs ${bytes(plan.needMB * 1048576)}, and offline reading has ${bytes(plan.leftMB * 1048576)} left. Remove something, or allow more space, under Settings, Offline reading.`,
        'error',
      );
      return;
    }
    toast(plan.queued ? `Downloading ${plural(plan.queued, 'issue')} (${bytes(plan.bytes)}) for offline reading` : `${group.label} is on this device already`);
  };

  const item: MenuItem = all
    ? {
        label: 'Remove offline copies',
        icon: 'trash',
        onSelect: () => {
          void removeOffline(group.key).then(() => toast(`${group.label} taken off this device`));
        },
      }
    : status.queued
      ? { label: 'Downloading for offline reading…', icon: 'download', onSelect: () => toast('Downloading: Settings, Offline reading shows how far along it is.') }
      : { label: status.have ? 'Download the rest for offline reading' : 'Download for offline reading', icon: 'download', onSelect: () => void start() };

  const line = all
    ? 'On this device for offline reading'
    : status.queued
      ? `Downloading for offline reading: ${status.have} of ${status.total}`
      : status.have
        ? `${status.have} of ${plural(status.total, 'issue')} on this device for offline reading`
        : null;
  return { item, line };
}
