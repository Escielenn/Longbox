/**
 * Filling in each issue's credits from Metron, for series matched on
 * ComicVine: one series or many, one lookup at a time (see metron.ts), with
 * progress for Settings and the series page. A run stops when Metron turns
 * the sign-in down or its limit is used up; issues already filled in are
 * skipped the next time.
 */
import { fetchCredits, findSeriesByCv, listIssues, MetronError, type MetronAccount } from './metron';
import type { MetronCredits } from './types';

export interface CreditsTarget {
  seriesKey: string;
  seriesName: string;
  cvId: number;
  /** The issues to fill in: their issue key (see comicIssueKey) and file hash. */
  issues: Array<{ key: string; hash: string }>;
}

export interface CreditsProgress {
  running: boolean;
  /** Issues looked up so far, of the issues to look up. */
  done: number;
  total: number;
  /** Issues given credits. */
  found: number;
  /** Series Metron doesn't have. */
  missingSeries: string[];
  error: string | null;
}

const SERIES_KEY = 'longbox.metronSeries';

/** Metron series ids by ComicVine volume id, kept on this device so each series is looked for once. */
function seriesCache(): Record<string, number | null> {
  try {
    return JSON.parse(localStorage.getItem(SERIES_KEY) ?? '{}') as Record<string, number | null>;
  } catch {
    return {};
  }
}

function rememberSeries(cvId: number, id: number | null) {
  try {
    localStorage.setItem(SERIES_KEY, JSON.stringify({ ...seriesCache(), [String(cvId)]: id }));
  } catch {
    // Only costs a lookup next time.
  }
}

let progress: CreditsProgress | null = null;
let stopRequested = false;
const listeners = new Set<(p: CreditsProgress | null) => void>();

function publish(p: CreditsProgress | null) {
  progress = p;
  for (const fn of listeners) fn(p);
}

export function creditsProgress(): CreditsProgress | null {
  return progress;
}

export function subscribeCredits(fn: (p: CreditsProgress | null) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function stopCredits() {
  stopRequested = true;
}

/**
 * Look up credits for these series' issues. Resolves when the run ends
 * (finished, stopped, or turned down); a run already going is left to finish
 * and this one is dropped.
 */
export async function fillCredits(account: MetronAccount, targets: CreditsTarget[], record: (hash: string, credits: MetronCredits) => void): Promise<CreditsProgress> {
  if (progress?.running) return progress;
  stopRequested = false;
  const total = targets.reduce((n, t) => n + t.issues.length, 0);
  let p: CreditsProgress = { running: true, done: 0, total, found: 0, missingSeries: [], error: null };
  publish(p);
  const cache = seriesCache();
  try {
    for (const t of targets) {
      if (stopRequested) break;
      let seriesId = cache[String(t.cvId)];
      if (seriesId === undefined) {
        seriesId = await findSeriesByCv(account, t.cvId);
        rememberSeries(t.cvId, seriesId);
      }
      if (seriesId == null) {
        p = { ...p, done: p.done + t.issues.length, missingSeries: [...p.missingSeries, t.seriesName] };
        publish(p);
        continue;
      }
      const ids = await listIssues(account, seriesId);
      for (const issue of t.issues) {
        if (stopRequested) break;
        const id = ids[issue.key];
        if (id) {
          try {
            const credits = await fetchCredits(account, id);
            record(issue.hash, credits);
            p = { ...p, found: p.found + 1 };
          } catch (err) {
            // One issue Metron can't give (gone since the list was made) doesn't end the run.
            if (!(err instanceof MetronError) || err.status !== 404) throw err;
          }
        }
        p = { ...p, done: p.done + 1 };
        publish(p);
      }
    }
  } catch (err) {
    p = { ...p, error: (err as Error).message };
  }
  p = { ...p, running: false };
  publish(p);
  return p;
}
