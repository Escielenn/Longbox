/**
 * The 10,000-comic speed check (H4): fails when rebuilding a big library,
 * searching it or comparing it with Dropbox's copy gets much slower. Times
 * are measured against a yardstick, a fixed piece of similar work timed on
 * the same machine, so a slower computer doesn't fail it but a slower
 * Longbox does.
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import { buildLibrary } from './library';
import { mergeMeta, metaHasNews } from './merge';
import { synthInput, synthLibrary, type SynthLibrary } from './testing/synthLibrary';
import type { SyncedMeta } from './types';

const BIG = 10_000;

function time(fn: () => unknown): number {
  const start = performance.now();
  fn();
  return performance.now() - start;
}

function median(runs: number, fn: () => unknown): number {
  const times = Array.from({ length: runs }, () => time(fn)).sort((a, b) => a - b);
  return times[Math.floor(runs / 2)];
}

/** Work like a rebuild's, on the same comics: read the file names, group them into series, count names, sort. */
function yardstick(lib: SynthLibrary): number {
  const series = new Map<string, Array<{ n: number; name: string; words: string[] }>>();
  for (const f of lib.files) {
    const m = /^(.*?) (\d+) \((\d{4})\)/.exec(f.name);
    const key = (m?.[1] ?? f.name).normalize('NFKD').toLowerCase();
    let issues = series.get(key);
    if (!issues) series.set(key, (issues = []));
    const info = lib.meta[f.hash]?.info;
    issues.push({ n: Number(m?.[2] ?? 0), name: f.name, words: [...(info?.characters ?? []), ...(info?.creators?.writer ?? [])].map((w) => w.toLowerCase()) });
  }
  const counts = new Map<string, number>();
  for (const issues of series.values()) for (const c of issues) for (const w of c.words) counts.set(w, (counts.get(w) ?? 0) + 1);
  const sorted = [...series.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  for (const [, issues] of sorted) issues.sort((a, b) => a.n - b.n || a.name.localeCompare(b.name));
  return sorted.length + counts.size;
}

describe('a 10,000-comic library stays quick (H4)', () => {
  const lib = synthLibrary(BIG);
  // Warm up first: the first runs of anything are slow while the engine learns the code.
  buildLibrary(synthInput(lib));
  yardstick(lib);
  const unit = median(7, () => yardstick(lib));
  // Printed after the checks, so the numbers can be followed from run to run.
  const seen: string[] = [`yardstick ${unit.toFixed(0)} ms`];
  afterAll(() => process.stdout.write(`\nSpeed check, ${BIG.toLocaleString('en-US')} comics: ${seen.join('; ')}\n`));

  it('rebuilds in a small multiple of the yardstick', () => {
    const rebuild = median(5, () => buildLibrary(synthInput(lib)));
    seen.push(`rebuild ${rebuild.toFixed(0)} ms (${(rebuild / unit).toFixed(1)}x)`);
    // About 6 when this was written (around 210 ms here), and nearer 17 before 1.5's speed work.
    expect(rebuild / unit).toBeLessThan(15);
  });

  it('takes about twice as long for twice the comics, not four times', () => {
    const half = synthLibrary(BIG / 2);
    buildLibrary(synthInput(half));
    const small = median(5, () => buildLibrary(synthInput(half)));
    const big = median(5, () => buildLibrary(synthInput(lib)));
    seen.push(`half the comics ${small.toFixed(0)} ms (twice as many take ${(big / small).toFixed(1)}x)`);
    expect(big / small).toBeLessThan(3.2);
  });

  it('reuses what it worked out from file names last time', () => {
    const fresh = [0, 1, 2].map(() => synthLibrary(BIG)); // the same comics, as new objects: nothing worked out yet
    const first = fresh.map((f) => time(() => buildLibrary(synthInput(f)))).sort((a, b) => a - b)[1];
    const again = median(5, () => buildLibrary(synthInput(lib)));
    seen.push(`first build ${first.toFixed(0)} ms, again ${again.toFixed(0)} ms`);
    // About 0.55 when this was written.
    expect(again / first).toBeLessThan(0.8);
  });

  it('builds the search index once, then updates it one comic at a time', async () => {
    vi.resetModules();
    const { searchLibrary } = await import('./search');
    const library = buildLibrary(synthInput(lib));
    const full = time(() => searchLibrary(library, 'batman'));
    const added = { ...lib.files[0], id: 'id:new', path: '/Comics/Image/New (2020)/New 001 (2020).cbz', name: 'New 001 (2020).cbz', hash: 'f'.repeat(64) };
    added.pathLower = added.path.toLowerCase();
    const withOneMore = buildLibrary({ ...synthInput(lib), files: [...lib.files, added] });
    const update = time(() => searchLibrary(withOneMore, 'batman'));
    const sameLibrary = time(() => searchLibrary(withOneMore, 'spider'));
    expect(searchLibrary(withOneMore, 'new').comics).toContain('id:new');
    seen.push(`search index ${full.toFixed(0)} ms, one more comic ${update.toFixed(0)} ms, a search ${sameLibrary.toFixed(0)} ms`);
    // About 0.16 and 0.02 when this was written.
    expect(update / full).toBeLessThan(0.4);
    expect(sameLibrary / full).toBeLessThan(0.1);
  });

  it('compares the metadata with Dropbox’s copy quickly when nothing changed', () => {
    const meta: SyncedMeta = { version: 1, comics: lib.meta, cv: {}, cvIssues: {} };
    const remote = structuredClone(meta);
    metaHasNews(meta, remote);
    expect(metaHasNews(meta, remote)).toBe(false);
    const check = median(3, () => metaHasNews(meta, remote));
    const merge = median(3, () => mergeMeta(meta, remote));
    seen.push(`metadata check ${check.toFixed(0)} ms, merge ${merge.toFixed(0)} ms`);
    // About 3 and 0.5 when this was written.
    expect(check / unit).toBeLessThan(8);
    expect(merge / unit).toBeLessThan(4);
  });
});
