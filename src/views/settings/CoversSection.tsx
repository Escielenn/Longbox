/** Settings, Covers: finding missing covers, and the files that can't give one. */
import { Icon } from '../../components/Icon';
import { toast } from '../../components/Toast';
import { bulkProgress, countCovers, findMissingCovers, forgetCovers, stopFindingCovers, subscribeBulk, type BulkProgress } from '../../lib/covers';
import { plural } from '../../lib/format';
import { clearCovers } from '../../lib/storage';
import { useStore } from '../../store/store';
import { Section } from './common';
import { useEffect, useState } from 'react';

export const PROBLEMS_SHOWN = 40;

export function CoversSection() {
  const files = useStore((s) => s.files);
  const shareCovers = useStore((s) => s.local.shareCovers);
  const setLocal = useStore((s) => s.setLocal);
  const [counts, setCounts] = useState<{ have: number; total: number } | null>(null);
  const [progress, setProgress] = useState<BulkProgress | null>(() => bulkProgress());
  const [cleared, setCleared] = useState(0);

  // Progress shows once a second at most (and at once when the run ends): a run over thousands of
  // comics would otherwise redraw this section, and recount covers, for every cover made.
  useEffect(() => {
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let latest: BulkProgress | null = null;
    const flush = () => {
      timer = null;
      last = Date.now();
      setProgress(latest);
    };
    const unsubscribe = subscribeBulk((p) => {
      latest = p;
      if (!p?.running) {
        if (timer) clearTimeout(timer);
        flush();
      } else if (Date.now() - last >= 1000) flush();
      else if (!timer) timer = setTimeout(flush, 1000 - (Date.now() - last));
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, []);
  useEffect(() => {
    let live = true;
    void countCovers(files).then((c) => live && setCounts(c));
    return () => {
      live = false;
    };
  }, [files, progress?.done, progress?.running, cleared]);

  const running = !!progress?.running;
  const missing = counts ? counts.total - counts.have : 0;
  const problems = progress?.problems ?? [];

  return (
    <Section title="Covers" description="A comic’s cover is its first page. Covers are made as you browse and kept on this device.">
      <p>
        {counts
          ? counts.total === 0
            ? 'No comics yet.'
            : missing
              ? `${counts.have.toLocaleString()} of ${plural(counts.total, 'comic')} have covers on this device.`
              : `All ${plural(counts.total, 'comic')} have covers on this device.`
          : 'Counting covers'}
      </p>
      {running && progress ? (
        <div className="cover-run" role="status">
          <div className="meter" role="progressbar" aria-label="Covers made" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
            <span style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }} />
          </div>
          <p className="muted">
            Making covers: {progress.done.toLocaleString()} of {progress.total.toLocaleString()}. You can leave this page; it carries on.
          </p>
          <div className="button-row">
            <button type="button" className="button" onClick={stopFindingCovers}>
              Stop
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="button-row">
            <button type="button" className="button" disabled={!missing} onClick={() => void findMissingCovers(files)}>
              <Icon name="sync" size={18} /> Find missing covers
            </button>
            <button
              type="button"
              className="button"
              onClick={async () => {
                await clearCovers();
                forgetCovers();
                setCleared((n) => n + 1);
                toast('Cover thumbnails cleared. They’ll reload as you browse.');
              }}
            >
              Clear covers
            </button>
          </div>
          {missing && !progress ? (
            <p className="muted">Finds or makes the rest, behind whatever you’re looking at. A few comics need downloading in full; they go one at a time.</p>
          ) : null}
          {progress && progress.total > 0 ? (
            <p className="muted">
              Made {plural(progress.made, 'cover')}
              {problems.length ? `. ${plural(problems.length, 'comic')} couldn’t give one:` : '.'}
            </p>
          ) : null}
        </>
      )}
      {problems.length ? (
        <ul className="cover-problems">
          {problems.slice(0, PROBLEMS_SHOWN).map((p) => (
            <li key={p.hash}>
              <strong title={p.path}>{p.name}</strong>
              <span>{p.reason}</span>
            </li>
          ))}
          {problems.length > PROBLEMS_SHOWN ? <li className="muted">and {plural(problems.length - PROBLEMS_SHOWN, 'more')}</li> : null}
        </ul>
      ) : null}
      <OfficialCovers />
      <label className="check">
        <input type="checkbox" checked={shareCovers} onChange={(e) => setLocal({ shareCovers: e.target.checked })} />
        <span>Save cover thumbnails to Dropbox so other devices skip making them</span>
      </label>
    </Section>
  );
}

/**
 * Official covers across the library: every series matched on ComicVine shows
 * ComicVine's cover for each issue instead of the file's first page (scanner
 * credits, ads, a cover kept after the pages). It's a per-series choice that
 * syncs, so this sets or clears it for all matched series at once, and fetches
 * the covers of any matched series that hasn't had them yet.
 */
function OfficialCovers() {
  const series = useStore((s) => s.library.series);
  const cvKey = useStore((s) => s.state.settings.comicvineKey);
  const setSeriesOverrides = useStore((s) => s.setSeriesOverrides);
  const loadCvCovers = useStore((s) => s.loadCvCovers);
  const [fetching, setFetching] = useState<{ done: number; total: number } | null>(null);

  const matched = series.filter((s) => s.cv);
  const on = matched.filter((s) => s.override?.officialCovers);
  if (!matched.length) {
    return (
      <div className="official-covers">
        <h3>Official covers</h3>
        <p className="muted">Match series on ComicVine to show their official covers in place of each file’s first page.</p>
      </div>
    );
  }

  async function useOfficial() {
    setSeriesOverrides(
      matched.map((s) => s.key),
      { officialCovers: true },
    );
    const need = cvKey ? [...new Set(matched.filter((s) => !s.cv!.covers).map((s) => s.cv!.id))] : [];
    if (!need.length) {
      toast(`${plural(matched.length, 'series', 'series')} now show official covers, on all your devices`);
      return;
    }
    setFetching({ done: 0, total: need.length });
    let failed = 0;
    for (const [at, id] of need.entries()) {
      try {
        await loadCvCovers(id);
      } catch (err) {
        failed++;
        // The hour's limit is spent: the rest load as each series is opened.
        if ((err as { status?: number }).status === 429) break;
      }
      setFetching({ done: at + 1, total: need.length });
    }
    setFetching(null);
    toast(
      failed
        ? `Official covers are on. ${plural(failed, 'series', 'series')} couldn’t fetch covers yet; they’ll try again when opened.`
        : `${plural(matched.length, 'series', 'series')} now show official covers, on all your devices`,
    );
  }

  return (
    <div className="official-covers">
      <h3>Official covers</h3>
      <p>
        {on.length === matched.length
          ? `All ${plural(matched.length, 'matched series', 'matched series')} show ComicVine’s official covers.`
          : on.length
            ? `${on.length.toLocaleString()} of ${plural(matched.length, 'matched series', 'matched series')} show ComicVine’s official covers.`
            : `Your ${plural(matched.length, 'matched series', 'matched series')} show each file’s first page as the cover.`}
      </p>
      <p className="muted">
        Official covers replace first pages that are scanner credits, ads or the wrong page, and look the same on every device. A cover you chose for an issue stays.
        Without a connection, each file’s own cover shows instead.
      </p>
      {fetching ? (
        <p className="muted" role="status">
          Fetching covers from ComicVine: {fetching.done} of {plural(fetching.total, 'series', 'series')}
        </p>
      ) : (
        <div className="button-row">
          {on.length < matched.length ? (
            <button type="button" className="button" onClick={() => void useOfficial()}>
              <Icon name="image" size={18} /> Use official covers everywhere
            </button>
          ) : null}
          {on.length ? (
            <button
              type="button"
              className="button"
              onClick={() => {
                setSeriesOverrides(
                  on.map((s) => s.key),
                  { officialCovers: undefined },
                );
                toast('Back to each file’s first page as its cover');
              }}
            >
              Use first pages again
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
