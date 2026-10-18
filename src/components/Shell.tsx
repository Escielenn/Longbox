import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ago } from '../lib/format';
import { navigate, routeHref, useLocation, type Route } from '../router';
import { useStore } from '../store/store';
import { Icon, Mark, type IconName } from './Icon';

const NAV: Array<{ route: Route; label: string; icon: IconName; match: Route['name'][] }> = [
  { route: { name: 'home' }, label: 'Reading', icon: 'book', match: ['home'] },
  { route: { name: 'series' }, label: 'Series', icon: 'grid', match: ['series', 'seriesDetail'] },
  { route: { name: 'storylines' }, label: 'Storylines', icon: 'storyline', match: ['storylines', 'storylineDetail'] },
  { route: { name: 'creators' }, label: 'Creators', icon: 'users', match: ['creators', 'creatorDetail', 'characters', 'characterDetail'] },
  { route: { name: 'gaps' }, label: 'Gaps', icon: 'gaps', match: ['gaps'] },
  { route: { name: 'bookmarks' }, label: 'Bookmarks', icon: 'bookmark', match: ['bookmarks'] },
];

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
      const target = e.target as HTMLElement;
      const typing = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
      if (e.key === '/' && !typing && !new URLSearchParams(window.location.hash.split('?')[1]).get('read')) {
        e.preventDefault();
        input.current?.focus();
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
        onChange={(e) => {
          setQ(e.target.value);
          if (e.target.value.trim().length >= 2) navigate({ name: 'search', q: e.target.value.trim() }, loc.route.name === 'search');
        }}
      />
      <kbd aria-hidden="true">/</kbd>
    </form>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const loc = useLocation();
  const name = loc.route.name;
  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="masthead">
        <a className="brand" href="#/" aria-label="Longbox home">
          <Mark size={26} />
          <span className="brand-word">Longbox</span>
        </a>
        <nav className="nav" aria-label="Sections">
          {NAV.map((n) => (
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
