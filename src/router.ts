import { useSyncExternalStore } from 'react';

export type Route =
  | { name: 'home' }
  | { name: 'series' }
  | { name: 'seriesDetail'; key: string }
  | { name: 'storylines' }
  | { name: 'storylineDetail'; key: string }
  | { name: 'creators' }
  | { name: 'creatorDetail'; key: string }
  | { name: 'characters' }
  | { name: 'characterDetail'; key: string }
  | { name: 'gaps' }
  | { name: 'bookmarks' }
  | { name: 'search'; q: string }
  | { name: 'settings' };

export interface Loc {
  route: Route;
  /** File id of the comic open in the reader, if any. */
  read: string | null;
  /** Zero-based page to open the reader at (from a bookmark), if any. */
  page: number | null;
  path: string;
}

export function parseHash(hash: string): Loc {
  const raw = hash.replace(/^#/, '') || '/';
  const qIndex = raw.indexOf('?');
  const path = qIndex >= 0 ? raw.slice(0, qIndex) : raw;
  const params = new URLSearchParams(qIndex >= 0 ? raw.slice(qIndex + 1) : '');
  const parts = path.split('/').filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
  let route: Route;
  switch (parts[0]) {
    case 'series':
      route = parts[1] ? { name: 'seriesDetail', key: parts[1] } : { name: 'series' };
      break;
    case 'creators':
      route = parts[1] ? { name: 'creatorDetail', key: parts[1] } : { name: 'creators' };
      break;
    case 'storylines':
      route = parts[1] ? { name: 'storylineDetail', key: parts[1] } : { name: 'storylines' };
      break;
    case 'characters':
      route = parts[1] ? { name: 'characterDetail', key: parts[1] } : { name: 'characters' };
      break;
    case 'gaps':
      route = { name: 'gaps' };
      break;
    case 'bookmarks':
      route = { name: 'bookmarks' };
      break;
    case 'search':
      route = { name: 'search', q: params.get('q') ?? '' };
      break;
    case 'settings':
      route = { name: 'settings' };
      break;
    default:
      route = { name: 'home' };
  }
  const at = parseInt(params.get('page') ?? '', 10);
  return { route, read: params.get('read'), page: Number.isFinite(at) && at >= 1 ? at - 1 : null, path: path || '/' };
}

export function routeHref(route: Route): string {
  switch (route.name) {
    case 'home':
      return '#/';
    case 'series':
      return '#/series';
    case 'seriesDetail':
      return `#/series/${encodeURIComponent(route.key)}`;
    case 'creators':
      return '#/creators';
    case 'creatorDetail':
      return `#/creators/${encodeURIComponent(route.key)}`;
    case 'storylines':
      return '#/storylines';
    case 'storylineDetail':
      return `#/storylines/${encodeURIComponent(route.key)}`;
    case 'characters':
      return '#/characters';
    case 'characterDetail':
      return `#/characters/${encodeURIComponent(route.key)}`;
    case 'gaps':
      return '#/gaps';
    case 'bookmarks':
      return '#/bookmarks';
    case 'search':
      return `#/search?q=${encodeURIComponent(route.q)}`;
    case 'settings':
      return '#/settings';
  }
}

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
}

let cachedHash = '';
let cachedLoc: Loc = parseHash('');
function snapshot(): Loc {
  if (window.location.hash !== cachedHash) {
    cachedHash = window.location.hash;
    cachedLoc = parseHash(cachedHash);
  }
  return cachedLoc;
}

export function useLocation(): Loc {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function navigate(route: Route, replace = false) {
  const href = routeHref(route);
  if (replace) window.history.replaceState(null, '', href);
  else window.location.hash = href.slice(1);
  if (replace) window.dispatchEvent(new HashChangeEvent('hashchange'));
}

function stripParam(hash: string, name: string): string {
  return hash.replace(new RegExp(`([?&])${name}=[^&]*(&?)`), (_m, p1: string, p2: string) => (p2 ? p1 : '')).replace(/[?&]$/, '');
}

function stripRead(hash: string): string {
  return stripParam(stripParam(hash, 'read'), 'page');
}

function emit() {
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/** Open the reader on top of the current view; Back closes it. `page` (zero-based) jumps to a bookmark. */
/** The control that opened the reader, for focus to go back to when it closes. */
let readerOpener: HTMLElement | null = null;

/** Who opened the reader (Read next keeps the same one: that's where closing goes back to). */
export function readerOpenedFrom(): HTMLElement | null {
  return readerOpener;
}

export function openReader(fileId: string, page?: number) {
  // Noted now: the page goes inert behind the reader a moment later, and focus with it.
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  readerOpener = active instanceof HTMLElement && active !== document.body ? active : null;
  const base = stripRead(window.location.hash || '#/');
  const at = page != null && page >= 0 ? `&page=${page + 1}` : '';
  const next = `${base}${base.includes('?') ? '&' : '?'}read=${encodeURIComponent(fileId)}${at}`;
  window.history.pushState({ longboxReader: true }, '', next);
  emit();
}

/** Forget the page a bookmark opened at, so a reload resumes where you are instead. */
export function clearReaderPage() {
  const hash = window.location.hash;
  if (!/[?&]page=/.test(hash)) return;
  window.history.replaceState(window.history.state, '', stripParam(hash, 'page'));
}

/** Swap the open comic without adding history (moving to the next issue). */
export function replaceReader(fileId: string) {
  const base = stripRead(window.location.hash || '#/');
  const next = `${base}${base.includes('?') ? '&' : '?'}read=${encodeURIComponent(fileId)}`;
  window.history.replaceState(window.history.state, '', next);
  emit();
}

export function closeReader() {
  if (!parseHash(window.location.hash).read) return;
  if ((window.history.state as { longboxReader?: boolean } | null)?.longboxReader) {
    window.history.back();
  } else {
    window.history.replaceState(null, '', stripRead(window.location.hash) || '#/');
    emit();
  }
}
