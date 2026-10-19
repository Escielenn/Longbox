/**
 * Keeping the installed app current without losing anything. The service
 * worker installs a new version as soon as it's published; the page then
 * reloads onto it straight away only when nothing would be interrupted (just
 * opened, or in the background). Otherwise it waits: Longbox shows that an
 * update is ready, and reloads when you choose to or when you next leave it.
 * Every reload saves first.
 */

let registration: ServiceWorkerRegistration | null = null;
let pending = false;
let saver: () => Promise<void> = async () => undefined;
const listeners = new Set<(pending: boolean) => void>();

/** How to save everything before a reload (wired up by the store). */
export function setSaver(fn: () => Promise<void>): void {
  saver = fn;
}

export function setRegistration(r: ServiceWorkerRegistration | null): void {
  registration = r;
}

/** Ask the server whether there's a newer Longbox (after seeing a file a newer version wrote, say). */
export async function checkForUpdate(): Promise<void> {
  try {
    await registration?.update();
  } catch {
    /* offline: the hourly check catches up */
  }
}

export function updatePending(): boolean {
  return pending;
}

export function subscribeUpdate(fn: (pending: boolean) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** A new version is running the service worker and waiting for this page to reload. */
export function markUpdatePending(): void {
  if (pending) return;
  pending = true;
  for (const fn of listeners) fn(true);
}

let reloading = false;

/** Save (briefly waiting for Dropbox), then reload onto the new version. */
export async function reloadSafely(): Promise<void> {
  if (reloading) return;
  reloading = true;
  try {
    await Promise.race([saver(), new Promise((r) => setTimeout(r, 4000))]);
  } catch {
    /* what couldn't reach Dropbox is kept on this device and saved after the reload */
  }
  window.location.reload();
}
