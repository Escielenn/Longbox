/**
 * Matching series to ComicVine without a click for each one. Files tagged by
 * ComicTagger or Mylar carry ComicVine's id for their issue, which names the
 * series outright. For the rest, a search proposes the best match by name,
 * start year and issue count, and says when it is sure enough to accept
 * along with the other sure ones.
 */
import type { CvCandidate } from './comicvine';
import { LookupLimitError } from './cvDetails';
import type { Series } from './library';
import { seriesStartYear } from './library';
import type { CvIssueDetail, CvVolume } from './types';

// --- ComicVine's hourly limits ------------------------------------------------

/** ComicVine allows about 200 lookups an hour of each kind; these leave room for what you open by hand. */
const VOLUME_BUDGET = 150;
const SEARCH_BUDGET = 150;
const WINDOW = 60 * 60 * 1000;

function stamps(key: string): number[] {
  const now = Date.now();
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(key) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((t): t is number => typeof t === 'number' && now - t < WINDOW) : [];
  } catch {
    return [];
  }
}

function stamp(key: string): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify([...stamps(key), Date.now()]));
  } catch {
    /* private mode */
  }
}

/** When a budget frees up again, or null while there's room. */
function spentUntil(key: string, budget: number): number | null {
  const list = stamps(key).sort((a, b) => a - b);
  return list.length >= budget ? list[0] + WINDOW : null;
}

const VOLUMES = 'longbox.cvVolumeLookups';
const SEARCHES = 'longbox.cvSearches';

export class BudgetSpentError extends Error {
  constructor(readonly until: number) {
    super(`ComicVine’s hourly limit is used up for now. Longbox can carry on after ${new Date(until).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}.`);
  }
}

/** Fetch a ComicVine series (volume), counted against the hour's volume lookups. */
export async function fetchVolumeCounted(fetch: () => Promise<CvVolume>): Promise<CvVolume> {
  const until = spentUntil(VOLUMES, VOLUME_BUDGET);
  if (until) throw new BudgetSpentError(until);
  stamp(VOLUMES);
  return fetch();
}

// --- Matching from the files' tags -------------------------------------------

export interface TagMatchDeps {
  library(): { series: Series[] };
  /** Tagged issue ids ComicVine couldn't place before: not looked up again. */
  skip?: Set<number>;
  /** Waits between series lookups, so ComicVine isn't asked too fast. */
  pause?: (ms: number) => Promise<void>;
  /** Issue details already fetched. */
  issueDetail(id: number): CvIssueDetail | undefined;
  /** Look up an issue's details (and keep them). */
  lookUpIssue(id: number): Promise<CvIssueDetail | null>;
  /** A volume already fetched. */
  volume(id: number): CvVolume | undefined;
  fetchVolume(id: number): Promise<CvVolume>;
  /** Link the series to the volume; false when it was matched another way meanwhile. */
  match(seriesKey: string, volume: CvVolume): boolean | void;
}

/** Series not matched yet whose files carry a ComicVine issue id, with that id (one not tried in vain before). */
export function taggedUnmatched(series: Series[], skip?: Set<number>): Array<{ series: Series; issueId: number }> {
  const out: Array<{ series: Series; issueId: number }> = [];
  for (const s of series) {
    if (s.cvId || s.override?.noAutoMatch) continue;
    const tagged = s.comics.find((c) => c.taggedCvId && !skip?.has(c.taggedCvId));
    if (tagged?.taggedCvId) out.push({ series: s, issueId: tagged.taggedCvId });
  }
  return out;
}

export interface TagMatchResult {
  matched: string[];
  /** Series whose tagged issue ComicVine couldn't place. */
  failed: number;
  /** ComicVine's hourly limit stopped the run: when it frees up. */
  limitedUntil: number | null;
}

/** Match every series whose files' tags name its ComicVine issue: one issue lookup and one series lookup each, at most. */
export async function matchTaggedSeries(deps: TagMatchDeps, opts: { stop?: () => boolean; onStep?: (done: number, total: number) => void } = {}): Promise<TagMatchResult> {
  const todo = taggedUnmatched(deps.library().series, deps.skip);
  const result: TagMatchResult = { matched: [], failed: 0, limitedUntil: null };
  const pause = deps.pause ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let lastVolumeAt = 0;
  for (let i = 0; i < todo.length; i++) {
    if (opts.stop?.()) break;
    const { series, issueId } = todo[i];
    opts.onStep?.(i, todo.length);
    try {
      const detail = deps.issueDetail(issueId) ?? (await deps.lookUpIssue(issueId));
      if (!detail?.volumeId) {
        deps.skip?.add(issueId);
        result.failed++;
        continue;
      }
      const volumeId = detail.volumeId;
      let volume = deps.volume(volumeId);
      if (!volume) {
        // A moment between series lookups: ComicVine turns away requests that come too fast.
        const wait = lastVolumeAt + 1100 - Date.now();
        if (wait > 0) await pause(wait);
        volume = await fetchVolumeCounted(() => deps.fetchVolume(volumeId));
        lastVolumeAt = Date.now();
      }
      // A tag pointing at a series with another name is more likely a tagging mistake than a match.
      if (nameScore(series.name, volume.name) < 0.5) {
        deps.skip?.add(issueId);
        result.failed++;
        continue;
      }
      if (deps.match(series.key, volume) !== false) result.matched.push(series.key);
    } catch (err) {
      if (err instanceof LookupLimitError || err instanceof BudgetSpentError) {
        result.limitedUntil = err.until;
        break;
      }
      // Offline, or ComicVine busy: stop for now, and try these again later.
      if ((err as { network?: boolean }).network || (err as { status?: number }).status === 429 || err instanceof TypeError) break;
      // ComicVine doesn't know the id (a mistagged file, say): don't spend lookups on it again.
      deps.skip?.add(issueId);
      result.failed++;
    }
  }
  opts.onStep?.(todo.length, todo.length);
  return result;
}

// --- Proposals for the rest ---------------------------------------------------

const normName = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

function nameScore(a: string, b: string): number {
  const x = normName(a);
  const y = normName(b);
  if (x === y) return 1;
  const xs = new Set(x.split(' '));
  const ys = new Set(y.split(' '));
  const shared = [...xs].filter((w) => ys.has(w)).length;
  return shared / Math.max(xs.size, ys.size);
}

export interface Proposal {
  candidate: CvCandidate;
  /** 0 to 1. */
  score: number;
  /** Sure enough to accept with the other sure ones. */
  confident: boolean;
  /** Why it isn't sure, in a few words. */
  doubt: string | null;
}

/** What a series has that a match should fit: its name, start year, and the highest issue number. */
function facts(s: Series) {
  const numbers = s.comics.map((c) => c.numberValue).filter((v): v is number => v != null && Number.isFinite(v));
  return { name: s.name, start: seriesStartYear(s), highest: numbers.length ? Math.max(...numbers) : 0, publisher: s.publisher };
}

/** Score ComicVine's candidates for a series, best first. */
export function rankProposals(series: Series, candidates: CvCandidate[]): Proposal[] {
  const f = facts(series);
  const scored = candidates.map((c) => {
    const name = nameScore(f.name, c.name);
    const yearDiff = f.start && c.startYear ? Math.abs(f.start - c.startYear) : null;
    const year = yearDiff == null ? 0.5 : yearDiff === 0 ? 1 : yearDiff === 1 ? 0.8 : yearDiff <= 3 ? 0.3 : 0;
    // A run that stops short of your highest issue number isn't this one.
    const fits = !f.highest || !c.count || c.count >= Math.floor(f.highest) - 1;
    const publisher = f.publisher && c.publisher ? (normName(f.publisher) === normName(c.publisher) ? 1 : 0.4) : 0.6;
    const score = name * 0.55 + year * 0.3 + (fits ? 0.1 : 0) + publisher * 0.05;
    return { candidate: c, score, name, yearDiff, fits };
  });
  scored.sort((a, b) => b.score - a.score || b.candidate.count - a.candidate.count);
  return scored.map((s, i) => {
    const rival = i === 0 ? scored[1] : undefined;
    const close = !!rival && rival.score > s.score - 0.08;
    const doubt =
      s.name < 1
        ? 'Different name'
        : s.yearDiff != null && s.yearDiff > 1
          ? 'Different start year'
          : !s.fits
            ? 'Fewer issues than you have'
            : f.start == null && close
              ? 'Several by this name'
              : close
                ? 'Another is as likely'
                : null;
    return { candidate: s.candidate, score: s.score, confident: i === 0 && !doubt, doubt };
  });
}

/** Search ComicVine for a series and rank what comes back. Counts against the hour's searches. */
export async function proposeMatches(series: Series, search: (query: string) => Promise<CvCandidate[]>): Promise<Proposal[]> {
  const until = spentUntil(SEARCHES, SEARCH_BUDGET);
  if (until) throw new BudgetSpentError(until);
  stamp(SEARCHES);
  return rankProposals(series, await search(series.name));
}
