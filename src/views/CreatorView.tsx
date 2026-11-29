import { useMemo } from 'react';
import { IssueTile } from '../components/IssueTile';
import { SeriesCard } from '../components/SeriesCard';
import { EmptyState } from '../components/Shell';
import { SubjectNotes } from '../components/SubjectNotes';
import { Icon } from '../components/Icon';
import { CREATOR_ROLES, ROLE_LABELS } from '../lib/comicInfo';
import { compareComics, creatorKey, type Comic } from '../lib/library';
import { plural, seriesTitle } from '../lib/format';
import { naturalCompare } from '../lib/naturalSort';
import { routeHref } from '../router';
import { useStore } from '../store/store';
import { roleLabel } from './CreatorsView';

export function CreatorView({ creator }: { creator: string }) {
  const library = useStore((s) => s.library);
  const entry = library.creatorsByKey.get(creator);

  const bySeries = useMemo(() => {
    if (!entry) return [];
    const groups = new Map<string, Comic[]>();
    for (const id of entry.comicIds) {
      const c = library.byId.get(id);
      if (!c) continue;
      groups.set(c.seriesKey, [...(groups.get(c.seriesKey) ?? []), c]);
    }
    return [...groups.entries()]
      .map(([key, comics]) => ({ series: library.seriesByKey.get(key)!, comics: comics.sort(compareComics) }))
      .filter((g) => g.series)
      .sort((a, b) => naturalCompare(a.series.name, b.series.name));
  }, [entry, library]);

  const seriesOnly = useMemo(() => {
    if (!entry) return [];
    const withIssues = new Set(bySeries.map((g) => g.series.key));
    return entry.seriesKeys.filter((k) => !withIssues.has(k)).map((k) => library.seriesByKey.get(k)!).filter(Boolean);
  }, [entry, bySeries, library]);

  if (!entry) {
    return (
      <div className="page">
        <EmptyState title="No one by that name in your collection">
          <a className="button" href="#/creators">
            All creators
          </a>
        </EmptyState>
      </div>
    );
  }

  const roleCounts = CREATOR_ROLES.map((r) => ({
    role: r,
    n: entry.comicIds.filter((id) => library.byId.get(id)?.creators[r]?.some((n) => creatorKey(n) === entry.key)).length,
  })).filter((x) => x.n > 0);
  const read = entry.comicIds.filter((id) => library.byId.get(id)?.status === 'read').length;

  return (
    <div className="page">
      <a className="back-link" href="#/creators">
        <Icon name="left" size={18} />
        Creators
      </a>
      <header className="creator-head">
        <h1 className="page-title">{entry.name}</h1>
        <p className="creator-facts">
          {roleCounts.length
            ? roleCounts.map((x) => (
                <span key={x.role}>
                  {ROLE_LABELS[x.role]} on {plural(x.n, 'issue')}
                </span>
              ))
            : entry.roles.map((r) => <span key={r}>{roleLabel(r)}</span>)}
          {entry.comicIds.length ? <span>{read.toLocaleString()} read</span> : null}
        </p>
      </header>
      {bySeries.map(({ series, comics }) => (
        <section key={series.key} className="creator-series" aria-label={seriesTitle(series)}>
          <div className="section-head">
            <h2>
              <a href={routeHref({ name: 'seriesDetail', key: series.key })}>{seriesTitle(series)}</a>
            </h2>
            <span className="muted">
              {comics.length} of {series.comics.length} owned
            </span>
          </div>
          <div className="shelf-row">
            {comics.map((c) => (
              <IssueTile key={c.id} comic={c} />
            ))}
          </div>
        </section>
      ))}
      {seriesOnly.length ? (
        <section aria-label="Series credits from ComicVine">
          <div className="section-head">
            <h2>Series credits from ComicVine</h2>
          </div>
          <div className="series-grid">
            {seriesOnly.map((s) => (
              <SeriesCard key={s.key} series={s} />
            ))}
          </div>
        </section>
      ) : null}
      <SubjectNotes subject={{ kind: 'creator', key: entry.key, name: entry.name }} />
    </div>
  );
}
