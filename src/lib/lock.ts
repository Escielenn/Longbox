/**
 * Client side of the optional password lock (see server/lock.ts). The
 * middleware answers /__longbox/status; anywhere it doesn't run (local dev,
 * or before the lock is deployed) the request falls through to the app and
 * we report the lock as unavailable.
 */
export interface LockStatus {
  enabled: boolean;
  unlocked: boolean;
  expires: number | null;
}

export async function fetchLockStatus(): Promise<LockStatus | null> {
  try {
    const res = await fetch('/__longbox/status', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) return null;
    const body = (await res.json()) as Partial<LockStatus>;
    return typeof body.enabled === 'boolean' ? { enabled: body.enabled, unlocked: !!body.unlocked, expires: body.expires ?? null } : null;
  } catch {
    return null;
  }
}

/**
 * Signs this device out of the lock. The offline copy of the app is removed
 * too, otherwise the service worker could still open it without a password.
 * (The caller disconnects Dropbox and the Longbox account first, so nothing
 * that opens your library is left in this browser.)
 */
export async function lockThisDevice(): Promise<void> {
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
    await Promise.all(regs.map((r) => r.unregister()));
  } catch {
    /* no service worker */
  }
  try {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  } catch {
    /* no cache storage */
  }
  try {
    await fetch('/__longbox/lock', { method: 'POST', credentials: 'same-origin', redirect: 'manual' });
  } catch {
    /* offline: the cookie stays until it's next online, but nothing here opens the library */
  }
  location.assign('/');
}
