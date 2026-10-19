import { lazy, Suspense, useEffect } from 'react';
import { CrashNotice, ErrorBoundary } from './components/ErrorBoundary';
import { Mark } from './components/Icon';
import { DialogHost } from './components/IssueSheet';
import { Shell } from './components/Shell';
import { ToastHost } from './components/Toast';
import { useDocumentTitle } from './hooks/useDocumentTitle';
import { Reader } from './reader/Reader';
import { closeReader, useLocation } from './router';
import { useStore } from './store/store';
import { BookmarksView } from './views/BookmarksView';
import { CreatorsView } from './views/CreatorsView';
import { CreatorView } from './views/CreatorView';
import { GapsView } from './views/GapsView';
import { HomeView } from './views/HomeView';
import { FoldersView, SetupView, WelcomeView } from './views/Onboarding';
import { SearchView } from './views/SearchView';
import { SeriesListView } from './views/SeriesListView';
import { SeriesView } from './views/SeriesView';
import { SettingsView } from './views/SettingsView';

// Loaded when first opened, to keep the first load small.
const StorylinesView = lazy(() => import('./views/StorylinesView').then((m) => ({ default: m.StorylinesView })));
const StorylineView = lazy(() => import('./views/StorylineView').then((m) => ({ default: m.StorylineView })));
const CharactersView = lazy(() => import('./views/CharactersView').then((m) => ({ default: m.CharactersView })));
const CharacterView = lazy(() => import('./views/CharacterView').then((m) => ({ default: m.CharacterView })));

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
  useEffect(() => {
    if (!loc.read) window.scrollTo({ top: 0 });
  }, [loc.path]); // eslint-disable-line react-hooks/exhaustive-deps

  switch (r.name) {
    case 'home':
      return <HomeView />;
    case 'series':
      return <SeriesListView />;
    case 'seriesDetail':
      return <SeriesView seriesKey={r.key} />;
    case 'creators':
      return <CreatorsView />;
    case 'creatorDetail':
      return <CreatorView creator={r.key} />;
    case 'storylines':
      return (
        <Suspense fallback={null}>
          <StorylinesView />
        </Suspense>
      );
    case 'storylineDetail':
      return (
        <Suspense fallback={null}>
          <StorylineView storylineKey={r.key} />
        </Suspense>
      );
    case 'characters':
      return (
        <Suspense fallback={null}>
          <CharactersView />
        </Suspense>
      );
    case 'characterDetail':
      return (
        <Suspense fallback={null}>
          <CharacterView characterKey={r.key} />
        </Suspense>
      );
    case 'gaps':
      return <GapsView />;
    case 'bookmarks':
      return <BookmarksView />;
    case 'search':
      return <SearchView q={r.q} />;
    case 'settings':
      return <SettingsView />;
  }
}

export function App() {
  const phase = useStore((s) => s.phase);
  const loc = useLocation();
  useTheme();
  useDocumentTitle();

  useEffect(() => {
    void useStore.getState().boot();
  }, []);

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
          <Reader fileId={loc.read} startAt={loc.page} />
        </ErrorBoundary>
      ) : null}
      <ToastHost />
    </>
  );
}
