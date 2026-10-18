import { useSyncExternalStore } from 'react';

export type Route =
  | { name: 'home' }
  | { name: 'series' }
  | { name: 'seriesDetail'; key: string }
  | { name: 'creators' }
  | { name: 'creatorDetail'; key: string }
  | { name: 'gaps' }
  | { name: 'search'; q: string }
  | { name: 'settings' };

export interface Loc {
  route: Route;
  /** File id of the comic open in the reader, if any. */
  read: string | null;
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
    case 'gaps':
      route = { name: 'gaps' };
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
  return { route, read: params.get('read'), path: path || '/' };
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
    case 'gaps':
      return '#/gaps';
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

function stripRead(hash: string): string {
  return hash.replace(/([?&])read=[^&]*(&?)/, (_m, p1: string, p2: string) => (p2 ? p1 : '')).replace(/[?&]$/, '');
}

function emit() {
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/** Open the reader on top of the current view; Back closes it. */
export function openReader(fileId: string) {
  const base = stripRead(window.location.hash || '#/');
  const next = `${base}${base.includes('?') ? '&' : '?'}read=${encodeURIComponent(fileId)}`;
  window.history.pushState({ longboxReader: true }, '', next);
  emit();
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
