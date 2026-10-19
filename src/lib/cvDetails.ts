/**
 * Looks up issue details on ComicVine (what an issue is about, who's in it,
 * which storylines it's part of), one at a time and politely: a moment
 * between lookups, and under ComicVine's limit of about 200 issue lookups an
 * hour. An open issue card goes first; bulk runs (a series, or every matched
 * issue) fill in behind it and pause when the hour's budget is spent.
 */
import { fetchIssueDetail } from './comicvine';
import type { CvIssueDetail } from './types';

/** Bulk runs stop here; a few lookups are kept back for the cards you open. */
const BULK_BUDGET = 180;
const CARD_BUDGET = 196;
const WINDOW = 60 * 60 * 1000;
const GAP_MS = 1100;
const STAMPS_KEY = 'longbox.cvIssueLookups';

export interface DetailsConfig {
  key(): string | undefined;
  has(issueId: number): boolean;
  record(detail: CvIssueDetail): void;
}

export interface LookupProgress {
  running: boolean;
  done: number;
  total: number;
  failed: number;
  /** When a bulk run waits for ComicVine's hourly budget, when it carries on. */
  pausedUntil: number | null;
  /** Why the run stopped early. */
  error: string | null;
}

export class LookupLimitError extends Error {
  until: number;
  constructor(until: number) {
    super(`ComicVine allows about 200 issue lookups an hour, and this hour’s are used up. Try again after ${new Date(until).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}.`);
    this.until = until;
  }
}

type Waiter = { resolve: (d: CvIssueDetail | null) => void; reject: (e: Error) => void };
type Job = { id: number; card: boolean; seq: number };

let config: DetailsConfig | null = null;
const queue: Job[] = [];
const waiters = new Map<number, Waiter[]>();
let seq = 0;
let pumping = false;
let lastAt = 0;
let stopRequested = false;
let progress: LookupProgress | null = null;
const listeners = new Set<(p: LookupProgress | null) => void>();
let memoryStamps: number[] = [];

export function configureDetails(c: DetailsConfig) {
  config = c;
}

function loadStamps(): number[] {
  const now = Date.now();
  let list = memoryStamps;
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(STAMPS_KEY) ?? 'null') as unknown;
    if (Array.isArray(raw)) list = raw.filter((t): t is number => typeof t === 'number');
  } catch {
    /* private mode: the in-memory list counts instead */
  }
  return list.filter((t) => now - t < WINDOW).sort((a, b) => a - b);
}

function saveStamps(list: number[]) {
  memoryStamps = list;
  try {
    globalThis.localStorage?.setItem(STAMPS_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

/** How many issue lookups this device has made in the last hour, and when the oldest falls out. */
export function lookupBudget(): { used: number; freesAt: number | null } {
  const list = loadStamps();
  return { used: list.length, freesAt: list.length ? list[0] + WINDOW : null };
}

function emit() {
  for (const fn of listeners) fn(progress);
}

function setProgress(patch: Partial<LookupProgress> | null) {
  progress = patch === null ? null : { ...(progress ?? { running: false, done: 0, total: 0, failed: 0, pausedUntil: null, error: null }), ...patch };
  emit();
}

export function lookupProgress(): LookupProgress | null {
  return progress;
}

export function subscribeLookups(fn: (p: LookupProgress | null) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function settle(id: number, detail: CvIssueDetail | null, err?: Error) {
  const list = waiters.get(id);
  waiters.delete(id);
  for (const w of list ?? []) (err ? w.reject(err) : w.resolve(detail));
}

function enqueue(id: number, card: boolean) {
  const at = queue.findIndex((j) => j.id === id);
  if (at >= 0) {
    if (card) queue[at].card = true;
    return;
  }
  queue.push({ id, card, seq: ++seq });
}

/**
 * One issue's details, for its card. Resolves to null without a ComicVine
 * key; rejects with LookupLimitError when the hour's lookups are used up.
 */
export function lookUpIssue(issueId: number): Promise<CvIssueDetail | null> {
  if (!config?.key()) return Promise.resolve(null);
  const budget = lookupBudget();
  if (budget.used >= CARD_BUDGET && budget.freesAt) return Promise.reject(new LookupLimitError(budget.freesAt));
  return new Promise((resolve, reject) => {
    waiters.set(issueId, [...(waiters.get(issueId) ?? []), { resolve, reject }]);
    enqueue(issueId, true);
    void pump();
  });
}

/** Look up many issues in the background (skips the ones already looked up). */
export function lookUpIssues(issueIds: number[]): number {
  const todo = [...new Set(issueIds)].filter((id) => !config?.has(id) && !queue.some((j) => j.id === id));
  if (!todo.length) return 0;
  stopRequested = false;
  const base = progress?.running ? progress : { running: true, done: 0, total: 0, failed: 0, pausedUntil: null, error: null };
  for (const id of todo) enqueue(id, false);
  setProgress({ ...base, running: true, total: base.total + todo.length, error: null });
  void pump();
  return todo.length;
}

/** Stop a bulk run (cards already waiting still load). */
export function stopLookups() {
  stopRequested = true;
  for (let i = queue.length - 1; i >= 0; i--) if (!queue[i].card) queue.splice(i, 1);
  if (progress) setProgress({ running: false, pausedUntil: null });
}

export function clearLookupProgress() {
  if (!progress?.running) setProgress(null);
}

function take(): Job | undefined {
  if (!queue.length) return undefined;
  let best = 0;
  for (let i = 1; i < queue.length; i++) {
    const a = queue[i];
    const b = queue[best];
    if ((a.card && !b.card) || (a.card === b.card && a.seq < b.seq)) best = i;
  }
  return queue.splice(best, 1)[0];
}

function sleep(ms: number, interruptible: boolean): Promise<void> {
  return new Promise((resolve) => {
    const end = Date.now() + ms;
    const tick = () => {
      if ((interruptible && stopRequested) || Date.now() >= end) resolve();
      else setTimeout(tick, Math.min(500, end - Date.now()));
    };
    tick();
  });
}

function statusOf(err: unknown): number | undefined {
  return (err as { status?: number })?.status;
}

/** The lookup never reached ComicVine (offline): it didn't use any of the hour's budget. */
function unstamp(at: number) {
  const list = loadStamps();
  const i = list.indexOf(at);
  if (i >= 0) list.splice(i, 1);
  saveStamps(list);
}

async function pump(): Promise<void> {
  if (pumping) return;
  pumping = true;
  try {
    for (let job = take(); job; job = take()) {
      if (config?.has(job.id)) {
        settle(job.id, null);
        continue;
      }
      const key = config?.key();
      if (!key) {
        settle(job.id, null);
        continue;
      }
      // Wait out the hour's budget (bulk only; cards were checked when asked).
      let budget = lookupBudget();
      while (!job.card && budget.used >= BULK_BUDGET && budget.freesAt && !stopRequested) {
        setProgress({ pausedUntil: budget.freesAt + 1000 });
        await sleep(budget.freesAt + 1000 - Date.now(), true);
        budget = lookupBudget();
      }
      if (!job.card && stopRequested) continue;
      if (progress?.pausedUntil) setProgress({ pausedUntil: null });
      const wait = lastAt + GAP_MS - Date.now();
      if (wait > 0) await sleep(wait, false);
      lastAt = Date.now();
      saveStamps([...loadStamps(), lastAt]);
      try {
        const detail = await fetchIssueDetail(key, job.id);
        // Looked up for a key that's no longer in use (another Dropbox account connected meanwhile).
        if (config?.key() !== key) {
          settle(job.id, null);
          continue;
        }
        config?.record(detail);
        settle(job.id, detail);
        if (!job.card && progress?.running) setProgress({ done: progress.done + 1 });
      } catch (err) {
        const e = err as Error;
        if ((err as { network?: boolean }).network) unstamp(lastAt);
        if (statusOf(err) === 429) {
          // ComicVine says the hour is up: count it as spent so bulk runs pause.
          const now = Date.now();
          saveStamps([...loadStamps(), ...Array.from({ length: CARD_BUDGET }, () => now)]);
          settle(job.id, null, new LookupLimitError(now + WINDOW));
          if (!job.card) enqueue(job.id, false);
          continue;
        }
        settle(job.id, null, e);
        if (!job.card && progress?.running) {
          setProgress({ done: progress.done + 1, failed: progress.failed + 1 });
          if (statusOf(err) === 401 || statusOf(err) === 400) {
            stopLookups();
            setProgress({ error: e.message });
          }
        }
      }
    }
  } finally {
    pumping = false;
    if (progress?.running && !queue.some((j) => !j.card)) setProgress({ running: false, pausedUntil: null });
  }
}
