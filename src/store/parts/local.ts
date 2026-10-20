/** Settings that stay on this device: theme, cache sizes, reader preferences. */
import { phoneLike } from '../../lib/device';
import { defaultOfflineMB } from '../../lib/offline';
import type { LocalSettings } from './types';

export const LOCAL_KEY = 'longbox.local';

export const defaultLocal: LocalSettings = {
  theme: 'system',
  archiveCacheMB: 600,
  offlineMB: defaultOfflineMB(phoneLike()),
  shareCovers: true,
  reader: { fit: 'page', layout: 'auto', direction: 'ltr', continuous: false, background: 'ink' },
};

export function loadLocal(): LocalSettings {
  try {
    const raw = window.localStorage.getItem(LOCAL_KEY);
    if (!raw) return defaultLocal;
    const parsed = JSON.parse(raw) as Partial<LocalSettings>;
    return { ...defaultLocal, ...parsed, reader: { ...defaultLocal.reader, ...(parsed.reader ?? {}) } };
  } catch {
    return defaultLocal;
  }
}
