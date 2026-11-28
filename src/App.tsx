import { lazy, Suspense, useEffect, useLayoutEffect } from 'react';
import { CrashNotice, ErrorBoundary } from './components/ErrorBoundary';
import { Mark } from './components/Icon';
import { DialogHost } from './components/IssueSheet';
import { Shell } from './components/Shell';
import { ToastHost } from './components/Toast';
import { useDocumentTitle } from './hooks/useDocumentTitle';
import { keepDeviceData } from './lib/device';
import { pageShown } from './lib/scrollMemory';
import { closeReader, useLocation } from './router';
import { useStore } from './store/store';
import { HomeView } from './views/HomeView';
import { FoldersView, SetupView, WelcomeView } from './views/Onboarding';

// Home comes with the first load; every other screen, the reader and search
// load when first opened (from the offline copy, so it's quick), which keeps
// the first load small.
const loadReader = () => import('./reader/Reader');
const Reader = lazy(() => loadReader().then((m) => ({ default: m.Reader })));
const SeriesListView = lazy(() => import('./views/SeriesListView').then((m) => ({ default: m.SeriesListView })));
const SeriesView = lazy(() => import('./views/SeriesView').then((m) => ({ default: m.SeriesView })));
const CreatorsView = lazy(() => import('./views/CreatorsView').then((m) => ({ default: m.CreatorsView })));
const CreatorView = lazy(() => import('./views/CreatorView').then((m) => ({ default: m.CreatorView })));
const GapsView = lazy(() => import('./views/GapsView').then((m) => ({ default: m.GapsView })));
const ArchivedView = lazy(() => import('./views/ArchivedView').then((m) => ({ default: m.ArchivedView })));
const NotesView = lazy(() => import('./views/NotesView').then((m) => ({ default: m.NotesView })));
const BookmarksView = lazy(() => import('./views/BookmarksView').then((m) => ({ default: m.BookmarksView })));
const NewIssuesView = lazy(() => import('./views/NewIssuesView').then((m) => ({ default: m.NewIssuesView })));
const StatsView = lazy(() => import('./views/StatsView').then((m) => ({ default: m.StatsView })));
const SearchView = lazy(() => import('./views/SearchView').then((m) => ({ default: m.SearchView })));
const SettingsView = lazy(() => import('./views/SettingsView').then((m) => ({ default: m.SettingsView })));
const StorylinesView = lazy(() => import('./views/StorylinesView').then((m) => ({ default: m.StorylinesView })));
const StorylineView = lazy(() => import('./views/StorylineView').then((m) => ({ default: m.StorylineView })));
const ListsView = lazy(() => import('./views/ListsView').then((m) => ({ default: m.ListsView })));
const ListView = lazy(() => import('./views/ListView').then((m) => ({ default: m.ListView })));
const MatchSeriesView = lazy(() => import('./views/MatchSeriesView').then((m) => ({ default: m.MatchSeriesView })));
const CharactersView = lazy(() => import('./views/CharactersView').then((m) => ({ default: m.CharactersView })));
const CharacterView = lazy(() => import('./views/CharacterView').then((m) => ({ default: m.CharacterView })));
const JoinView = lazy(() => import('./views/JoinView').then((m) => ({ default: m.JoinView })));

function useTheme() {
  const theme = useStore((s) => s.local.theme);
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
  }, [theme]);
}

function Routes() {
  const loc = useLocation();
  const r = loc.route;
  // A new page starts at the top; going back to one puts you where you were.
  useLayoutEffect(() => {
    pageShown(loc.path, !loc.read);
  }, [loc.path]); // eslint-disable-line react-hooks/exhaustive-deps

  if (r.name === 'home') return <HomeView />;
  return (
    <Suspense fallback={null}>
      <Screen route={r} />
    </Suspense>
  );
}

function Screen({ route: r }: { route: Exclude<ReturnType<typeof useLocation>['route'], { name: 'home' }> }) {
  switch (r.name) {
    case 'series':
      return <SeriesListView />;
    case 'seriesDetail':
      return <SeriesView key={r.key} seriesKey={r.key} />;
    case 'creators':
      return <CreatorsView />;
    case 'creatorDetail':
      return <CreatorView creator={r.key} />;
    case 'storylines':
      return <StorylinesView />;
    case 'storylineDetail':
      return <StorylineView storylineKey={r.key} />;
    case 'lists':
      return <ListsView />;
    case 'listDetail':
      return <ListView listId={r.id} />;
    case 'characters':
      return <CharactersView />;
    case 'characterDetail':
      return <CharacterView characterKey={r.key} />;
    case 'gaps':
      return <GapsView />;
    case 'bookmarks':
      return <BookmarksView />;
    case 'archived':
      return <ArchivedView />;
    case 'notes':
      return <NotesView tag={r.tag ?? null} />;
    case 'stats':
      return <StatsView />;
    case 'new':
      return <NewIssuesView />;
    case 'search':
      return <SearchView q={r.q} />;
    case 'settings':
      return <SettingsView />;
    case 'match':
      return <MatchSeriesView />;
  }
}

export function App() {
  const phase = useStore((s) => s.phase);
  const loc = useLocation();
  useTheme();
  useDocumentTitle();

  // Fetch the reader's code while idle once the library is showing, so the first comic opens at once.
  useEffect(() => {
    if (phase !== 'ready') return;
    const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 1500));
    idle(() => void loadReader().catch(() => undefined));
  }, [phase]);

  useEffect(() => {
    void useStore.getState().boot();
  }, []);

  // Connected and showing the library: ask the browser to keep this device's copy and sign-in.
  useEffect(() => {
    if (phase === 'ready') void keepDeviceData();
  }, [phase]);

  useEffect(() => {
    document.body.classList.toggle('reading', !!loc.read);
  }, [loc.read]);

  let content: React.ReactNode;
  if (phase === 'boot') {
    content = (
      <div className="splash" aria-label="Loading">
        <Mark size={44} />
      </div>
    );
  } else if (loc.route.name === 'join') {
    // An invite link opens the same way on any device, connected or not.
    content = (
      <Suspense fallback={null}>
        <JoinView code={loc.route.code} />
      </Suspense>
    );
  } else if (phase === 'setup') content = <SetupView />;
  else if (phase === 'signed-out') content = <WelcomeView />;
  else if (phase === 'folders') content = <FoldersView />;
  else
    content = (
      <Shell>
        <ErrorBoundary where="page" resetKey={loc.path} fallback={(error) => <CrashNotice error={error} page />}>
          <Routes />
        </ErrorBoundary>
        <DialogHost />
      </Shell>
    );

  const reading = !!loc.read && (phase === 'ready' || phase === 'boot');
  return (
    <>
      {/* Inert behind the reader: nothing there can be tabbed to, clicked or read out. */}
      <div className="app" inert={reading ? true : undefined}>
        {content}
      </div>
      {reading && loc.read ? (
        <ErrorBoundary
          where="reader"
          resetKey={loc.read}
          fallback={(error) => (
            <div className="reader-crash">
              <CrashNotice error={error}>
                <button type="button" className="button" onClick={closeReader}>
                  Close the reader
                </button>
              </CrashNotice>
            </div>
          )}
        >
          <Suspense
            fallback={
              <div className="reader reader-bg-ink" role="dialog" aria-modal="true" aria-label="Reader">
                <div className="reader-message">
                  <p>Opening</p>
                </div>
              </div>
            }
          >
            <Reader fileId={loc.read} startAt={loc.page} />
          </Suspense>
        </ErrorBoundary>
      ) : null}
      <ToastHost />
    </>
  );
}
