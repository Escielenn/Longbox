/**
 * Links out of Longbox to ComicVine. Their addresses come from ComicVine's
 * answers, but also from synced files in Dropbox and from restored backups,
 * which anyone with the file could have edited. Only https addresses on
 * ComicVine's own site are used; anything else (another site, a javascript:
 * or data: address) becomes null, so no link is shown.
 */
export function safeCvUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase();
  return host === 'comicvine.gamespot.com' || host.endsWith('.comicvine.gamespot.com') ? u.toString() : null;
}
