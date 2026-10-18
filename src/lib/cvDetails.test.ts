import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CvIssueDetail } from './types';

const fetchIssueDetail = vi.fn<(key: string, id: number) => Promise<CvIssueDetail>>();
vi.mock('./comicvine', () => ({ fetchIssueDetail: (key: string, id: number) => fetchIssueDetail(key, id) }));

const detail = (id: number): CvIssueDetail => ({
  id,
  volumeId: 1,
  number: String(id),
  name: null,
  deck: null,
  description: '',
  coverDate: null,
  characters: [],
  teams: [],
  arcs: [],
  url: null,
  fetchedAt: 1,
});

async function load() {
  vi.resetModules();
  const mod = await import('./cvDetails');
  const have = new Map<number, CvIssueDetail>();
  mod.configureDetails({ key: () => 'k'.repeat(40), has: (id) => have.has(id), record: (d) => have.set(d.id, d) });
  return { ...mod, have };
}

beforeEach(() => {
  vi.useFakeTimers();
  fetchIssueDetail.mockReset();
  fetchIssueDetail.mockImplementation(async (_k, id) => detail(id));
});

afterEach(() => vi.useRealTimers());

describe('ComicVine issue lookups', () => {
  it('looks up an issue for its card and keeps the details', async () => {
    const { lookUpIssue, have } = await load();
    await expect(lookUpIssue(5)).resolves.toMatchObject({ id: 5 });
    expect(have.has(5)).toBe(true);
    await expect(lookUpIssue(5)).resolves.toBeNull();
    expect(fetchIssueDetail).toHaveBeenCalledTimes(1);
  });

  it('works through a bulk run politely, letting an open card go first', async () => {
    const { lookUpIssues, lookUpIssue, lookupProgress } = await load();
    expect(lookUpIssues([1, 2, 3])).toBe(3);
    const card = lookUpIssue(9);
    await vi.advanceTimersByTimeAsync(10_000);
    await card;
    const order = fetchIssueDetail.mock.calls.map(([, id]) => id);
    expect(order).toEqual([1, 9, 2, 3]);
    expect(lookupProgress()).toMatchObject({ running: false, done: 3, total: 3, failed: 0 });
  });

  it('pauses a bulk run when the hour’s budget is spent, and refuses cards past it', async () => {
    const { lookUpIssues, lookUpIssue, lookupProgress, LookupLimitError } = await load();
    // Spend the hour: a 429 from ComicVine counts as the budget being used up.
    fetchIssueDetail.mockImplementationOnce(async () => {
      throw Object.assign(new Error('hourly limit'), { status: 429 });
    });
    lookUpIssues([1, 2]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(lookupProgress()?.pausedUntil).toBeGreaterThan(Date.now());
    await expect(lookUpIssue(7)).rejects.toBeInstanceOf(LookupLimitError);
    // An hour later it carries on.
    await vi.advanceTimersByTimeAsync(61 * 60 * 1000);
    expect(fetchIssueDetail.mock.calls.map(([, id]) => id)).toEqual([1, 2, 1]);
    expect(lookupProgress()).toMatchObject({ running: false, pausedUntil: null });
  });

  it('stops a bulk run on request', async () => {
    const { lookUpIssues, stopLookups } = await load();
    lookUpIssues([1, 2, 3, 4]);
    await vi.advanceTimersByTimeAsync(10);
    stopLookups();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchIssueDetail.mock.calls.length).toBeLessThanOrEqual(2);
  });
});
