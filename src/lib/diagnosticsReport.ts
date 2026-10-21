/**
 * "Copy diagnostics" in Settings: a plain-text snapshot of how Longbox is
 * doing on this device, to paste into a message when something goes wrong.
 * It says how big the library is and what state syncing is in, never what's
 * in it: messages are scrubbed of file and folder names, web addresses' keys,
 * email addresses and anything that looks like a key or token.
 */
import { recentErrors } from './diagnostics';

export interface DiagnosticsInput {
  version: string;
  phase: string;
  library: { files: number; comics: number; series: number; matchedSeries: number; storylines: number; characters: number; bookmarks: number; readingLists?: number };
  folders: number;
  sync: { status: string; error: string | null; lastSaved: number | null };
  scan: { running: boolean; error: string | null; lastScan: number | null };
  comicvine: { hasKey: boolean; issueDetails: number; lookupsThisHour?: number | null };
  cache: { archives: number; archiveBytes: number; archiveBudgetMB: number; coversHave?: number | null; coversTotal?: number | null };
  /** How big Longbox's own files in Dropbox are, in bytes (null: not known yet). */
  syncedSizes?: { state?: number | null; meta?: number | null; metaLargest?: number | null; collection?: number | null; lists?: number | null };
  /** Comics downloaded for reading offline, and the series, storylines and lists they were downloaded for. */
  offline?: { count: number; bytes: number; groups: number; budgetMB: number };
  /** File names and paths in the library, taken out of any message that quotes them. */
  knownNames?: readonly string[];
  /** A Longbox account on this device, and how Dropbox is reached: by the device itself, or through the account. */
  account?: { signedIn: boolean; role: 'owner' | 'member' | null; dropbox: 'device' | 'account' | 'none' };
}

const NAMED_FILE = /[^\s“”"]*\.(?:cbz|cbr|cb7|cbt|zip|rar|7z|pdf|epub|jpe?g|png|gif|webp|avif)\b/gi;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Take out anything in a message that could name a file, folder, person or
 * key. Names the library knows go first, then anything quoted, any path, any
 * file name with a comic, archive or image ending, email addresses, the
 * rest of a web address after its site, and long runs of letters and digits.
 */
export function scrub(text: string, known: readonly string[] = []): string {
  let out = text;
  let lower = out.toLowerCase();
  for (const name of known) {
    const n = name.toLowerCase();
    if (n.length < 4 || !lower.includes(n)) continue;
    out = out.replace(new RegExp(escapeRegExp(name), 'gi'), '[name]');
    lower = out.toLowerCase();
  }
  return out
    .replace(/\bhttps?:\/\/([^/\s?#]+)[^\s)"”]*/g, (_m, host: string) => `https://${host}/…`)
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
    .replace(/“[^”]*”|"[^"]*"/g, '“[name]”')
    .replace(/(^|[\s(])\/(?!\s)[^:;\n]*/g, '$1[path]')
    .replace(NAMED_FILE, '[file]')
    .replace(/[A-Za-z0-9_-]{24,}/g, '[key]');
}

/** The names to take out of messages: every file's name (with and without its ending) and path, and the folders. */
export function namesToScrub(files: ReadonlyArray<{ name: string; path: string }>, folders: readonly string[]): string[] {
  const names = new Set<string>();
  for (const f of files) {
    names.add(f.path);
    names.add(f.name);
    const dot = f.name.lastIndexOf('.');
    if (dot > 0) names.add(f.name.slice(0, dot));
  }
  for (const folder of folders) if (folder !== '/' && folder !== '') names.add(folder);
  // Longest first, so a path goes before the file name inside it.
  return [...names].filter((n) => n.length >= 4).sort((a, b) => b.length - a.length);
}

function when(t: number | null | undefined, now: number): string {
  if (!t) return 'never';
  const s = Math.round((now - t) / 1000);
  if (s < 90) return `${s} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 172800) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

function mb(bytes: number | undefined | null): string {
  return bytes == null ? '?' : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** A file's size: in KB while it's under a megabyte. */
function size(bytes: number | undefined | null): string {
  return bytes != null && bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : mb(bytes);
}

/** Storage this site uses on the device, when the browser says. */
async function storageUse(): Promise<string> {
  try {
    const est = await navigator.storage?.estimate?.();
    if (!est) return 'unknown';
    const persisted = (await navigator.storage?.persisted?.()) ? ', kept' : '';
    return `${mb(est.usage)} of ${mb(est.quota)}${persisted}`;
  } catch {
    return 'unknown';
  }
}

export async function diagnosticsReport(d: DiagnosticsInput, now = Date.now()): Promise<string> {
  const clean = (text: string) => scrub(text, d.knownNames);
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const sw = nav?.serviceWorker?.controller ? 'active' : nav && 'serviceWorker' in nav ? 'not controlling this page' : 'unavailable';
  const lines = [
    `Longbox ${d.version} diagnostics, ${new Date(now).toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    '',
    `Browser: ${nav?.userAgent ?? 'unknown'}`,
    `Screen: ${typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight} at ${window.devicePixelRatio}x` : 'unknown'}; online: ${nav?.onLine ?? 'unknown'}; offline copy: ${sw}`,
    `Storage: ${await storageUse()}`,
    '',
    `State: ${d.phase}`,
    `Library: ${d.library.files} files, ${d.library.comics} comics in ${d.library.series} series (${d.library.matchedSeries} matched on ComicVine), ${d.library.storylines} storylines, ${d.library.characters} characters, ${d.library.bookmarks} bookmarks${d.library.readingLists != null ? `, ${d.library.readingLists} reading lists` : ''}`,
    `Folders: ${d.folders}`,
    ...(d.account
      ? [
          `Account: ${d.account.signedIn ? `signed in${d.account.role ? ` (${d.account.role})` : ''}` : 'none'}; Dropbox ${d.account.dropbox === 'account' ? 'through the account' : d.account.dropbox === 'device' ? 'connected by this device' : 'not connected'}`,
        ]
      : []),
    `Sync: ${d.sync.status}${d.sync.error ? ` (${clean(d.sync.error)})` : ''}; last saved ${when(d.sync.lastSaved, now)}`,
    `Scan: ${d.scan.running ? 'running' : 'idle'}${d.scan.error ? ` (${clean(d.scan.error)})` : ''}; last ${when(d.scan.lastScan, now)}`,
  ];
  if (d.syncedSizes) {
    const z = d.syncedSizes;
    lines.push(
      `Synced files: state ${size(z.state)}, metadata ${size(z.meta)}${z.metaLargest != null ? ` (largest part ${size(z.metaLargest)})` : ''}, collection ${size(z.collection)}, lists ${size(z.lists)}`,
    );
  }
  lines.push(
    `ComicVine: ${d.comicvine.hasKey ? 'key saved' : 'no key'}; ${d.comicvine.issueDetails} issue details${d.comicvine.lookupsThisHour != null ? `; ${d.comicvine.lookupsThisHour} lookups this hour` : ''}`,
    `Kept comics: ${d.cache.archives} (${mb(d.cache.archiveBytes)} of ${d.cache.archiveBudgetMB} MB)${d.cache.coversTotal != null ? `; covers on this device: ${d.cache.coversHave} of ${d.cache.coversTotal}` : ''}`,
  );
  if (d.offline) lines.push(`Offline: ${d.offline.count} comics (${mb(d.offline.bytes)} of ${d.offline.budgetMB} MB) for ${d.offline.groups} series, storylines and lists`);
  const errors = recentErrors();
  lines.push('', errors.length ? `Recent problems (${errors.length}):` : 'Recent problems: none');
  for (const e of errors.slice(-12)) lines.push(`  ${when(e.at, now)} [${e.where}] ${clean(e.message)}`);
  return lines.join('\n');
}
