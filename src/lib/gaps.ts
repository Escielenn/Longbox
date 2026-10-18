/**
 * Works out which issues of a run are missing.
 *
 * A run can come from three places, in priority order:
 *  1. Ranges the user typed for the series ("1-58, 500-700")
 *  2. The real issue list from ComicVine, when the series is matched
 *  3. Automatic: #1 (or the first issue owned) through the highest issue owned,
 *     extended to the series total when ComicInfo or "(of N)" names one.
 */

import { normalizeIssueNumber } from './parseFilename';

export type IssueStatus = 'read' | 'reading' | 'unread';
/** 'print': not in the digital collection, but you own the printed issue. */
export type CellStatus = IssueStatus | 'missing' | 'print';

export interface OwnedIssue {
  number: string;
  value: number | null;
  status: IssueStatus;
}

export interface RunOptions {
  ranges?: string | null;
  knownIssues?: string[] | null;
  count?: number | null;
  startFrom: 'one' | 'first-owned';
  /** Issue keys you own in print. */
  printed?: ReadonlySet<string> | null;
}

export interface RunCell {
  key: string;
  label: string;
  value: number;
  status: CellStatus;
}

export interface RunResult {
  source: 'auto' | 'ranges' | 'comicvine' | 'none';
  cells: RunCell[];
  expectedCount: number;
  ownedInRun: number;
  /** Issues of the run with no digital copy, including ones you own in print. */
  missing: RunCell[];
  /** The missing issues you own in print. */
  printOnly: RunCell[];
  /** The missing issues you don't have in any form. */
  wanted: RunCell[];
  /** Owned issues that sit outside the tracked run: #0, #½, point-ones, specials. */
  extras: string[];
  complete: boolean;
}

const STATUS_RANK: Record<IssueStatus, number> = { read: 3, reading: 2, unread: 1 };
const MAX_RUN = 5000;

/** Canonical comparison key: whole numbers compare by value so "1A" and "001" both satisfy #1. */
export function issueKey(number: string, value: number | null): string {
  if (value != null && Number.isFinite(value) && Number.isInteger(value)) return String(value);
  return number.toUpperCase();
}

export function parseRanges(input: string): Array<[number, number]> | null {
  const parts = input
    .replace(/\s*(?:-|–|—|\.\.|\bto\b|\bthrough\b|\bthru\b)\s*/gi, '-')
    .split(/[,;\s]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length) return null;
  const ranges: Array<[number, number]> = [];
  for (const part of parts) {
    const m = part.match(/^#?(\d+)(?:-#?(\d+))?$/);
    if (!m) return null;
    const a = parseInt(m[1], 10);
    const b = m[2] != null ? parseInt(m[2], 10) : a;
    ranges.push(a <= b ? [a, b] : [b, a]);
  }
  return ranges;
}

export function formatRanges(values: number[]): string {
  return compressRuns(values)
    .map(([a, b]) => (a === b ? `#${a}` : `#${a}–${b}`))
    .join(', ');
}

export function compressRuns(values: number[]): Array<[number, number]> {
  const sorted = [...new Set(values)].sort((a, b) => a - b);
  const out: Array<[number, number]> = [];
  for (const v of sorted) {
    const last = out[out.length - 1];
    if (last && Number.isInteger(v) && Number.isInteger(last[1]) && v === last[1] + 1) last[1] = v;
    else out.push([v, v]);
  }
  return out;
}

/** "#3, #7–12, #15" from a list of missing cells. Non-integers are listed on their own. */
export function describeMissing(missing: RunCell[], limit = Infinity): string {
  const ints = missing.filter((c) => Number.isInteger(c.value) && c.label === String(c.value)).map((c) => c.value);
  const others = missing.filter((c) => !(Number.isInteger(c.value) && c.label === String(c.value)));
  const runs = compressRuns(ints).map(([a, b]) => ({ at: a, text: a === b ? `#${a}` : `#${a}–${b}` }));
  const all = [...runs, ...others.map((c) => ({ at: c.value, text: `#${c.label}` }))].sort((x, y) => x.at - y.at);
  const shown = all.slice(0, limit).map((r) => r.text);
  if (all.length > limit) shown.push(`and ${all.length - limit} more`);
  return shown.join(', ');
}

export function computeRun(owned: OwnedIssue[], options: RunOptions): RunResult {
  const byKey = new Map<string, OwnedIssue>();
  for (const o of owned) {
    const k = issueKey(o.number, o.value);
    const prev = byKey.get(k);
    if (!prev || STATUS_RANK[o.status] > STATUS_RANK[prev.status]) byKey.set(k, o);
  }

  let expected: Array<{ key: string; label: string; value: number }> = [];
  let source: RunResult['source'] = 'auto';

  const ranges = options.ranges ? parseRanges(options.ranges) : null;
  if (ranges && ranges.length) {
    source = 'ranges';
    for (const [a, b] of ranges) {
      for (let v = a; v <= b && expected.length < MAX_RUN; v++) expected.push({ key: String(v), label: String(v), value: v });
    }
  } else if (options.knownIssues && options.knownIssues.length) {
    source = 'comicvine';
    for (const raw of options.knownIssues) {
      const n = normalizeIssueNumber(raw);
      if (n) {
        expected.push({ key: issueKey(n.number, n.value), label: n.number, value: n.value });
      } else {
        const approx = parseIssueValue(raw);
        expected.push({ key: raw.toUpperCase(), label: raw, value: approx == null ? Number.MAX_SAFE_INTEGER : approx + 0.001 });
      }
    }
  } else {
    const ints = [...byKey.values()]
      .map((o) => o.value)
      .filter((v): v is number => v != null && Number.isInteger(v) && v > 0);
    if (!ints.length) {
      return {
        source: 'none',
        cells: [],
        expectedCount: 0,
        ownedInRun: 0,
        missing: [],
        printOnly: [],
        wanted: [],
        extras: [...byKey.values()].map((o) => o.number),
        complete: false,
      };
    }
    // Print copies you've noted stretch the run too: owning #60 in print means the series reaches #60.
    const printedInts = [...(options.printed ?? [])].map(Number).filter((v) => Number.isInteger(v) && v > 0 && v <= MAX_RUN * 4);
    const first = Math.min(...ints, ...printedInts);
    const start = options.startFrom === 'one' ? 1 : first;
    const end = Math.max(Math.max(...ints, ...printedInts), options.count && options.count > 0 ? options.count : 0);
    for (let v = start; v <= end && expected.length < MAX_RUN; v++) expected.push({ key: String(v), label: String(v), value: v });
  }

  // De-duplicate and order the expected run.
  const seen = new Set<string>();
  expected = expected
    .filter((e) => (seen.has(e.key) ? false : (seen.add(e.key), true)))
    .sort((a, b) => a.value - b.value);

  const cells: RunCell[] = expected.map((e) => {
    const o = byKey.get(e.key);
    return { key: e.key, label: e.label, value: e.value, status: o ? o.status : options.printed?.has(e.key) ? 'print' : 'missing' };
  });
  const missing = cells.filter((c) => c.status === 'missing' || c.status === 'print');
  const extras = [...byKey.entries()]
    .filter(([k]) => !seen.has(k))
    .map(([, o]) => o)
    .sort((a, b) => (a.value ?? 0) - (b.value ?? 0))
    .map((o) => o.number);

  return {
    source,
    cells,
    expectedCount: cells.length,
    ownedInRun: cells.length - missing.length,
    missing,
    printOnly: missing.filter((c) => c.status === 'print'),
    wanted: missing.filter((c) => c.status === 'missing'),
    extras,
    complete: cells.length > 0 && missing.length === 0,
  };
}

function parseIssueValue(raw: string): number | null {
  if (raw === '½' || raw === '1/2') return 0.5;
  const m = raw.match(/^(-?\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : null;
}
