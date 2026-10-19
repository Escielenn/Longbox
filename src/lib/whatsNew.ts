import { APP_VERSION } from './version';

const SEEN = 'longbox.seenVersion';

/**
 * Whether to say Longbox was just updated: true the first time this version
 * runs on a device that had used an earlier one. A first install isn't an
 * update; neither is a device that last ran a version from before this was
 * kept, unless it already had a library (`hadLibrary`).
 */
export function justUpdated(hadLibrary: boolean): boolean {
  if (APP_VERSION === 'dev') return false;
  let seen: string | null;
  try {
    seen = window.localStorage.getItem(SEEN);
    window.localStorage.setItem(SEEN, APP_VERSION);
  } catch {
    return false;
  }
  if (seen === APP_VERSION) return false;
  return seen != null || hadLibrary;
}
