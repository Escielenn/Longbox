/**
 * Match series on ComicVine in bulk: the ones whose files' tags already say
 * which ComicVine series they are, then a proposed match for each of the
 * rest, with the sure ones accepted in one go. ComicVine allows about 200
 * lookups an hour of each kind, so the work goes in batches.
 */
import { useMemo, useRef, useState } from 'react';
import { Cover } from '../components/Cover';
import { Icon } from '../components/Icon';
import { MatchDialog } from '../components/MatchDialog';
import { EmptyState, PageHeader } from '../components/Shell';
import { toast } from '../components/Toast';
import { BudgetSpentError, fetchVolumeCounted, proposeMatches, taggedUnmatched, type Proposal } from '../lib/autoMatch';
import { fetchVolume, searchVolumes } from '../lib/comicvine';
import { issueLabel, plural } from '../lib/format';
import { seriesStartYear, type Series } from '../lib/library';
import { naturalCompare } from '../lib/naturalSort';
import { routeHref } from '../router';
import { useStore } from '../store/store';

const BATCH = 20;
const GAP_MS = 1100;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Found = Proposal[] | { error: string };

function seriesFacts(s: Series): string {
  const start = seriesStartYear(s);
  return [start ? String(start) : null, s.publisher, plural(s.comics.length, 'issue')].filter(Boolean).join(' · ');
}

export function MatchSeriesView() {
  const key = useStore((s) => s.state.settings.comicvineKey);
  const allSeries = useStore((s) => s.library.series);
  const matchSeries = useStore((s) => s.matchSeries);
  const matchTagged = useStore((s) => s.matchTagged);
  const [found, setFound] = useState<Record<string, Found>>({});
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState<{ what: string; done: number; total: number } | null>(null);
  const [picking, setPicking] = useState<Series | null>(null);
  const [showAll, setShowAll] = useState(false);
  const stop = useRef(false);

  const unmatched = useMemo(
    () => allSeries.filter((s) => !s.cvId && !skipped.has(s.key)).sort((a, b) => b.comics.length - a.comics.length || naturalCompare(a.name, b.name)),
    [allSeries, skipped],
  );
  const tagged = useMemo(() => taggedUnmatched(allSeries), [allSeries]);
  const sure = unmatched.filter((s) => {
    const f = found[s.key];
    return Array.isArray(f) && f[0]?.confident;
  });
  const shown = showAll ? unmatched : unmatched.slice(0, 60);

  const limitReached = (err: unknown) => {
    if (err instanceof BudgetSpentError) {
      toast(err.message, 'error');
      return true;
    }
    return false;
  };

  const matchFromTags = async () => {
    stop.current = false;
    setBusy({ what: 'Matching from the files’ tags', done: 0, total: tagged.length });
    const r = await matchTagged({ stop: () => stop.current, onStep: (done, total) => setBusy({ what: 'Matching from the files’ tags', done, total }) });
    setBusy(null);
    toast(
      [
        r.matched.length ? `Matched ${plural(r.matched.length, 'series', 'series')}` : 'No series matched',
        r.failed ? `${r.failed} couldn’t be placed` : null,
        r.limitedUntil ? `ComicVine’s hourly limit stopped it; carry on after ${new Date(r.limitedUntil).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : null,
      ]
        .filter(Boolean)
        .join('. ') + '.',
    );
  };

  const findMatches = async () => {
    if (!key) return;
    const todo = unmatched.filter((s) => !found[s.key]).slice(0, BATCH);
    stop.current = false;
    for (let i = 0; i < todo.length && !stop.current; i++) {
      setBusy({ what: 'Looking for matches', done: i, total: todo.length });
      const s = todo[i];
      try {
        const proposals = await proposeMatches(s, (q) => searchVolumes(key, q));
        setFound((f) => ({ ...f, [s.key]: proposals }));
      } catch (err) {
        if (limitReached(err)) break;
        setFound((f) => ({ ...f, [s.key]: { error: (err as Error).message } }));
      }
      if (i < todo.length - 1) await pause(GAP_MS);
    }
    setBusy(null);
  };

  const accept = async (list: Series[]) => {
    if (!key) return;
    stop.current = false;
    let done = 0;
    for (const s of list) {
      if (stop.current) break;
      const f = found[s.key];
      const best = Array.isArray(f) ? f[0] : undefined;
      if (!best) continue;
      setBusy({ what: 'Matching', done, total: list.length });
      try {
        const cached = useStore.getState().meta.cv[String(best.candidate.id)];
        const vol = cached ?? (await fetchVolumeCounted(() => fetchVolume(key, best.candidate.id)));
        matchSeries(s.key, vol);
        done++;
        if (!cached && list.length > 1) await pause(GAP_MS);
      } catch (err) {
        if (limitReached(err)) break;
        toast(`${s.name}: ${(err as Error).message}`, 'error');
      }
    }
    setBusy(null);
    if (list.length > 1) toast(`Matched ${plural(done, 'series', 'series')}`);
  };

  if (!key) {
    return (
      <div className="page">
        <PageHeader title="Match series on ComicVine" />
        <EmptyState title="Matching needs a ComicVine key">
          <p>Get a free API key at comicvine.gamespot.com/api and add it under Settings, ComicVine.</p>
          <a className="button" href="#/settings">
            Open settings
          </a>
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="page page-match">
      <a className="back-link" href="#/series">
        <Icon name="left" size={18} />
        Series
      </a>
      <PageHeader title="Match series on ComicVine" />
      <p className="lede">
        A matched series knows every issue in its run (so gaps are exact, #0 and point issues included), who made it, its cast and storylines, and the
        covers of issues you don’t have. {plural(unmatched.length, 'series', 'series')} aren’t matched yet.
      </p>

      {busy ? (
        <div className="notice match-busy" role="status">
          <span>
            {busy.what}: {busy.done} of {busy.total}
          </span>
          <button type="button" className="button button-small" onClick={() => (stop.current = true)}>
            Stop
          </button>
        </div>
      ) : null}

      {tagged.length ? (
        <section className="match-tags" aria-labelledby="match-tags-title">
          <div className="section-head">
            <h2 id="match-tags-title">From your files’ tags</h2>
          </div>
          <p>
            {plural(tagged.length, 'series', 'series')} {tagged.length === 1 ? 'has' : 'have'} files tagged by ComicTagger or Mylar, which name the
            ComicVine issue. Longbox matches these on its own as it reads the tags; this does the rest now.
          </p>
          <button type="button" className="button button-primary" onClick={() => void matchFromTags()} disabled={!!busy}>
            Match {plural(tagged.length, 'series', 'series')} from their tags
          </button>
        </section>
      ) : null}

      <section aria-labelledby="match-rest-title">
        <div className="section-head">
          <h2 id="match-rest-title">Suggested matches</h2>
          <span className="section-tools">
            {sure.length ? (
              <button type="button" className="button button-primary button-small" onClick={() => void accept(sure)} disabled={!!busy}>
                <Icon name="check" size={16} />
                Use the {plural(sure.length, 'sure match', 'sure matches')}
              </button>
            ) : null}
            {unmatched.some((s) => !found[s.key]) ? (
              <button type="button" className="button button-small" onClick={() => void findMatches()} disabled={!!busy}>
                <Icon name="search" size={16} />
                Find matches for the next {Math.min(BATCH, unmatched.filter((s) => !found[s.key]).length)}
              </button>
            ) : null}
          </span>
        </div>
        <p className="muted">
          Longbox searches ComicVine for each series and weighs the name, the year it started and the number of issues. “Sure” means one result fits on all
          three; check the others before you use them.
        </p>
        {unmatched.length ? (
          <ul className="match-rows">
            {shown.map((s) => {
              const f = found[s.key];
              const best = Array.isArray(f) ? f[0] : undefined;
              return (
                <li key={s.key} className="match-row">
                  <a className="match-series" href={routeHref({ name: 'seriesDetail', key: s.key })}>
                    <span className="match-thumb" aria-hidden="true">
                      <Cover file={s.cover.file} title={s.name} number={issueLabel(s.cover)} fallback={s.cover.cvCover} prefer={s.cover.preferCvCover} />
                    </span>
                    <span className="match-text">
                      <strong>{s.name}</strong>
                      <span className="muted">{seriesFacts(s)}</span>
                    </span>
                  </a>
                  <div className="match-proposal">
                    {best ? (
                      <>
                        {best.candidate.image ? <img src={best.candidate.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="match-noimg" />}
                        <span className="match-text">
                          <strong>{best.candidate.name}</strong>
                          <span className="muted">
                            {[best.candidate.startYear, best.candidate.publisher, plural(best.candidate.count, 'issue')].filter(Boolean).join(' · ')}
                          </span>
                          <span className={best.confident ? 'match-sure' : 'match-doubt'}>{best.confident ? 'Sure' : best.doubt}</span>
                        </span>
                      </>
                    ) : f && !Array.isArray(f) ? (
                      <span className="field-error">{f.error}</span>
                    ) : Array.isArray(f) ? (
                      <span className="muted">Nothing on ComicVine by this name.</span>
                    ) : (
                      <span className="muted">Not looked for yet.</span>
                    )}
                  </div>
                  <div className="match-actions">
                    {best ? (
                      <button type="button" className="button button-small" onClick={() => void accept([s])} disabled={!!busy}>
                        Use this
                      </button>
                    ) : null}
                    <button type="button" className="button button-small button-quiet" onClick={() => setPicking(s)} disabled={!!busy}>
                      {best ? 'Others' : 'Search'}
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Skip ${s.name} for now`}
                      onClick={() => setSkipped((prev) => new Set(prev).add(s.key))}
                    >
                      <Icon name="close" size={18} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState title="Every series is matched" />
        )}
        {!showAll && unmatched.length > shown.length ? (
          <button type="button" className="button" onClick={() => setShowAll(true)}>
            Show all {unmatched.length.toLocaleString()}
          </button>
        ) : null}
      </section>
      {picking ? <MatchDialog series={picking} onClose={() => setPicking(null)} /> : null}
    </div>
  );
}
