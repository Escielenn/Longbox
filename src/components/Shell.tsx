import { useEffect, useRef, useState, type ReactNode } from 'react';
import { reloadSafely, subscribeUpdate, updatePending } from '../lib/appUpdate';
import { ago } from '../lib/format';
import { isTextEntry } from '../lib/focus';
import { APP_VERSION, versionLabel } from '../lib/version';
import { justUpdated } from '../lib/whatsNew';
import { navigate, routeHref, useLocation, type Route } from '../router';
import { storeEvents, useStore } from '../store/store';
import { Icon, Mark, type IconName } from './Icon';
import { openShortcuts, openWhatsNew } from './IssueSheet';
import { toast } from './Toast';

const NAV: Array<{ route: Route; label: string; icon: IconName; match: Route['name'][] }> = [
  { route: { name: 'home' }, label: 'Reading', icon: 'book', match: ['home', 'stats', 'new'] },
  { route: { name: 'series' }, label: 'Series', icon: 'grid', match: ['series', 'seriesDetail', 'match', 'archived'] },
  { route: { name: 'storylines' }, label: 'Storylines', icon: 'storyline', match: ['storylines', 'storylineDetail', 'lists', 'listDetail'] },
  { route: { name: 'creators' }, label: 'Creators', icon: 'users', match: ['creators', 'creatorDetail', 'characters', 'characterDetail'] },
  { route: { name: 'gaps' }, label: 'Gaps', icon: 'gaps', match: ['gaps'] },
  { route: { name: 'bookmarks' }, label: 'Bookmarks', icon: 'bookmark', match: ['bookmarks', 'notes'] },
];

/** The Notes section, shown in the top bar while notes are turned on (on a phone it shares the Bookmarks tab). */
const NOTES_NAV = { route: { name: 'notes' } as Route, label: 'Notes', icon: 'edit' as IconName, match: ['notes'] as Route['name'][] };

function SyncIndicator() {
  const scan = useStore((s) => s.scan);
  const sync = useStore((s) => s.sync);
  const rescan = useStore((s) => s.rescan);
  const busy = scan.running || sync.status === 'saving';
  let text: string;
  if (scan.running) text = scan.seen ? `Scanning, ${scan.seen.toLocaleString()} files` : 'Scanning Dropbox';
  else if (sync.status === 'saving') text = 'Saving';
  else if (sync.status === 'offline') text = 'Offline';
  else if (sync.status === 'error') text = 'Not saved';
  else if (scan.error) text = 'Scan failed';
  else text = `Synced ${ago(scan.lastScan)}`;
  const title =
    sync.status === 'error' && sync.error
      ? `Couldn’t save to Dropbox: ${sync.error}`
      : scan.error
        ? scan.error
        : 'Check Dropbox for new comics';
  return (
    <button
      type="button"
      className={`sync-indicator${busy ? ' is-busy' : ''}${sync.status === 'error' || scan.error ? ' is-error' : ''}${sync.status === 'offline' ? ' is-offline' : ''}`}
      onClick={() => void rescan()}
      title={title}
      disabled={scan.running}
    >
      <Icon name={sync.status === 'offline' ? 'cloudOff' : 'sync'} size={18} />
      <span className="sync-text">{text}</span>
    </button>
  );
}

function SearchBox() {
  const loc = useLocation();
  const current = loc.route.name === 'search' ? loc.route.q : '';
  const [q, setQ] = useState(current);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => setQ(current), [current]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const reading = !!new URLSearchParams(window.location.hash.split('?')[1]).get('read');
      // Not while typing, reading (the reader has its own keys) or in a dialog.
      if (isTextEntry(e.target) || reading || document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/') {
        e.preventDefault();
        input.current?.focus();
      } else if (e.key === '?') {
        // The reader has its own list of keys.
        e.preventDefault();
        openShortcuts();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <form
      className="search-box"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        if (q.trim()) navigate({ name: 'search', q: q.trim() }, loc.route.name === 'search');
      }}
    >
      <Icon name="search" size={18} />
      <input
        ref={input}
        type="search"
        value={q}
        placeholder="Search series, issues, creators"
        aria-label="Search your collection"
        // Get the search code and index ready while you start typing.
        onFocus={() => {
          void import('../lib/search')
            .then((m) => {
              const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 50));
              idle(() => m.warmSearch(useStore.getState().library));
            })
            .catch(() => undefined);
        }}
        onChange={(e) => {
          setQ(e.target.value);
          if (e.target.value.trim().length >= 2) navigate({ name: 'search', q: e.target.value.trim() }, loc.route.name === 'search');
        }}
      />
      <kbd aria-hidden="true">/</kbd>
    </form>
  );
}

/** A new version is installed and waiting for a reload. */
function UpdateBanner() {
  const [pending, setPending] = useState(updatePending);
  useEffect(() => subscribeUpdate(setPending), []);
  if (!pending) return null;
  return (
    <div className="update-banner" role="status">
      <Icon name="sparkle" size={18} />
      <span>A new version of Longbox is ready. It loads when you leave, or now if you reload.</span>
      <button type="button" className="button button-small" onClick={() => void reloadSafely()}>
        Reload
      </button>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const loc = useLocation();
  const name = loc.route.name;
  const notesOn = useStore((s) => s.state.settings.annotations === true);
  const masthead = useRef<HTMLElement>(null);
  // The masthead's real height (it wraps onto two rows on a narrow screen), for what sits or lands below it.
  useEffect(() => {
    const el = masthead.current;
    if (!el) return;
    const root = document.documentElement;
    const set = () => root.style.setProperty('--masthead-now', `${Math.round(el.getBoundingClientRect().height)}px`);
    set();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty('--masthead-now');
    };
  }, []);
  useEffect(() => {
    if (justUpdated(useStore.getState().files.length > 0)) {
      toast(`Longbox updated to ${versionLabel()}.`, 'info', { label: 'What’s new', run: openWhatsNew });
    }
  }, []);
  // Series matched on ComicVine on their own, from their files' tags.
  useEffect(() => {
    const onMatched = (e: Event) => {
      const n = (e as CustomEvent<number>).detail;
      toast(`Matched ${n === 1 ? 'a series' : `${n} series`} on ComicVine from ${n === 1 ? 'its' : 'their'} files’ tags`, 'info', {
        label: 'Match the rest',
        run: () => navigate({ name: 'match' }),
      });
    };
    storeEvents.addEventListener('automatched', onMatched);
    return () => storeEvents.removeEventListener('automatched', onMatched);
  }, []);
  return (
    <div className="shell">
      {/* The address holds the page you're on, so the link moves focus itself instead of following #main. */}
      <a
        className="skip-link"
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          const main = document.getElementById('main');
          main?.focus({ preventScroll: true });
          main?.scrollIntoView({ block: 'start' });
        }}
      >
        Skip to content
      </a>
      <header className="masthead" ref={masthead}>
        <div className="brand-block">
          <a className="brand" href="#/" aria-label="Longbox home">
            <Mark size={26} />
            <span className="brand-word">Longbox</span>
          </a>
          {/* Which build this is, so you can tell when an update has reached a device. */}
          <span className="brand-version">
            <span aria-hidden="true">v{APP_VERSION}</span>
            <span className="visually-hidden">Version {APP_VERSION}</span>
          </span>
        </div>
        <nav className="nav" aria-label="Sections">
          {(notesOn ? [...NAV.map((n) => (n.route.name === 'bookmarks' ? { ...n, match: ['bookmarks'] as Route['name'][] } : n)), NOTES_NAV] : NAV).map((n) => (
            <a key={n.label} href={routeHref(n.route)} className="nav-link" aria-current={n.match.includes(name) ? 'page' : undefined}>
              {n.label}
            </a>
          ))}
        </nav>
        <SearchBox />
        <div className="masthead-tools">
          <SyncIndicator />
          <a className="icon-button" href="#/settings" aria-label="Settings" aria-current={name === 'settings' ? 'page' : undefined}>
            <Icon name="settings" />
          </a>
        </div>
      </header>
      <main id="main" className="main" tabIndex={-1}>
        <UpdateBanner />
        {children}
      </main>
      <nav className="tabbar" aria-label="Sections">
        {NAV.map((n) => (
          <a key={n.label} href={routeHref(n.route)} className="tab" aria-current={n.match.includes(name) ? 'page' : undefined}>
            <Icon name={n.icon} size={22} />
            <span>{n.label}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}

export function PageHeader({ title, children, back }: { title: ReactNode; children?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="page-header">
      {back ? (
        <a className="back-link" href={back.href}>
          <Icon name="left" size={18} />
          {back.label}
        </a>
      ) : null}
      <div className="page-header-row">
        <h1 className="page-title">{title}</h1>
        {children ? <div className="page-actions">{children}</div> : null}
      </div>
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <h2>{title}</h2>
      {children}
    </div>
  );
}
