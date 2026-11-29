import { useMemo } from 'react';
import { Icon } from '../components/Icon';
import { IssueTile } from '../components/IssueTile';
import { SeriesCard } from '../components/SeriesCard';
import { EmptyState } from '../components/Shell';
import { SubjectNotes } from '../components/SubjectNotes';
import { plural, seriesTitle } from '../lib/format';
import { compareComics, type Comic } from '../lib/library';
import { naturalCompare } from '../lib/naturalSort';
import { routeHref } from '../router';
import { useStore } from '../store/store';

export function CharacterView({ characterKey }: { characterKey: string }) {
  const library = useStore((s) => s.library);
  const entry = library.charactersByKey.get(characterKey);

  const bySeries = useMemo(() => {
    if (!entry) return [];
    const groups = new Map<string, Comic[]>();
    for (const id of entry.comicIds) {
      const c = library.byId.get(id);
      if (c) groups.set(c.seriesKey, [...(groups.get(c.seriesKey) ?? []), c]);
    }
    return [...groups.entries()]
      .map(([key, comics]) => ({ series: library.seriesByKey.get(key)!, comics: comics.sort(compareComics) }))
      .filter((g) => g.series)
      .sort((a, b) => b.comics.length - a.comics.length || naturalCompare(a.series.name, b.series.name));
  }, [entry, library]);

  const counts = useMemo(() => new Map((entry?.series ?? []).map((s) => [s.key, s.count])), [entry]);
  const seriesOnly = useMemo(() => {
    if (!entry) return [];
    const withIssues = new Set(bySeries.map((g) => g.series.key));
    return entry.series.filter((s) => !withIssues.has(s.key)).map((s) => ({ series: library.seriesByKey.get(s.key)!, count: s.count })).filter((x) => x.series);
  }, [entry, bySeries, library]);

  const back = (
    <a className="back-link" href="#/characters">
      <Icon name="left" size={18} />
      Characters
    </a>
  );

  if (!entry) {
    return (
      <div className="page">
        {back}
        <EmptyState title="No one by that name in your collection">
          <a className="button" href="#/characters">
            All characters
          </a>
        </EmptyState>
      </div>
    );
  }

  const read = entry.comicIds.filter((id) => library.byId.get(id)?.status === 'read').length;
  const storylines = library.storylines.filter((st) => st.entries.some((e) => e.kind === 'comic' && entry.comicIds.includes(e.comic.id)));

  return (
    <div className="page">
      {back}
      <header className="creator-head">
        <h1 className="page-title">{entry.name}</h1>
        <p className="creator-facts">
          {entry.team ? <span>Team</span> : null}
          {entry.comicIds.length ? <span>In {plural(entry.comicIds.length, 'issue')} of yours</span> : null}
          {entry.comicIds.length ? <span>{read.toLocaleString()} read</span> : null}
          {entry.series.length ? <span>In {plural(entry.series.length, 'matched series', 'matched series')} per ComicVine</span> : null}
        </p>
      </header>
      <SubjectNotes subject={{ kind: 'character', key: entry.key, name: entry.name }} writable />
      {storylines.length ? (
        <section aria-label="Storylines">
          <div className="section-head">
            <h2>Storylines</h2>
          </div>
          <ul className="chip-list">
            {storylines.map((st) => (
              <li key={st.key}>
                <a className="chip" href={routeHref({ name: 'storylineDetail', key: st.key })}>
                  <strong>{st.name}</strong>
                  <span className="muted">{plural(st.owned, 'issue')} of yours</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {bySeries.map(({ series, comics }) => (
        <section key={series.key} className="creator-series" aria-label={seriesTitle(series)}>
          <div className="section-head">
            <h2>
              <a href={routeHref({ name: 'seriesDetail', key: series.key })}>{seriesTitle(series)}</a>
            </h2>
            <span className="muted">
              {plural(comics.length, 'issue')} of yours
              {counts.get(series.key) ? `, in ${plural(counts.get(series.key)!, 'issue')} of the run per ComicVine` : ''}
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
        <section aria-label="Series ComicVine lists them in">
          <div className="section-head">
            <h2>Series ComicVine lists them in</h2>
            <span className="muted">Look up a series’ issues on ComicVine (from its menu) to see which of yours they’re in.</span>
          </div>
          <div className="series-grid">
            {seriesOnly.map(({ series, count }) => (
              <div key={series.key} className="character-series">
                <SeriesCard series={series} />
                <p className="muted">In {plural(count, 'issue')} of the run</p>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
