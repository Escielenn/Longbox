import { useMemo } from 'react';
import { IssueTile } from '../components/IssueTile';
import { SeriesCard } from '../components/SeriesCard';
import { EmptyState, PageHeader } from '../components/Shell';
import { plural } from '../lib/format';
import { searchLibrary } from '../lib/search';
import { routeHref } from '../router';
import { useStore } from '../store/store';
import { roleLabel } from './CreatorsView';

export function SearchView({ q }: { q: string }) {
  const library = useStore((s) => s.library);
  const hits = useMemo(() => searchLibrary(library, q), [library, q]);
  const series = hits.series.map((k) => library.seriesByKey.get(k)!).filter(Boolean).slice(0, 24);
  const creators = hits.creators.map((k) => library.creatorsByKey.get(k)!).filter(Boolean).slice(0, 30);
  const comics = hits.comics.map((id) => library.byId.get(id)!).filter(Boolean).slice(0, 60);
  const none = !series.length && !creators.length && !comics.length;

  return (
    <div className="page">
      <PageHeader title={<>Results for “{q}”</>} />
      {none ? (
        <EmptyState title="Nothing found">
          <p>Search matches series titles, story titles, issue numbers, creators, characters and story arcs.</p>
        </EmptyState>
      ) : null}
      {creators.length ? (
        <section aria-label="Creators">
          <div className="section-head">
            <h2>Creators</h2>
          </div>
          <ul className="chip-list">
            {creators.map((c) => (
              <li key={c.key}>
                <a className="chip" href={routeHref({ name: 'creatorDetail', key: c.key })}>
                  <strong>{c.name}</strong>
                  <span className="muted">
                    {c.roles.map(roleLabel).join(', ')}
                    {c.comicIds.length ? `, ${plural(c.comicIds.length, 'issue')}` : ''}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {series.length ? (
        <section aria-label="Series">
          <div className="section-head">
            <h2>Series</h2>
          </div>
          <div className="series-grid">
            {series.map((s) => (
              <SeriesCard key={s.key} series={s} />
            ))}
          </div>
        </section>
      ) : null}
      {comics.length ? (
        <section aria-label="Issues">
          <div className="section-head">
            <h2>Issues</h2>
            {hits.comics.length > comics.length ? <span className="muted">Showing {comics.length} of {hits.comics.length}</span> : null}
          </div>
          <div className="issue-grid">
            {comics.map((c) => (
              <div className="issue-cell" key={c.id}>
                <IssueTile comic={c} showSeries />
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
