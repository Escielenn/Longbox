import { useMemo } from 'react';
import { Cover } from '../components/Cover';
import { Icon } from '../components/Icon';
import { IssueTile } from '../components/IssueTile';
import { EmptyState } from '../components/Shell';
import type { Comic } from '../lib/library';
import { issueLabel, plural } from '../lib/format';
import { openReader, routeHref } from '../router';
import { useStore } from '../store/store';
import { BookmarkCard } from './BookmarksView';

function Shelf({ title, comics, more }: { title: string; comics: Comic[]; more?: { href: string; label: string } }) {
  if (!comics.length) return null;
  return (
    <section className="shelf" aria-label={title}>
      <div className="section-head">
        <h2>{title}</h2>
        {more ? (
          <a className="text-link" href={more.href}>
            {more.label}
          </a>
        ) : null}
      </div>
      <div className="shelf-row">
        {comics.map((c) => (
          <IssueTile key={c.id} comic={c} showSeries />
        ))}
      </div>
    </section>
  );
}

function Feature({ comic, kind }: { comic: Comic; kind: 'continue' | 'next' | 'start' }) {
  const pages = comic.reading?.pages || comic.pages || 0;
  const page = comic.reading?.page ?? 0;
  const pct = Math.round(comic.progress * 100);
  const verb = kind === 'continue' ? 'Continue reading' : kind === 'next' ? 'Read next' : 'Start reading';
  return (
    <section className="feature" aria-label={verb}>
      <button type="button" className="feature-cover" onClick={() => openReader(comic.id)} aria-label={`${verb}: ${comic.label}`}>
        <Cover file={comic.file} title={comic.seriesName} number={issueLabel(comic)} priority={10} fallback={comic.cvCover} />
      </button>
      <div className="feature-body">
        <p className="feature-kicker">{kind === 'continue' ? 'You were reading' : kind === 'next' ? 'Next in your run' : 'Waiting for you'}</p>
        <h1 className="feature-title">
          <a href={routeHref({ name: 'seriesDetail', key: comic.seriesKey })}>{comic.seriesName}</a>
        </h1>
        <p className="feature-issue">
          <span className="feature-num">{issueLabel(comic)}</span>
          {comic.title ? <span className="feature-story">{comic.title}</span> : null}
        </p>
        {kind === 'continue' && pages ? (
          <div className="feature-progress">
            <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Progress">
              <span style={{ width: `${pct}%` }} />
            </div>
            <span>
              Page {page + 1} of {pages}
            </span>
          </div>
        ) : null}
        <button type="button" className="button button-primary button-large" onClick={() => openReader(comic.id)}>
          <Icon name="play" size={18} />
          {verb}
        </button>
      </div>
    </section>
  );
}

export function HomeView() {
  const library = useStore((s) => s.library);
  const scan = useStore((s) => s.scan);
  const roots = useStore((s) => s.state.settings.roots);

  const data = useMemo(() => {
    const inProgress = library.comics
      .filter((c) => c.status === 'reading')
      .sort((a, b) => (b.reading?.openedAt ?? b.reading?.updatedAt ?? 0) - (a.reading?.openedAt ?? a.reading?.updatedAt ?? 0));
    const upNext = library.series
      .filter((s) => s.nextUp && s.nextUp.status === 'unread' && s.readCount > 0)
      .sort((a, b) => b.lastActivity - a.lastActivity)
      .map((s) => s.nextUp!);
    const added = [...library.comics].sort((a, b) => Date.parse(b.file.modified) - Date.parse(a.file.modified)).slice(0, 18);
    const finished = library.comics
      .filter((c) => c.status === 'read' && c.reading?.readAt)
      .sort((a, b) => (b.reading?.readAt ?? 0) - (a.reading?.readAt ?? 0))
      .slice(0, 12);
    const unreadStart = added.find((c) => c.status === 'unread') ?? library.comics.find((c) => c.status === 'unread') ?? null;
    const gapsSeries = library.series.filter((s) => s.run.missing.length > 0);
    const missing = gapsSeries.reduce((n, s) => n + s.run.missing.length, 0);
    const read = library.comics.filter((c) => c.status === 'read').length;
    // Four and five stars, best first, then the most recently rated.
    const favorites = library.comics
      .filter((c) => (c.rating ?? 0) >= 4)
      .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || (b.note?.updatedAt ?? 0) - (a.note?.updatedAt ?? 0))
      .slice(0, 18);
    return { inProgress, upNext, added, finished, unreadStart, gapsSeries, missing, read, favorites };
  }, [library]);

  if (!library.comics.length) {
    return (
      <div className="page">
        {scan.running ? (
          <EmptyState title="Scanning your Dropbox">
            <p>
              Looking for CBR and CBZ files in {roots.join(', ')}. {scan.seen ? `${scan.seen.toLocaleString()} files checked so far.` : null}
            </p>
          </EmptyState>
        ) : (
          <EmptyState title="No comics found yet">
            <p>Longbox looks for .cbr and .cbz files in {roots.length ? roots.join(', ') : 'the folders you choose'}, including every folder inside.</p>
            <a className="button button-primary" href="#/settings">
              Choose folders
            </a>
          </EmptyState>
        )}
      </div>
    );
  }

  const feature: { comic: Comic; kind: 'continue' | 'next' | 'start' } | null = data.inProgress[0]
    ? { comic: data.inProgress[0], kind: 'continue' }
    : data.upNext[0]
      ? { comic: data.upNext[0], kind: 'next' }
      : data.unreadStart
        ? { comic: data.unreadStart, kind: 'start' }
        : null;

  return (
    <div className="page page-home">
      {feature ? <Feature comic={feature.comic} kind={feature.kind} /> : null}
      {library.bookmarks.length ? (
        <section className="shelf" aria-label="Bookmarks">
          <div className="section-head">
            <h2>Bookmarks</h2>
            <a className="text-link" href={routeHref({ name: 'bookmarks' })}>
              All bookmarks
            </a>
          </div>
          <div className="shelf-row">
            {library.bookmarks.slice(0, 12).map(({ comic, bookmark }) => (
              <BookmarkCard key={`${comic.id}@${bookmark.page}`} comic={comic} bookmark={bookmark} />
            ))}
          </div>
        </section>
      ) : null}
      <Shelf title="Also in progress" comics={data.inProgress.slice(1)} />
      <Shelf title="Up next in your runs" comics={feature?.kind === 'next' ? data.upNext.slice(1) : data.upNext} />
      <Shelf title="Your favorites" comics={data.favorites} />
      <Shelf title="Recently added" comics={data.added} more={{ href: '#/series', label: 'All series' }} />
      <Shelf title="Recently finished" comics={data.finished} />
      <p className="collection-line">
        {plural(library.comics.length, 'comic')} in {plural(library.series.length, 'series', 'series')}, {data.read.toLocaleString()} read.{' '}
        {data.missing ? (
          <a className="text-link" href="#/gaps">
            {plural(data.missing, 'issue')} missing across {plural(data.gapsSeries.length, 'series', 'series')}.
          </a>
        ) : (
          'No gaps in your runs.'
        )}
      </p>
    </div>
  );
}
