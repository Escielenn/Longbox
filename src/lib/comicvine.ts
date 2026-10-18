/**
 * Optional series matching with ComicVine: the full issue list of a run (for
 * exact gaps, including #0 and point issues) and the people who worked on it.
 */
import { issueKey } from './gaps';
import { normalizeIssueNumber } from './parseFilename';
import type { CvVolume } from './types';

export interface CvCandidate {
  id: number;
  name: string;
  startYear: number | null;
  publisher: string | null;
  count: number;
  image: string | null;
  url: string | null;
  deck: string | null;
}

interface RawVolume {
  id: number;
  name: string;
  start_year: string | null;
  publisher: { name: string } | null;
  count_of_issues: number;
  image?: { thumb_url?: string; small_url?: string } | null;
  site_detail_url?: string | null;
  deck?: string | null;
  issues?: Array<{ issue_number: string | null }>;
  people?: Array<{ name: string; count?: string | number }>;
}

async function call<T>(key: string, params: Record<string, string>): Promise<T> {
  return (await callFull<{ results?: unknown }>(key, params)).results as T;
}

/** The whole ComicVine answer, for lookups that page (number_of_total_results). */
async function callFull<T>(key: string, params: Record<string, string>): Promise<T> {
  const qs = new URLSearchParams(params);
  let res: Response;
  try {
    res = await fetch(`/api/comicvine?${qs}`, { headers: { 'x-comicvine-key': key } });
  } catch {
    throw new Error('Couldn’t reach ComicVine. Check your connection.');
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string; results?: unknown };
  if (!res.ok) {
    if (res.status === 404) throw new Error('ComicVine lookups need the deployed app (they run through a Vercel function).');
    throw new Error(body.error || `ComicVine lookup failed (${res.status}).`);
  }
  return body as T;
}

function toCandidate(v: RawVolume): CvCandidate {
  return {
    id: v.id,
    name: v.name,
    startYear: v.start_year ? parseInt(v.start_year, 10) || null : null,
    publisher: v.publisher?.name ?? null,
    count: v.count_of_issues ?? 0,
    image: v.image?.small_url ?? v.image?.thumb_url ?? null,
    url: v.site_detail_url ?? null,
    deck: v.deck ?? null,
  };
}

export async function searchVolumes(key: string, query: string): Promise<CvCandidate[]> {
  const results = await call<RawVolume[]>(key, { kind: 'search', query });
  return (results ?? []).map(toCandidate);
}

/** `fresh` skips the day-long cache in front of ComicVine (for "Refresh from ComicVine"). */
function freshness(fresh?: boolean): Record<string, string> {
  return fresh ? { t: String(Date.now()) } : {};
}

export async function fetchVolume(key: string, id: number, fresh?: boolean): Promise<CvVolume> {
  const v = await call<RawVolume>(key, { kind: 'volume', id: String(id), ...freshness(fresh) });
  const issues = (v.issues ?? [])
    .map((i) => i.issue_number?.trim())
    .filter((n): n is string => !!n)
    .map((n) => normalizeIssueNumber(n)?.number ?? n);
  const c = toCandidate(v);
  return {
    id: c.id,
    name: c.name,
    startYear: c.startYear,
    publisher: c.publisher,
    countOfIssues: c.count,
    issues: [...new Set(issues)],
    people: (v.people ?? []).map((p) => ({ name: p.name, count: Number(p.count ?? 0) || 0 })),
    url: c.url,
    image: c.image,
    fetchedAt: Date.now(),
  };
}

interface RawIssueCover {
  issue_number: string | null;
  image?: { medium_url?: string; small_url?: string; original_url?: string } | null;
}

/** ComicVine's stand-in for an issue with no cover scan yet. */
export function isPlaceholderImage(url: string): boolean {
  return /(blank|no_image|img_broken)[^/]*\.(png|jpe?g|gif)$/i.test(url);
}

const UPLOADS = 'https://comicvine.gamespot.com/a/uploads/';

/** Cover URLs are stored without ComicVine's common prefix, so a long run's covers stay small in metadata.json. */
export function packCvImage(url: string): string {
  return url.startsWith(UPLOADS) ? url.slice(UPLOADS.length) : url;
}

/** The full image URL for a stored (packed) cover. */
export function cvImageUrl(stored: string): string {
  return /^https?:\/\//i.test(stored) ? stored : UPLOADS + stored;
}

/**
 * The cover of every issue in a ComicVine volume, keyed like the issues in a
 * run (see issueKey), so missing issues can show what they look like. Issues
 * with only ComicVine's placeholder are left out. URLs come back packed.
 */
export async function fetchIssueCovers(key: string, volumeId: number, fresh?: boolean): Promise<Record<string, string>> {
  const covers: Record<string, string> = {};
  let offset = 0;
  while (offset < 5000) {
    const page = await callFull<{ results?: RawIssueCover[]; number_of_total_results?: number }>(key, {
      kind: 'issues',
      volume: String(volumeId),
      offset: String(offset),
      ...freshness(fresh),
    });
    const results = page.results ?? [];
    for (const i of results) {
      const n = normalizeIssueNumber(i.issue_number?.trim());
      const url = i.image?.medium_url || i.image?.small_url || i.image?.original_url;
      if (!n || !url || !/^https?:\/\//i.test(url) || isPlaceholderImage(url)) continue;
      const k = issueKey(n.number, n.value);
      // "1" and "1A" share a key; the plain number's cover wins.
      if (!covers[k] || n.number === k) covers[k] = packCvImage(url);
    }
    offset += results.length;
    if (!results.length || offset >= (page.number_of_total_results ?? 0)) break;
  }
  return covers;
}

/** Rank candidates for a series: same name first, then closest start year, then most issues. */
export function rankCandidates(cands: CvCandidate[], name: string, year: number | null): CvCandidate[] {
  const norm = (s: string) => s.toLowerCase().replace(/^the\s+/, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const target = norm(name);
  return [...cands].sort((a, b) => {
    const an = norm(a.name) === target ? 0 : 1;
    const bn = norm(b.name) === target ? 0 : 1;
    if (an !== bn) return an - bn;
    if (year) {
      const ad = Math.abs((a.startYear ?? 0) - year);
      const bd = Math.abs((b.startYear ?? 0) - year);
      if (ad !== bd) return ad - bd;
    }
    return b.count - a.count;
  });
}
