/**
 * Optional series matching with ComicVine: the full issue list of a run (for
 * exact gaps, including #0 and point issues), the people who worked on it, its
 * cast and description, one issue's details, and storylines (story arcs) that
 * run through many series.
 */
import { cvText } from './cvText';
import { issueKey } from './gaps';
import { normalizeIssueNumber } from './parseFilename';
import type { CvArc, CvArcIssue, CvIssueDetail, CvRef, CvVolume } from './types';

/** Bumped when fetchVolume gathers more; matched series fetched before are fetched again. */
export const CV_DETAIL_VERSION = 1;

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

interface RawRef {
  id?: number;
  name?: string | null;
  count?: string | number;
  issue_number?: string | null;
}

type RawImage = { thumb_url?: string; small_url?: string; medium_url?: string; original_url?: string } | null;

interface RawVolume {
  id: number;
  name: string;
  start_year: string | null;
  publisher: { name: string } | null;
  count_of_issues: number;
  image?: RawImage;
  site_detail_url?: string | null;
  deck?: string | null;
  description?: string | null;
  issues?: RawRef[];
  // ComicVine's documentation and its answers name these two ways; Longbox asks for both.
  people?: RawRef[];
  person_credits?: RawRef[];
  characters?: RawRef[];
  character_credits?: RawRef[];
}

async function call<T>(key: string, params: Record<string, string>): Promise<T> {
  return (await callFull<{ results?: unknown }>(key, params)).results as T;
}

/** The whole ComicVine answer as it came, for the self-test in Settings. */
export function cvLookup(key: string, params: Record<string, string>): Promise<{ results?: unknown; number_of_total_results?: number }> {
  return callFull(key, params);
}

/** The whole ComicVine answer, for lookups that page (number_of_total_results). */
async function callFull<T>(key: string, params: Record<string, string>): Promise<T> {
  const qs = new URLSearchParams(params);
  let res: Response;
  try {
    res = await fetch(`/api/comicvine?${qs}`, { headers: { 'x-comicvine-key': key } });
  } catch {
    // Marked, so lookups made while offline neither count against the hour nor get written off.
    throw Object.assign(new Error('Couldn’t reach ComicVine. Check your connection.'), { network: true });
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string; results?: unknown };
  if (!res.ok) {
    const message =
      res.status === 404
        ? 'ComicVine lookups need the deployed app (they run through a Vercel function).'
        : res.status === 429
          ? 'ComicVine’s hourly limit is used up. Try again in a little while.'
          : body.error || `ComicVine lookup failed (${res.status}).`;
    throw Object.assign(new Error(message), { status: res.status });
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

/** Named references (characters, teams, arcs), first few only, without blanks or repeats. */
function refs(list: RawRef[] | null | undefined, max: number): CvRef[] {
  const seen = new Set<number>();
  const out: CvRef[] = [];
  for (const r of list ?? []) {
    const name = r?.name?.trim();
    if (!r?.id || !name || seen.has(r.id)) continue;
    seen.add(r.id);
    out.push({ id: r.id, name });
    if (out.length >= max) break;
  }
  return out;
}

/** Where a cover image is, packed (see packCvImage), skipping ComicVine's placeholder. */
function imageOf(image: RawImage | undefined, sizes: Array<'medium_url' | 'small_url' | 'original_url' | 'thumb_url'> = ['medium_url', 'small_url', 'original_url']): string | null {
  for (const size of sizes) {
    const url = image?.[size];
    if (url && /^https?:\/\//i.test(url) && !isPlaceholderImage(url)) return packCvImage(url);
  }
  return null;
}

export async function fetchVolume(key: string, id: number, fresh?: boolean): Promise<CvVolume> {
  const v = await call<RawVolume>(key, { kind: 'volume', id: String(id), ...freshness(fresh) });
  const issues: string[] = [];
  const issueIds: Record<string, number> = {};
  for (const i of v.issues ?? []) {
    const raw = i.issue_number?.trim();
    if (!raw) continue;
    const n = normalizeIssueNumber(raw);
    issues.push(n?.number ?? raw);
    if (n && i.id) {
      const k = issueKey(n.number, n.value);
      if (!issueIds[k] || n.number === k) issueIds[k] = i.id;
    }
  }
  const c = toCandidate(v);
  const characters = (v.characters ?? v.character_credits ?? [])
    .filter((r) => r?.id && r.name?.trim())
    .map((r) => ({ id: r.id!, name: r.name!.trim(), count: Number(r.count ?? 0) || 0 }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 50);
  return {
    id: c.id,
    name: c.name,
    startYear: c.startYear,
    publisher: c.publisher,
    countOfIssues: c.count,
    issues: [...new Set(issues)],
    people: (v.people ?? v.person_credits ?? []).filter((p) => p?.name).map((p) => ({ name: p.name!.trim(), count: Number(p.count ?? 0) || 0 })),
    url: c.url,
    image: c.image,
    fetchedAt: Date.now(),
    deck: v.deck?.trim() || null,
    description: cvText(v.description, 1500),
    characters,
    issueIds,
    detailV: CV_DETAIL_VERSION,
  };
}

interface RawIssueDetail {
  id?: number;
  issue_number?: string | null;
  name?: string | null;
  deck?: string | null;
  description?: string | null;
  cover_date?: string | null;
  site_detail_url?: string | null;
  volume?: { id?: number; name?: string } | null;
  character_credits?: RawRef[];
  team_credits?: RawRef[];
  story_arc_credits?: RawRef[];
}

/** One issue's description, cast and storylines. */
export async function fetchIssueDetail(key: string, issueId: number): Promise<CvIssueDetail> {
  const i = await call<RawIssueDetail | null>(key, { kind: 'issue', id: String(issueId) });
  if (!i) throw new Error('ComicVine has no issue with that id.');
  const raw = i.issue_number?.trim() || null;
  return {
    id: i.id ?? issueId,
    volumeId: i.volume?.id ?? null,
    number: raw ? (normalizeIssueNumber(raw)?.number ?? raw) : null,
    name: i.name?.trim() || null,
    deck: i.deck?.trim() || null,
    description: cvText(i.description, 1200),
    coverDate: i.cover_date ?? null,
    characters: refs(i.character_credits, 60),
    teams: refs(i.team_credits, 20),
    arcs: refs(i.story_arc_credits, 12),
    url: i.site_detail_url ?? null,
    fetchedAt: Date.now(),
  };
}

export interface CvArcCandidate {
  id: number;
  name: string;
  publisher: string | null;
  deck: string | null;
  /** How many issues ComicVine counts in the storyline. */
  count: number;
  image: string | null;
  url: string | null;
  /** The issue it starts in, as ComicVine names it. */
  firstIssue: string | null;
}

interface RawArc {
  id: number;
  name: string;
  publisher?: { name?: string } | null;
  deck?: string | null;
  description?: string | null;
  image?: RawImage;
  site_detail_url?: string | null;
  count_of_issue_appearances?: number | string | null;
  first_appeared_in_issue?: RawRef | null;
  issues?: RawRef[];
}

function toArcCandidates(results: RawArc[] | null | undefined): CvArcCandidate[] {
  return (Array.isArray(results) ? results : [])
    .filter((a) => a?.id && a.name)
    .map((a) => ({
      id: a.id,
      name: a.name.trim(),
      publisher: a.publisher?.name ?? null,
      deck: a.deck?.trim() || null,
      count: Number(a.count_of_issue_appearances ?? 0) || 0,
      image: a.image?.small_url ?? a.image?.thumb_url ?? null,
      url: a.site_detail_url ?? null,
      firstIssue: a.first_appeared_in_issue?.name?.trim() || null,
    }));
}

/** Storylines by name, the closest first: the same name, then names that start with it, then the longest. */
export function rankArcs(arcs: CvArcCandidate[], query: string): CvArcCandidate[] {
  const q = query.trim().toLowerCase();
  const closeness = (a: CvArcCandidate) => {
    const name = a.name.toLowerCase();
    return name === q ? 2 : name.startsWith(q) ? 1 : 0;
  };
  return arcs
    .map((arc, at) => ({ arc, at }))
    .sort((a, b) => closeness(b.arc) - closeness(a.arc) || b.arc.count - a.arc.count || a.at - b.at)
    .map((x) => x.arc);
}

/**
 * Look for storylines (story arcs) by name. ComicVine's search doesn't give
 * storylines back (with a real key it counted 13,764 hits for "Secret Wars"
 * and returned none), so its list of storylines is looked through by name
 * first, and the search is tried only when that finds none.
 */
export async function searchArcs(key: string, query: string): Promise<CvArcCandidate[]> {
  const named = rankArcs(toArcCandidates(await call<RawArc[]>(key, { kind: 'arcsByName', query })), query);
  if (named.length) return named;
  return toArcCandidates(await call<RawArc[]>(key, { kind: 'arcs', query }));
}

interface RawIssueListItem {
  id: number;
  issue_number?: string | null;
  name?: string | null;
  cover_date?: string | null;
  store_date?: string | null;
  volume?: { id?: number; name?: string } | null;
  image?: RawImage;
}

/**
 * ComicVine doesn't promise an order for a story arc's issues. When its list
 * already runs by date it's taken as the reading order; otherwise issues go
 * by cover date (ties keep ComicVine's order).
 */
export function readingOrder(issues: CvArcIssue[]): CvArcIssue[] {
  const dated = issues.filter((i) => i.coverDate);
  let ordered = 0;
  let pairs = 0;
  for (let k = 1; k < dated.length; k++) {
    pairs++;
    if ((dated[k - 1].coverDate ?? '') <= (dated[k].coverDate ?? '')) ordered++;
  }
  if (pairs === 0 || ordered / pairs >= 0.9) return issues;
  return issues
    .map((issue, at) => ({ issue, at }))
    .sort((a, b) => {
      const ad = a.issue.coverDate ?? '9999';
      const bd = b.issue.coverDate ?? '9999';
      return ad < bd ? -1 : ad > bd ? 1 : a.at - b.at;
    })
    .map((x) => x.issue);
}

/**
 * A storyline with every issue in it. ComicVine lists a story arc's issues
 * by id only, so their series, numbers and dates are looked up 100 at a time.
 */
export async function fetchArc(key: string, arcId: number, fresh?: boolean): Promise<CvArc> {
  const a = await call<RawArc | null>(key, { kind: 'arc', id: String(arcId), ...freshness(fresh) });
  if (!a) throw new Error('ComicVine has no storyline with that id.');
  const listed = (a.issues ?? []).filter((r): r is RawRef & { id: number } => !!r?.id);
  const seen = new Set<number>();
  const unique = listed.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)));
  const found = new Map<number, RawIssueListItem>();
  for (let at = 0; at < unique.length; at += 100) {
    const batch = unique.slice(at, at + 100).map((r) => r.id);
    try {
      const page = await callFull<{ results?: RawIssueListItem[] }>(key, { kind: 'issues', ids: batch.join('|'), ...freshness(fresh) });
      for (const r of page.results ?? []) if (r?.id) found.set(r.id, r);
    } catch (err) {
      // The storyline still lists its issues by name without their series.
      if (!found.size) console.warn(`ComicVine storyline issues: ${(err as Error).message}`);
      break;
    }
  }
  const issues: CvArcIssue[] = unique.map((r) => {
    const d = found.get(r.id);
    const raw = (d?.issue_number ?? r.issue_number ?? '').trim();
    const entry: CvArcIssue = { id: r.id, name: (d?.name ?? r.name ?? null)?.trim() || null };
    if (raw) entry.number = normalizeIssueNumber(raw)?.number ?? raw;
    if (d?.volume?.id) {
      entry.volumeId = d.volume.id;
      entry.volumeName = d.volume.name?.trim() || undefined;
    }
    if (d) {
      entry.coverDate = d.cover_date ?? d.store_date ?? null;
      entry.image = imageOf(d.image);
    }
    return entry;
  });
  const now = Date.now();
  return {
    id: a.id ?? arcId,
    name: a.name?.trim() || 'Untitled storyline',
    publisher: a.publisher?.name ?? null,
    deck: a.deck?.trim() || null,
    description: cvText(a.description, 1500),
    image: imageOf(a.image),
    url: a.site_detail_url ?? null,
    issues: readingOrder(issues),
    fetchedAt: now,
    updatedAt: now,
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

/** An issue that went on sale (or will) in a series you follow. */
export interface CvRelease {
  id: number;
  volumeId: number;
  volumeName: string | null;
  number: string | null;
  name: string | null;
  /** The day it goes on sale, YYYY-MM-DD. */
  storeDate: string;
  coverDate: string | null;
  /** Packed cover URL (see packCvImage). */
  image: string | null;
}

/**
 * The issues these series put out between two days (YYYY-MM-DD, both
 * included), newest first: 100 series per lookup. Issues without an on-sale
 * date are left out, and so is anything outside the dates, in case ComicVine
 * ever stops applying its date filter.
 */
export async function fetchReleases(key: string, volumeIds: number[], from: string, to: string, fresh?: boolean): Promise<CvRelease[]> {
  const ids = [...new Set(volumeIds.filter((id) => Number.isInteger(id) && id > 0))];
  const out = new Map<number, CvRelease>();
  for (let at = 0; at < ids.length; at += 100) {
    const batch = ids.slice(at, at + 100);
    const results = await call<RawIssueListItem[]>(key, { kind: 'released', volumes: batch.join('|'), from, to, ...freshness(fresh) });
    for (const r of Array.isArray(results) ? results : []) {
      const day = r?.store_date?.slice(0, 10);
      const volumeId = r?.volume?.id;
      if (!r?.id || !day || !volumeId || day < from || day > to || !batch.includes(volumeId)) continue;
      const raw = r.issue_number?.trim() || null;
      out.set(r.id, {
        id: r.id,
        volumeId,
        volumeName: r.volume?.name?.trim() || null,
        number: raw ? (normalizeIssueNumber(raw)?.number ?? raw) : null,
        name: r.name?.trim() || null,
        storeDate: day,
        coverDate: r.cover_date ?? null,
        image: imageOf(r.image),
      });
    }
  }
  return [...out.values()].sort((a, b) => (a.storeDate < b.storeDate ? 1 : a.storeDate > b.storeDate ? -1 : a.id - b.id));
}
