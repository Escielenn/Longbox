import { useEffect, useMemo, useState } from 'react';
import { Cover } from '../components/Cover';
import { Icon } from '../components/Icon';
import { IssueTile } from '../components/IssueTile';
import { EmptyState } from '../components/Shell';
import type { Comic, ComicEntry, StorylineEntry } from '../lib/library';
import { issueLabel, plural } from '../lib/format';
import { openReader, routeHref, type ReaderContext } from '../router';
import { useStore } from '../store/store';
import { BookmarkCard } from './BookmarksView';
import { suggestHomeScreen } from '../lib/device';
import { cachedReleases, followedSeries, localDay, newThisWeek, releaseWeeks } from '../lib/newIssues';
import type { Library } from '../lib/library';

/** A line linking to New issues, with what this week brought when this device has checked already (Home never asks ComicVine itself). */
function NewIssuesLine({ library }: { library: Library }) {
  const followed = useMemo(() => followedSeries(library), [library]);
  const [count, setCount] = useState<number | null>(null);
  const idsKey = followed.map((s) => s.cvId).join('|');
  useEffect(() => {
    let live = true;
    const today = localDay();
    void cachedReleases(followed.map((s) => s.cvId!), today).then((c) => {
      if (live) setCount(c ? newThisWeek(releaseWeeks(c.releases, library, today), today) : null);
    });
    return () => {
      live = false;
    };
  }, [idsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!followed.length) return null;
  return (
    <p className="collection-line">
      <a className="text-link" href={routeHref({ name: 'new' })}>
        {count ? `${plural(count, 'new issue')} this week` : 'New issues'}
      </a>{' '}
      from the {plural(followed.length, 'series', 'series')} you follow.
    </p>
  );
}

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

/** A storyline or reading list you're partway through, and the issue of yours that comes next in it. */
interface NextIn {
  key: string;
  name: string;
  href: string;
  context: ReaderContext;
  next: Comic;
  last: number;
}

function ordersInProgress(orders: Array<Omit<NextIn, 'next' | 'last'> & { entries: StorylineEntry[] }>): NextIn[] {
  const out: NextIn[] = [];
  for (const o of orders) {
    const yours = o.entries.filter((e): e is ComicEntry => e.kind === 'comic').map((e) => e.comic);
    if (!yours.some((c) => c.status !== 'unread')) continue;
    const next = yours.find((c) => c.status === 'reading') ?? yours.find((c) => c.status === 'unread');
    if (!next) continue;
    const last = Math.max(...yours.map((c) => c.reading?.openedAt ?? c.reading?.updatedAt ?? c.note?.updatedAt ?? 0));
    out.push({ key: o.key, name: o.name, href: o.href, context: o.context, next, last });
  }
  return out.sort((a, b) => b.last - a.last).slice(0, 12);
}

function NextInTile({ item }: { item: NextIn }) {
  const { next: comic, name } = item;
  const label = issueLabel(comic);
  const pct = Math.round(comic.progress * 100);
  return (
    <article className={`issue status-${comic.status}`}>
      <button
        type="button"
        className="issue-open"
        onClick={() => openReader(comic.id, undefined, item.context)}
        aria-label={`${comic.status === 'reading' ? 'Continue' : 'Read'} ${comic.seriesName} ${label}, next in ${name}`}
      >
        <span className="issue-mat">
          <Cover file={comic.file} title={comic.seriesName} number={label} fallback={comic.cvCover} prefer={comic.preferCvCover} />
          {comic.status === 'reading' ? (
            <span className="issue-progress" title={`${pct}% read`}>
              <span style={{ width: `${pct}%` }} />
            </span>
          ) : null}
        </span>
      </button>
      <div className="issue-caption">
        <div className="issue-text">
          <a className="issue-series" href={item.href}>
            Next in {name}
          </a>
          <span className="issue-next">
            {comic.seriesName} {label}
          </span>
        </div>
      </div>
    </article>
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
        <Cover file={comic.file} title={comic.seriesName} number={issueLabel(comic)} priority={10} fallback={comic.cvCover} prefer={comic.preferCvCover} />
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

const HOME_SCREEN_TIP_KEY = 'longbox.tip.homeScreen';

/** Once, in Safari on an iPad or iPhone: Longbox keeps its sign-in from the Home Screen, not from a tab. */
function HomeScreenBanner() {
  const [shown, setShown] = useState(() => {
    try {
      return suggestHomeScreen() && !window.localStorage.getItem(HOME_SCREEN_TIP_KEY);
    } catch {
      return false;
    }
  });
  if (!shown) return null;
  return (
    <div className="notice home-screen-banner" role="note">
      <span>
        Add Longbox to your Home Screen (Share, then Add to Home Screen) and open it from there: Safari clears a website’s data after a week without a visit,
        which signs Longbox out of Dropbox.
      </span>
      <button
        type="button"
        className="button button-small"
        onClick={() => {
          try {
            window.localStorage.setItem(HOME_SCREEN_TIP_KEY, '1');
          } catch {
            /* shown again next time: no harm */
          }
          setShown(false);
        }}
      >
        Got it
      </button>
    </div>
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
    const nextIn = ordersInProgress([
      ...library.storylines.map((st) => ({
        key: `s:${st.key}`,
        name: st.name,
        href: routeHref({ name: 'storylineDetail', key: st.key }),
        context: { kind: 'storyline' as const, key: st.key },
        entries: st.entries,
      })),
      ...library.lists.map((l) => ({
        key: `l:${l.id}`,
        name: l.name,
        href: routeHref({ name: 'listDetail', id: l.id }),
        context: { kind: 'list' as const, id: l.id },
        entries: l.entries,
      })),
    ]);
    return { inProgress, upNext, added, finished, unreadStart, gapsSeries, missing, read, favorites, nextIn };
  }, [library]);

  if (!library.comics.length) {
    return (
      <div className="page">
        {scan.running ? (
          <EmptyState title="Scanning your Dropbox">
            <p>
              Looking for comics (CBR, CBZ, CB7, CBT and PDF) in {roots.join(', ')}. {scan.seen ? `${scan.seen.toLocaleString()} files checked so far.` : null}
            </p>
          </EmptyState>
        ) : (
          <EmptyState title="No comics found yet">
            <p>
              Longbox looks for comics (.cbr, .cbz, .cb7, .cbt and .pdf files) in {roots.length ? roots.join(', ') : 'the folders you choose'}, including every folder
              inside.
            </p>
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
      <HomeScreenBanner />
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
      {data.nextIn.length ? (
        <section className="shelf" aria-label="Next in your storylines and lists">
          <div className="section-head">
            <h2>Next in your storylines and lists</h2>
          </div>
          <div className="shelf-row">
            {data.nextIn.map((item) => (
              <NextInTile key={item.key} item={item} />
            ))}
          </div>
        </section>
      ) : null}
      <Shelf title="Your favorites" comics={data.favorites} />
      <Shelf title="Recently added" comics={data.added} more={{ href: '#/series', label: 'All series' }} />
      <Shelf title="Recently finished" comics={data.finished} more={{ href: routeHref({ name: 'stats' }), label: 'Reading stats' }} />
      <NewIssuesLine library={library} />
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
