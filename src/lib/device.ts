/** A phone (or a small, low-memory tablet), where a huge comic can close the tab and space is tighter. */
export function phoneLike(): boolean {
  if (typeof matchMedia !== 'function' || typeof window === 'undefined') return false;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const small = Math.min(window.screen?.width ?? 0, window.screen?.height ?? 0) < 820;
  const lowMemory = ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4;
  return coarse && (small || lowMemory);
}

/** An iPad or iPhone (iPadOS calls itself a Mac, but a Mac has no touch screen). */
export function appleTouchDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

/** Opened from the Home Screen (or installed), rather than in a browser tab. */
export function installedApp(): boolean {
  if (typeof window === 'undefined') return false;
  const ios = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return ios || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches);
}

/**
 * Safari on an iPad or iPhone, in a tab: it clears a website's data after a
 * week without a visit (signing Longbox out of Dropbox), where a Home Screen
 * app keeps its own.
 */
export function suggestHomeScreen(): boolean {
  return appleTouchDevice() && !installedApp();
}

/**
 * Ask the browser to keep Longbox's data (the library, the Dropbox sign-in)
 * rather than clear it to free space. True when it's kept, null where the
 * browser can't say.
 */
export async function keepDeviceData(): Promise<boolean | null> {
  try {
    const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    if (!storage?.persist || !storage.persisted) return null;
    if (await storage.persisted()) return true;
    return await storage.persist();
  } catch {
    return null;
  }
}

const DEVICE_KEY = 'longbox.device';
let device: string | null = null;

/** A name for this browser, made up once, under which it counts its own reading (see SyncedState.days). */
export function deviceId(): string {
  if (device) return device;
  try {
    device = window.localStorage.getItem(DEVICE_KEY);
    if (!device) {
      device = Math.random().toString(36).slice(2, 10);
      window.localStorage.setItem(DEVICE_KEY, device);
    }
  } catch {
    device ??= Math.random().toString(36).slice(2, 10);
  }
  return device;
}
