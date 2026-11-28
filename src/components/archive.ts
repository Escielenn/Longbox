/**
 * Archiving: hiding series and issues you don't want from everything but the
 * Archived page. Nothing changes in Dropbox; the choice syncs like any other
 * correction, and Restore (or Undo) brings them back.
 */
import { plural, seriesTitle } from '../lib/format';
import type { Comic, Series } from '../lib/library';
import { navigate, parseHash } from '../router';
import { useStore } from '../store/store';
import { toast } from './Toast';

/** Archive whole series (or restore them), saying so with an Undo. */
export function archiveSeries(series: Series[], archived = true) {
  if (!series.length) return;
  const { setSeriesOverrides } = useStore.getState();
  const keys = series.map((s) => s.key);
  setSeriesOverrides(keys, { archived: archived || undefined });
  const what = series.length === 1 ? seriesTitle(series[0]) : `${series.length.toLocaleString()} series`;
  if (archived) {
    // Leave a series page whose series was just archived.
    const here = parseHash(window.location.hash).route;
    if (here.name === 'seriesDetail' && keys.includes(here.key)) navigate({ name: 'series' }, true);
  }
  toast(archived ? `Archived ${what}. The files stay in Dropbox.` : `Restored ${what}`, 'info', {
    label: 'Undo',
    run: () => {
      setSeriesOverrides(keys, { archived: archived ? undefined : true });
      toast(archived ? 'Archiving undone' : 'Restoring undone');
    },
  });
}

/** Archive single issues (or restore them), saying so with an Undo. */
export function archiveComics(comics: Comic[], archived = true) {
  if (!comics.length) return;
  const { library: before, patchComicOverrides, restoreComicOverrides } = useStore.getState();
  const ids = comics.map((c) => c.id);
  const snapshot = patchComicOverrides(ids, { archived: archived || undefined });
  if (archived) {
    // Leave a series page that has no issues left.
    const here = parseHash(window.location.hash).route;
    const shown = here.name === 'seriesDetail' ? before.seriesByKey.get(here.key) : undefined;
    if (shown && !shown.override?.archived && shown.comics.every((c) => ids.includes(c.id))) navigate({ name: 'series' }, true);
  }
  const what = comics.length === 1 ? comics[0].label : plural(comics.length, 'issue');
  const files = comics.length === 1 ? 'file stays' : 'files stay';
  toast(archived ? `Archived ${what}. The ${files} in Dropbox.` : `Restored ${what}`, 'info', {
    label: 'Undo',
    run: () => {
      restoreComicOverrides(snapshot);
      toast(archived ? 'Archiving undone' : 'Restoring undone');
    },
  });
}
