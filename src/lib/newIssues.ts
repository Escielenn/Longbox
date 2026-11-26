/**
 * New issues for the series you follow: what each one put out in the last few
 * weeks and what's due in the next few, week by week, with whether you have
 * each issue already. The list comes from ComicVine (one lookup for up to 100
 * series) and is kept on this device for half a day.
 */
import { fetchReleases, type CvRelease } from './comicvine';
import { issueKey } from './gaps';
import { comicIssueKey, type Comic, type Library, type Series } from './library';
import { normalizeIssueNumber } from './parseFilename';
import { kvGet, kvSet } from './storage';

/** How far back and ahead the list looks, in days. */
export const WEEKS_BACK = 4;
export const WEEKS_AHEAD = 4;
/** How long a fetched list is used before asking ComicVine again. */
export const FRESH_MS = 12 * 60 * 60 * 1000;
const CACHE_KEY = 'newIssues:v1';

/** Series you follow that are matched on ComicVine (the only ones it can find issues for). */
export function followedSeries(library: Library): Series[] {
  return library.series.filter((s) => s.override?.follow && s.cvId);
}

/** Matched series you aren't following yet that you read from in the last `days` days, most recent first. */
export function suggestedSeries(library: Library, now = Date.now(), days = 90): Series[] {
  const since = now - days * 86_400_000;
  const seen = new Set<number>();
  return library.series
    .filter((s) => s.cvId && !s.override?.follow && s.lastActivity >= since)
    .sort((a, b) => b.lastActivity - a.lastActivity)
    .filter((s) => (seen.has(s.cvId!) ? false : (seen.add(s.cvId!), true)));
}

/** A local date as YYYY-MM-DD. */
export function localDay(at: Date | number = Date.now()): string {
  const d = typeof at === 'number' ? new Date(at) : at;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A YYYY-MM-DD day moved by some days. */
export function addDays(day: string, days: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/** The Sunday that starts the week a day falls in (comics go on sale on Wednesdays). */
export function weekStart(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return addDays(day, -weekday);
}

/** The days the list covers, around today. */
export function releaseWindow(today: string): { from: string; to: string } {
  const start = weekStart(today);
  return { from: addDays(start, -7 * WEEKS_BACK), to: addDays(start, 7 * (WEEKS_AHEAD + 1) - 1) };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Nov 26" */
export function shortDay(day: string): string {
  const [, m, d] = day.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}`;
}

/** How a week is named, from the week holding today. */
export function weekLabel(start: string, today: string): string {
  const diff = Math.round((Date.parse(start) - Date.parse(weekStart(today))) / (7 * 86_400_000));
  if (diff === 0) return 'This week';
  if (diff === -1) return 'Last week';
  if (diff === 1) return 'Next week';
  return `Week of ${shortDay(start)}`;
}

export type ReleaseStatus = 'read' | 'have' | 'print' | 'missing' | 'upcoming';

export interface ReleaseRow {
  release: CvRelease;
  /** Your series it belongs to. */
  series: Series | null;
  /** Your copy of it, when you have one in Dropbox. */
  comic: Comic | null;
  status: ReleaseStatus;
  /** "Saga #67" */
  label: string;
}

export interface ReleaseWeek {
  start: string;
  label: string;
  upcoming: boolean;
  rows: ReleaseRow[];
}

/** The list put together with your library: each issue with your copy of it, week by week, newest week first. */
export function releaseWeeks(releases: CvRelease[], library: Library, today: string): ReleaseWeek[] {
  const byVolume = new Map<number, Series>();
  for (const s of library.series) if (s.cvId && (!byVolume.has(s.cvId) || s.override?.follow)) byVolume.set(s.cvId, s);
  const weeks = new Map<string, ReleaseWeek>();
  const thisWeek = weekStart(today);
  for (const release of releases) {
    const series = byVolume.get(release.volumeId) ?? null;
    const n = release.number ? normalizeIssueNumber(release.number) : null;
    const key = n ? issueKey(n.number, n.value) : null;
    const comic = series && key ? (series.comics.find((c) => c.number != null && comicIssueKey(c) === key) ?? null) : null;
    const note = series && key ? series.notes.get(key) : undefined;
    const status: ReleaseStatus = comic
      ? comic.status === 'read'
        ? 'read'
        : 'have'
      : note?.print
        ? 'print'
        : release.storeDate > today
          ? 'upcoming'
          : 'missing';
    const name = series?.name ?? release.volumeName ?? 'Unknown series';
    const label = release.number ? `${name} #${release.number}` : name;
    const start = weekStart(release.storeDate);
    let week = weeks.get(start);
    if (!week) weeks.set(start, (week = { start, label: weekLabel(start, today), upcoming: start > thisWeek, rows: [] }));
    week.rows.push({ release, series, comic, status, label });
  }
  for (const w of weeks.values()) w.rows.sort((a, b) => (a.release.storeDate < b.release.storeDate ? 1 : a.release.storeDate > b.release.storeDate ? -1 : a.label.localeCompare(b.label)));
  return [...weeks.values()].sort((a, b) => (a.start < b.start ? 1 : -1));
}

/** How many issues this week you don't have yet. */
export function newThisWeek(weeks: ReleaseWeek[], today: string): number {
  const w = weeks.find((x) => x.start === weekStart(today));
  return w ? w.rows.filter((r) => r.status === 'missing' || r.status === 'upcoming').length : 0;
}

interface Cached {
  at: number;
  volumes: string;
  from: string;
  to: string;
  releases: CvRelease[];
}

function volumesKey(ids: number[]): string {
  return [...new Set(ids)].sort((a, b) => a - b).join('|');
}

/** The list kept on this device, when it's for these series and still covers today. */
export async function cachedReleases(volumeIds: number[], today: string): Promise<{ releases: CvRelease[]; at: number } | null> {
  const c = await kvGet<Cached>(CACHE_KEY);
  const w = releaseWindow(today);
  if (!c || c.volumes !== volumesKey(volumeIds) || c.from !== w.from || c.to !== w.to || !Array.isArray(c.releases)) return null;
  return { releases: c.releases, at: c.at };
}

/**
 * The list for these series: the one kept here while it's fresh, or else
 * from ComicVine (also when `force` says to look again).
 */
export async function loadReleases(key: string, volumeIds: number[], opts: { force?: boolean; now?: number } = {}): Promise<{ releases: CvRelease[]; at: number }> {
  const now = opts.now ?? Date.now();
  const today = localDay(now);
  if (!opts.force) {
    const cached = await cachedReleases(volumeIds, today);
    if (cached && now - cached.at < FRESH_MS) return cached;
  }
  const w = releaseWindow(today);
  const releases = volumeIds.length ? await fetchReleases(key, volumeIds, w.from, w.to, opts.force) : [];
  await kvSet(CACHE_KEY, { at: now, volumes: volumesKey(volumeIds), from: w.from, to: w.to, releases } satisfies Cached);
  return { releases, at: now };
}
