/** Reading lists, each issue found in your library or shown as missing, and list items made from your comics. */
import { issueKey } from '../gaps';
import type { Comic, ComicEntry, ReadingListView, Series, StorylineEntry } from '../library';
import { itemFromComic, sortItems, type NewListItem } from '../lists';
import { naturalCompare } from '../naturalSort';
import { normalizeIssueNumber } from '../parseFilename';
import type { ReadingList, ReadingListItem } from '../types';
import { startYear, yearOf } from './shared';
import type { Locator } from './storylines';

/** When a series started, for telling apart series with the same name. */
export function seriesStartYear(s: Series): number | null {
  return startYear(s);
}

/** Reading list items for a run of entries: a storyline saved as a list, say. */
export function listItemsFrom(entries: StorylineEntry[], seriesByKey: Map<string, Series>): NewListItem[] {
  return entries.map((e) => {
    if (e.kind === 'comic') {
      const s = seriesByKey.get(e.comic.seriesKey);
      return itemFromComic({ ...e.comic, seriesStart: s ? startYear(s) : null, cvSeriesId: s?.cvId ?? null });
    }
    const s = e.seriesKey ? seriesByKey.get(e.seriesKey) : undefined;
    const cv = /^cv(\d+)$/.exec(e.id);
    return {
      series: e.seriesName,
      number: e.number,
      volume: s ? startYear(s) : null,
      year: yearOf(e.coverDate),
      cvIssueId: cv ? parseInt(cv[1], 10) : null,
      cvSeriesId: s?.cvId ?? null,
    };
  });
}

/** Reading list items for some of your comics. */
export function listItemsForComics(comics: Comic[], seriesByKey: Map<string, Series>): NewListItem[] {
  return listItemsFrom(
    comics.map((comic) => ({ kind: 'comic', comic, key: comic.id })),
    seriesByKey,
  );
}

/** Your reading lists, each issue found in your library or shown as missing. */
export function buildLists(lists: Record<string, ReadingList>, locate: Locator, byId: Map<string, Comic>): ReadingListView[] {
  const out: ReadingListView[] = [];
  const listEntry = (item: ReadingListItem): StorylineEntry => {
    const mine = item.f ? byId.get(item.f) : undefined;
    const found = mine
      ? { comic: mine, series: null }
      : locate({
          id: item.cvIssueId ?? 0,
          volumeId: item.cvSeriesId ?? undefined,
          volumeName: item.series,
          number: item.number ?? undefined,
          coverDate: item.year ? String(item.year) : null,
          startYear: item.volume ?? null,
        });
    if (found.comic) return { kind: 'comic', comic: found.comic, key: item.id };
    return {
      kind: 'missing',
      id: item.id,
      seriesName: found.series?.name ?? item.series,
      number: item.number,
      seriesKey: found.series?.key ?? null,
      coverDate: item.year ? String(item.year) : null,
      image: (() => {
        const n = item.number ? normalizeIssueNumber(item.number) : null;
        return n && found.series?.cvCovers ? (found.series.cvCovers[issueKey(n.number, n.value)] ?? null) : null;
      })(),
      title: null,
    };
  };
  for (const [id, list] of Object.entries(lists)) {
    if (!list || list.deleted) continue;
    const entries: StorylineEntry[] = [];
    // Each comic once, where the list first has it: reading on from it must go forward.
    const placed = new Set<string>();
    for (const item of sortItems(list.items)) {
      const entry = listEntry(item);
      if (entry.kind === 'comic') {
        if (placed.has(entry.comic.id)) continue;
        placed.add(entry.comic.id);
      }
      entries.push(entry);
    }
    const yours = entries.filter((e): e is ComicEntry => e.kind === 'comic');
    out.push({
      id,
      name: list.name,
      source: list.source ?? null,
      entries,
      owned: yours.length,
      read: yours.filter((e) => e.comic.status === 'read').length,
      createdAt: list.createdAt,
      updatedAt: list.updatedAt,
    });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt || naturalCompare(a.name, b.name));
}
