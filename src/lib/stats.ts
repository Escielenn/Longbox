/**
 * Reading stats (F9): what you've read, worked out from the reading records
 * every device keeps, and the day-by-day log Longbox keeps from 1.6 on
 * (SyncedState.days). Issues marked read from a menu are counted apart, so
 * ticking off a back catalog doesn't look like a month of reading.
 */
import type { CharacterEntry, Comic, CreatorEntry } from './library';
import { dayStamp } from './saveFile';
import type { DayCount, ReadingRecord } from './types';

export type Days = Record<string, Record<string, DayCount>>;

/** All time, or one year. */
export type StatsRange = 'all' | number;

export interface Ranked {
  key: string;
  name: string;
  /** Issues read. */
  count: number;
}

export interface MonthCount {
  /** YYYY-MM */
  key: string;
  year: number;
  /** 1 to 12 */
  month: number;
  issues: number;
  pages: number;
}

export interface DayPoint {
  /** YYYY-MM-DD */
  key: string;
  issues: number;
  pages: number;
}

export interface Finish {
  comic: Comic;
  at: number;
}

export interface ReadingStats {
  range: StatsRange;
  /** Years with reading in them, newest first. */
  years: number[];
  /** Issues finished in the reader. */
  issues: number;
  /** Pages read: from the day-by-day log, and whole issues finished before it began. */
  pages: number;
  /** Of those, the pages of issues finished before the log began. */
  pagesBeforeLog: number;
  /** Series those issues are from. */
  series: number;
  /** Days with any reading. */
  daysRead: number;
  /** Issues marked read from a menu, which the rest leaves out. */
  marked: number;
  /** In days. The current streak counts today, or yesterday when today has no reading yet. */
  streak: { current: number; longest: number };
  /** All time: the last 12 months. A year: January to December. */
  months: MonthCount[];
  /** The last 30 days: for all time and this year, when there's reading in them. */
  recent: DayPoint[] | null;
  /** The log's first day. */
  logSince: string | null;
  busiestMonth: MonthCount | null;
  first: Finish | null;
  last: Finish | null;
  /** Your best-rated issue among those read, the most recently read of equals. */
  favorite: Finish | null;
  topSeries: Ranked[];
  topCreators: Ranked[];
  topCharacters: Ranked[];
}

export interface StatsInput {
  comics: Comic[];
  days?: Days;
  creators: CreatorEntry[];
  characters: CharacterEntry[];
  now?: number;
}

const TOP = 5;

/** A local date, YYYY-MM-DD, as a Date at its midnight. */
function dateOf(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function shiftDay(key: string, by: number): string {
  const d = dateOf(key);
  d.setDate(d.getDate() + by);
  return dayStamp(d.getTime());
}

function monthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * Whether a read issue was marked read from a menu rather than finished in the
 * reader. 1.6 says so; before it, an issue never opened in the reader, or one
 * marked read along with others at the same moment, was marked.
 */
export function wasMarked(rec: ReadingRecord, sharedReadAt: ReadonlySet<number>): boolean {
  if (rec.marked) return true;
  return rec.openedAt == null || (rec.readAt != null && sharedReadAt.has(rec.readAt));
}

/** Moments more than one issue was marked read at once. */
function bulkMarks(comics: Comic[]): Set<number> {
  const seen = new Set<number>();
  const shared = new Set<number>();
  for (const c of comics) {
    const at = c.reading?.read ? c.reading.readAt : undefined;
    if (at == null) continue;
    if (seen.has(at)) shared.add(at);
    else seen.add(at);
  }
  return shared;
}

function dayTotal(devices: Record<string, DayCount> | undefined): DayCount {
  let pages = 0;
  let finished = 0;
  for (const c of Object.values(devices ?? {})) {
    pages += c.pages ?? 0;
    finished += c.finished ?? 0;
  }
  return { pages, finished };
}

function inRange(key: string, range: StatsRange): boolean {
  return range === 'all' || key.startsWith(`${range}-`);
}

function rank(counts: Map<string, { name: string; count: number }>): Ranked[] {
  return [...counts.entries()]
    .map(([key, v]) => ({ key, name: v.name, count: v.count }))
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, TOP);
}

/** The longest run of consecutive days among these (sorted) days. */
function longestRun(sorted: string[]): number {
  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of sorted) {
    run = prev != null && shiftDay(prev, 1) === d ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return best;
}

export function readingStats(input: StatsInput, range: StatsRange = 'all'): ReadingStats {
  const now = input.now ?? Date.now();
  const today = dayStamp(now);
  const days = input.days ?? {};
  const shared = bulkMarks(input.comics);

  // Issues finished in the reader, with when; and those marked read instead.
  const finishes: Finish[] = [];
  const marked: Comic[] = [];
  for (const c of input.comics) {
    const rec = c.reading;
    if (!rec?.read) continue;
    if (wasMarked(rec, shared)) marked.push(c);
    else if (rec.readAt != null) finishes.push({ comic: c, at: rec.readAt });
  }
  finishes.sort((a, b) => a.at - b.at);

  const logDays = Object.keys(days)
    .filter((d) => {
      const t = dayTotal(days[d]);
      return t.pages > 0 || t.finished > 0;
    })
    .sort();
  const logSince = logDays[0] ?? null;

  // Pages by day: the log's, and before it began, each issue finished counts in whole.
  const pagesByDay = new Map<string, number>();
  for (const d of logDays) pagesByDay.set(d, dayTotal(days[d]).pages);
  const issuesByDay = new Map<string, number>();
  const beforeLog = new Map<string, number>();
  for (const f of finishes) {
    const d = dayStamp(f.at);
    issuesByDay.set(d, (issuesByDay.get(d) ?? 0) + 1);
    if (logSince == null || d < logSince) {
      const n = f.comic.pages ?? f.comic.reading?.pages ?? 0;
      pagesByDay.set(d, (pagesByDay.get(d) ?? 0) + n);
      beforeLog.set(d, (beforeLog.get(d) ?? 0) + n);
    }
  }

  // Days with any reading: the log's, days issues were finished, and days issues were last opened.
  const reading = new Set<string>([...logDays, ...issuesByDay.keys()]);
  for (const c of input.comics) if (c.reading?.openedAt != null) reading.add(dayStamp(c.reading.openedAt));
  const readingDays = [...reading].sort();

  let current = 0;
  for (let d = reading.has(today) ? today : shiftDay(today, -1); reading.has(d); d = shiftDay(d, -1)) current++;

  const years = [...new Set(readingDays.map((d) => Number(d.slice(0, 4))))].sort((a, b) => b - a);

  const shown = finishes.filter((f) => inRange(dayStamp(f.at), range));
  const shownDays = readingDays.filter((d) => inRange(d, range));
  let pages = 0;
  for (const [d, n] of pagesByDay) if (inRange(d, range)) pages += n;
  let pagesBeforeLog = 0;
  for (const [d, n] of beforeLog) if (inRange(d, range)) pagesBeforeLog += n;

  // By month: every month there's reading in, for the busiest; the months shown for the chart.
  const byMonth = new Map<string, MonthCount>();
  const month = (key: string): MonthCount => {
    let m = byMonth.get(key);
    if (!m) {
      const [y, mo] = key.split('-').map(Number);
      m = { key, year: y, month: mo, issues: 0, pages: 0 };
      byMonth.set(key, m);
    }
    return m;
  };
  for (const [d, n] of issuesByDay) month(d.slice(0, 7)).issues += n;
  for (const [d, n] of pagesByDay) month(d.slice(0, 7)).pages += n;
  const at = new Date(now);
  const months: MonthCount[] = [];
  if (range === 'all') {
    for (let i = 11; i >= 0; i--) {
      const d = new Date(at.getFullYear(), at.getMonth() - i, 1);
      const key = monthKey(d.getFullYear(), d.getMonth() + 1);
      months.push(byMonth.get(key) ?? { key, year: d.getFullYear(), month: d.getMonth() + 1, issues: 0, pages: 0 });
    }
  } else {
    for (let m = 1; m <= 12; m++) {
      const key = monthKey(range, m);
      months.push(byMonth.get(key) ?? { key, year: range, month: m, issues: 0, pages: 0 });
    }
  }
  let busiestMonth: MonthCount | null = null;
  for (const m of [...byMonth.values()].sort((a, b) => a.key.localeCompare(b.key))) {
    if (range !== 'all' && m.year !== range) continue;
    if (m.issues > 0 && (!busiestMonth || m.issues >= busiestMonth.issues)) busiestMonth = m;
  }

  let recent: DayPoint[] | null = null;
  if (range === 'all' || range === at.getFullYear()) {
    const points: DayPoint[] = [];
    for (let i = 29; i >= 0; i--) {
      const key = shiftDay(today, -i);
      points.push({ key, issues: issuesByDay.get(key) ?? 0, pages: pagesByDay.get(key) ?? 0 });
    }
    if (points.some((p) => p.pages || p.issues)) recent = points;
  }

  const ids = new Set(shown.map((f) => f.comic.id));
  const series = new Map<string, { name: string; count: number }>();
  for (const f of shown) {
    const s = series.get(f.comic.seriesKey) ?? { name: f.comic.seriesName, count: 0 };
    s.count++;
    series.set(f.comic.seriesKey, s);
  }
  const creators = new Map<string, { name: string; count: number }>();
  for (const c of input.creators) {
    let n = 0;
    for (const id of c.comicIds) if (ids.has(id)) n++;
    if (n) creators.set(c.key, { name: c.name, count: n });
  }
  const characters = new Map<string, { name: string; count: number }>();
  for (const c of input.characters) {
    if (c.team) continue;
    let n = 0;
    for (const id of c.comicIds) if (ids.has(id)) n++;
    if (n) characters.set(c.key, { name: c.name, count: n });
  }

  let favorite: Finish | null = null;
  for (const f of shown) {
    const r = f.comic.rating ?? 0;
    if (r > 0 && (!favorite || r >= (favorite.comic.rating ?? 0))) favorite = f;
  }

  return {
    range,
    years,
    issues: shown.length,
    pages,
    pagesBeforeLog,
    series: series.size,
    daysRead: shownDays.length,
    marked: range === 'all' ? marked.length : marked.filter((c) => c.reading?.readAt != null && inRange(dayStamp(c.reading.readAt), range)).length,
    streak: { current, longest: longestRun(shownDays) },
    months,
    recent,
    logSince,
    busiestMonth,
    first: shown[0] ?? null,
    last: shown[shown.length - 1] ?? null,
    favorite,
    topSeries: rank(series),
    topCreators: rank(creators),
    topCharacters: rank(characters),
  };
}
