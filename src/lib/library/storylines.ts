/** Storylines: ComicVine story arcs and StoryArc tags, mapped onto your series, in reading order. */
import { cvImageUrl } from '../comicvine';
import { issueKey } from '../gaps';
import type { Comic, ComicEntry, Series, Storyline, StorylineEntry, StorylineGap } from '../library';
import { applyOrder } from '../lists';
import { naturalCompare } from '../naturalSort';
import { normalizeIssueNumber, seriesKey } from '../parseFilename';
import type { CvArc, CvArcIssue, StorylineOrder } from '../types';
import { comicDate, compareComics, creatorKey, mostCommon, sortableName, startYear, yearOf } from './shared';

/** The key of an entry in a storyline or reading list. */
export function entryKey(e: StorylineEntry): string {
  return e.kind === 'comic' ? e.key : e.id;
}

/**
 * The next issue of yours after this one in a storyline or reading list, and
 * the ones you don't have in between. Null when this issue isn't in it.
 */
export function nextInStoryline(st: { entries: StorylineEntry[] }, comicId: string): { next: Comic | null; skipped: StorylineGap[] } | null {
  const at = st.entries.findIndex((e) => e.kind === 'comic' && e.comic.id === comicId);
  if (at < 0) return null;
  const skipped: StorylineGap[] = [];
  for (let i = at + 1; i < st.entries.length; i++) {
    const e = st.entries[i];
    if (e.kind === 'comic') return { next: e.comic, skipped };
    skipped.push(e);
  }
  return { next: null, skipped };
}

/** "Excalibur No. 52" for a storyline issue you don't have. */
export function gapLabel(g: StorylineGap): string {
  return [g.seriesName || 'Unknown series', g.number ? `No. ${g.number}` : null].filter(Boolean).join(' ');
}

/** An issue to find in your library: a storyline's from ComicVine, or a reading list's. */
export type IssueToFind = CvArcIssue & { startYear?: number | null };

export type Locator = (issue: IssueToFind) => { comic: Comic | null; series: Series | null };

/** Finds issues in your library by ComicVine id, or by series name, start year and number. */
export function makeLocator(series: Series[], seriesByKey: Map<string, Series>): Locator {
  const byCvIssue = new Map<number, Comic>();
  const byVolumeIssue = new Map<string, Comic>();
  const byVolume = new Map<number, Series>();
  const byName = new Map<string, Series[]>();
  for (const s of series) {
    if (s.cvId) byVolume.set(s.cvId, s);
    if (s.format !== 'collected') {
      const nk = seriesKey(s.name);
      byName.set(nk, [...(byName.get(nk) ?? []), s]);
    }
    for (const c of s.comics) {
      if (c.cvIssueId) byCvIssue.set(c.cvIssueId, c);
      if (s.cvId && c.number != null) byVolumeIssue.set(`${s.cvId}|${issueKey(c.number, c.numberValue)}`, c);
    }
  }

  /** Your comic for the issue, or at least the series it would be in. */
  return (issue) => {
    const direct = issue.id ? byCvIssue.get(issue.id) : undefined;
    if (direct) return { comic: direct, series: seriesByKey.get(direct.seriesKey) ?? null };
    if (!issue.number) return { comic: null, series: issue.volumeId ? (byVolume.get(issue.volumeId) ?? null) : null };
    const n = normalizeIssueNumber(issue.number);
    const ik = n ? issueKey(n.number, n.value) : issue.number.toUpperCase();
    if (issue.volumeId) {
      const viaCv = byVolumeIssue.get(`${issue.volumeId}|${ik}`);
      if (viaCv) return { comic: viaCv, series: seriesByKey.get(viaCv.seriesKey) ?? null };
      const matched = byVolume.get(issue.volumeId);
      if (matched) return { comic: null, series: matched };
    }
    if (!issue.volumeName) return { comic: null, series: null };
    // A series of yours by the same name that isn't matched to another ComicVine series:
    // the one that started most recently before this issue came out.
    const year = yearOf(issue.coverDate);
    let candidates = (byName.get(seriesKey(issue.volumeName)) ?? []).filter((s) => !s.cvId || s.cvId === issue.volumeId);
    // A reading list may say when the series started: that settles which of several it is.
    if (issue.startYear && candidates.length > 1) {
      const same = candidates.filter((s) => {
        const y = startYear(s);
        return y != null && Math.abs(y - issue.startYear!) <= 1;
      });
      if (same.length) candidates = same;
    }
    if (year && candidates.length > 1) {
      const dated = candidates.filter((s) => {
        const y = startYear(s);
        return y != null && y <= year + 1;
      });
      if (dated.length) {
        const latest = Math.max(...dated.map((s) => startYear(s)!));
        candidates = dated.filter((s) => startYear(s) === latest);
      }
    }
    for (const s of candidates) {
      const c = s.comics.find((x) => x.number != null && issueKey(x.number, x.numberValue) === ik);
      if (c && (!year || !c.year || Math.abs(c.year - year) <= 2)) return { comic: c, series: s };
    }
    return { comic: null, series: candidates.length === 1 ? candidates[0] : null };
  };
}

/**
 * Storylines across series: ComicVine story arcs you added (every issue, in
 * reading order, with the ones you don't have), arcs that ComicVine's issue
 * details put your comics in, and StoryArc tags in your files. A storyline
 * you put in your own order keeps it.
 */
export function buildStorylines(comics: Comic[], locate: Locator, arcs: Record<string, CvArc>, orders: Record<string, StorylineOrder>): Storyline[] {

  const out: Storyline[] = [];
  const finish = (s: Omit<Storyline, 'owned' | 'read' | 'years' | 'seriesKeys' | 'seriesCount' | 'ordered'>): Storyline => {
    const yours = s.entries.filter((e): e is ComicEntry => e.kind === 'comic');
    const years = [
      ...yours.map((e) => e.comic.year).filter((y): y is number => y != null),
      ...s.entries.map((e) => (e.kind === 'missing' ? yearOf(e.coverDate) : null)).filter((y): y is number => y != null),
    ];
    const seriesKeys = [...new Set(s.entries.map((e) => (e.kind === 'comic' ? e.comic.seriesKey : e.seriesKey)).filter((k): k is string => !!k))];
    const runs = new Set(
      s.entries.map((e) => (e.kind === 'comic' ? `k:${e.comic.seriesKey}` : e.seriesKey ? `k:${e.seriesKey}` : `n:${seriesKey(e.seriesName)}`)),
    );
    return {
      ...s,
      seriesCount: runs.size,
      owned: yours.length,
      read: yours.filter((e) => e.comic.status === 'read').length,
      years: years.length ? [Math.min(...years), Math.max(...years)] : null,
      seriesKeys,
      ordered: false,
    };
  };

  // Your comics that ComicVine's issue details put in each arc.
  const detailArcs = new Map<number, { name: string; comics: Comic[] }>();
  for (const c of comics) {
    for (const a of c.cvDetail?.arcs ?? []) {
      const e = detailArcs.get(a.id) ?? { name: a.name, comics: [] as Comic[] };
      e.comics.push(c);
      detailArcs.set(a.id, e);
    }
  }
  const byDate = (a: Comic, b: Comic) =>
    (a.cvDetail?.coverDate ?? comicDate(a)).localeCompare(b.cvDetail?.coverDate ?? comicDate(b)) || naturalCompare(a.seriesName, b.seriesName) || compareComics(a, b);

  // 1. Storylines fetched from ComicVine.
  for (const arc of Object.values(arcs)) {
    if (!arc || arc.hidden) continue;
    const entries: StorylineEntry[] = [];
    const used = new Set<string>();
    for (const issue of arc.issues) {
      const { comic, series: s } = locate(issue);
      if (comic) {
        if (!used.has(comic.id)) entries.push({ kind: 'comic', comic, key: `cv${issue.id}` });
        used.add(comic.id);
      } else {
        entries.push({
          kind: 'missing',
          id: `cv${issue.id}`,
          seriesName: issue.volumeName ?? s?.name ?? '',
          number: issue.number ?? null,
          seriesKey: s?.key ?? null,
          coverDate: issue.coverDate ?? null,
          image: issue.image ? cvImageUrl(issue.image) : null,
          title: issue.name ?? null,
        });
      }
    }
    for (const c of (detailArcs.get(arc.id)?.comics ?? []).sort(byDate)) {
      if (!used.has(c.id)) entries.push({ kind: 'comic', comic: c, key: `f:${c.id}` });
      used.add(c.id);
    }
    out.push(
      finish({
        key: `cv-${arc.id}`,
        name: arc.name,
        cvId: arc.id,
        publisher: arc.publisher,
        deck: arc.deck,
        description: arc.description || null,
        url: arc.url,
        image: arc.image ? cvImageUrl(arc.image) : null,
        complete: true,
        entries,
        total: arc.issues.length,
        sources: ['comicvine'],
      }),
    );
  }

  // 2. Arcs ComicVine names in your issues' details, not fetched whole yet.
  for (const [id, e] of detailArcs) {
    if (arcs[String(id)]) continue;
    out.push(
      finish({
        key: `cv-${id}`,
        name: e.name,
        cvId: id,
        publisher: null,
        deck: null,
        description: null,
        url: null,
        image: null,
        complete: false,
        entries: e.comics.sort(byDate).map((comic) => ({ kind: 'comic', comic, key: `f:${comic.id}` })),
        total: null,
        sources: ['comicvine'],
      }),
    );
  }

  // 3. StoryArc tags in your files. Comics already in a ComicVine storyline of the same name stay there.
  const tagged = new Map<string, { names: Map<string, number>; items: Array<{ comic: Comic; part: number | null }> }>();
  for (const c of comics) {
    (c.info?.storyArc ?? []).forEach((name, at) => {
      const k = creatorKey(name);
      if (!k) return;
      const e = tagged.get(k) ?? { names: new Map<string, number>(), items: [] as Array<{ comic: Comic; part: number | null }> };
      e.names.set(name, (e.names.get(name) ?? 0) + 1);
      const part = parseFloat(c.info?.storyArcNumber?.[at] ?? '');
      e.items.push({ comic: c, part: Number.isFinite(part) ? part : null });
      tagged.set(k, e);
    });
  }
  for (const [k, e] of tagged) {
    const inCv = new Set(
      out.filter((s) => s.cvId && creatorKey(s.name) === k).flatMap((s) => s.entries.flatMap((x) => (x.kind === 'comic' ? [x.comic.id] : []))),
    );
    const rest = e.items.filter((x) => !inCv.has(x.comic.id));
    if (!rest.length) continue;
    rest.sort((a, b) => (a.part ?? Infinity) - (b.part ?? Infinity) || comicDate(a.comic).localeCompare(comicDate(b.comic)) || naturalCompare(a.comic.seriesName, b.comic.seriesName) || compareComics(a.comic, b.comic));
    out.push(
      finish({
        key: `tag-${k}`,
        name: [...e.names.entries()].sort((a, b) => b[1] - a[1])[0][0],
        cvId: null,
        publisher: mostCommon(rest.map((x) => x.comic.publisher)),
        deck: null,
        description: null,
        url: null,
        image: null,
        complete: false,
        entries: rest.map((x) => ({ kind: 'comic', comic: x.comic, key: `f:${x.comic.id}` })),
        total: null,
        sources: ['tags'],
      }),
    );
  }

  // A comic is keyed by its file until the whole storyline is fetched, then by its ComicVine issue:
  // an order saved either way still applies.
  const aliases = (e: StorylineEntry) => (e.kind === 'comic' ? [e.key, `f:${e.comic.id}`, ...(e.comic.cvIssueId ? [`cv${e.comic.cvIssueId}`] : [])] : [e.id]);
  for (const s of out) {
    const keys = orders[s.key]?.keys;
    const known = new Set(keys);
    if (keys?.length && s.entries.some((e) => aliases(e).some((k) => known.has(k)))) {
      s.entries = applyOrder(s.entries, keys, aliases);
      s.ordered = true;
    }
    for (const e of s.entries) if (e.kind === 'comic') e.comic.storylines.push({ key: s.key, name: s.name });
  }
  return out.sort((a, b) => naturalCompare(sortableName(a.name), sortableName(b.name)) || (a.years?.[0] ?? 0) - (b.years?.[0] ?? 0));
}
