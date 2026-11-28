/**
 * Moving comics between series: the shared helpers behind "Move to series",
 * dropping one series card on another, and merging duplicates.
 */
import { plural, seriesTitle } from '../lib/format';
import type { Comic, Series } from '../lib/library';
import { seriesKey as nameKey } from '../lib/parseFilename';
import { navigate, parseHash } from '../router';
import { useStore } from '../store/store';
import { toast } from './Toast';

/** How alike two series names are, by shared words (0 to about 1.25). */
export function nameSimilarity(a: string, b: string): number {
  const A = new Set(nameKey(a).split(' ').filter(Boolean));
  const B = new Set(nameKey(b).split(' ').filter(Boolean));
  if (!A.size || !B.size) return 0;
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  const ka = nameKey(a);
  const kb = nameKey(b);
  return shared / (A.size + B.size - shared) + (ka.includes(kb) || kb.includes(ka) ? 0.25 : 0);
}

/** Every typed word starts some word of the name: "unc x" finds "Uncanny X-Men". */
export function matchesSeriesQuery(name: string, query: string): boolean {
  const words = nameKey(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const target = nameKey(name).split(' ');
  return words.every((w) => target.some((t) => t.startsWith(w)));
}

/**
 * Move comics under a series (an existing one, or a new one by name), say so
 * with an Undo, and follow them if the series on screen was emptied.
 */
export function moveComicsWithUndo(comics: Comic[], target: Series | { name: string }) {
  // Merging picked series into one of them: that one's own issues stay as they are.
  if ('key' in target) comics = comics.filter((c) => c.seriesKey !== target.key);
  if (!comics.length) return;
  const { library: before, moveComics, restoreComicOverrides } = useStore.getState();
  const ids = comics.map((c) => c.id);
  const snapshot = moveComics(ids, 'key' in target ? { key: target.key, name: target.name } : { name: target.name });
  const here = parseHash(window.location.hash).route;
  if (here.name === 'seriesDetail') {
    const shown = before.seriesByKey.get(here.key);
    const dest = useStore.getState().library.byId.get(ids[0])?.seriesKey;
    if (shown && dest && dest !== here.key && shown.comics.every((c) => ids.includes(c.id))) navigate({ name: 'seriesDetail', key: dest }, true);
  }
  const what = comics.length === 1 ? comics[0].label : plural(comics.length, 'issue');
  toast(`Moved ${what} to ${'key' in target ? seriesTitle(target) : target.name}`, 'info', {
    label: 'Undo',
    run: () => {
      restoreComicOverrides(snapshot);
      toast('Move undone');
    },
  });
}

