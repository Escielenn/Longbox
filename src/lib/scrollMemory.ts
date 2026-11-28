/**
 * Where you were on each page, so going back lands you there again.
 *
 * Going back to a page (the browser's Back or Forward, or a page's own back
 * link such as "All series") puts the window where you left it, with the card
 * you opened in view. Going anywhere new starts at the top, as before.
 *
 * Every history entry is stamped with an id the first time it's shown, so an
 * entry that already has one is a page you're coming back to. Positions are
 * kept by page address (not by entry), so the back link, which adds a new
 * entry, finds the same spot the browser's Back would.
 */

type Spot = { y: number; link: string | null };

/** The last place on each page, by its address (#/series, #/series/batman, ...). */
const spots = new Map<string, Spot>();

/** The page being shown and the history entry it's shown in. */
let shownPath: string | null = null;
let shownEntry: string | null = null;

/** Set by a click on a back link, for the page it opens to go back to its place. */
let returning = false;

/** A restore under way, waiting for the page to grow tall enough. */
let restore: { cancel: () => void } | null = null;

let installed = false;

const STORE_KEY = 'longbox.scroll';

/** Keep the places for this tab, so they survive the browser reloading a page put away in the background. */
function save() {
  try {
    window.sessionStorage.setItem(STORE_KEY, JSON.stringify([...spots].slice(-100)));
  } catch {
    // Private browsing or storage turned off: places last until the tab reloads.
  }
}

function load() {
  try {
    const raw = window.sessionStorage.getItem(STORE_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : null;
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!Array.isArray(item) || typeof item[0] !== 'string') continue;
      const spot = item[1] as Partial<Spot> | null;
      if (typeof spot?.y !== 'number' || !Number.isFinite(spot.y)) continue;
      spots.set(item[0], { y: Math.max(0, spot.y), link: typeof spot.link === 'string' ? spot.link : null });
    }
  } catch {
    // Unreadable: start fresh.
  }
}

function entryId(): string | null {
  const st = window.history.state as { scrollEntry?: unknown } | null;
  return typeof st?.scrollEntry === 'string' ? st.scrollEntry : null;
}

function stampEntry(): string {
  const id = Math.random().toString(36).slice(2, 10);
  const st = window.history.state as Record<string, unknown> | null;
  window.history.replaceState({ ...(st ?? {}), scrollEntry: id }, '');
  return id;
}

/** The state to keep when a history entry's state is replaced, so the entry keeps its id. */
export function keptState(extra?: Record<string, unknown>): Record<string, unknown> | null {
  const id = entryId();
  if (!id && !extra) return null;
  return { ...(extra ?? {}), ...(id ? { scrollEntry: id } : {}) };
}

function remember() {
  // Only while the page on screen is the one the address and entry say: in
  // the moment between a click and the next page drawing, the old page is
  // still showing under a new address.
  if (restore || !shownPath || !shownEntry || entryId() !== shownEntry) return;
  if (document.body.classList.contains('reading')) return;
  // Moved to the end, so the oldest pages are the ones dropped when saving.
  // Scrolled since opening a card: the place is what counts now, not that card.
  spots.delete(shownPath);
  spots.set(shownPath, { y: window.scrollY, link: null });
}

/** A link in the page was followed: note it, to have it in view on the way back. */
function noteLink(e: MouseEvent) {
  const a = (e.target as Element | null)?.closest?.('a[href^="#/"]');
  if (!(a instanceof HTMLAnchorElement) || !shownPath) return;
  if (a.classList.contains('back-link')) {
    // (A link to the page you're already on goes nowhere, so nothing to return to.)
    returning = a.getAttribute('href')?.slice(1) !== shownPath;
    return;
  }
  // The masthead and tab bar aren't anything to come back to.
  if (!a.closest('#main')) return;
  spots.delete(shownPath);
  spots.set(shownPath, { y: window.scrollY, link: a.getAttribute('href') });
}

/** Start listening. Safe to call more than once. */
export function installScrollMemory() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  // The browser's own restore runs before the page has drawn and lands at the top.
  if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
  let queued = false;
  window.addEventListener(
    'scroll',
    () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        remember();
      });
    },
    { passive: true },
  );
  document.addEventListener('click', noteLink, true);
  load();
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') save();
  });
}

function linkFor(href: string): HTMLElement | null {
  const main = document.getElementById('main');
  if (!main) return null;
  for (const a of main.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (a.getAttribute('href') === href) return a;
  }
  return null;
}

function inView(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  return r.bottom > 0 && r.top < window.innerHeight;
}

/** Scroll to `spot` once the page is tall enough (screens load their code, long runs draw in steps). */
function restoreTo(spot: Spot) {
  const started = performance.now();
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('wheel', stop);
    window.removeEventListener('touchstart', stop);
    window.removeEventListener('keydown', stop);
    window.removeEventListener('pointerdown', stop);
    if (restore === handle) restore = null;
  };
  const handle = { cancel: stop };
  restore = handle;
  // Scrolling or pressing anything yourself ends it.
  window.addEventListener('wheel', stop, { passive: true });
  window.addEventListener('touchstart', stop, { passive: true });
  window.addEventListener('keydown', stop);
  window.addEventListener('pointerdown', stop);

  const finish = () => {
    const link = spot.link ? linkFor(spot.link) : null;
    if (link) {
      // The same spot can hold different cards (the window is a different
      // width now, or the list changed): bring the one you opened into view.
      if (!inView(link)) link.scrollIntoView({ block: 'center' });
      link.focus({ preventScroll: true });
    }
    stop();
  };

  let lastRoom = -1;
  let grewAt = started;
  const step = () => {
    const now = performance.now();
    const room = document.documentElement.scrollHeight - window.innerHeight;
    if (room >= spot.y - 1) {
      window.scrollTo({ top: spot.y, behavior: 'instant' });
      finish();
      return;
    }
    if (room !== lastRoom) {
      lastRoom = room;
      grewAt = now;
    }
    // Not that tall, and it stopped growing (the list is shorter now), or it's
    // taking too long: go as far as it goes.
    if ((room > 0 && now - grewAt > 700) || now - started > 4000) {
      window.scrollTo({ top: Math.max(0, room), behavior: 'instant' });
      finish();
      return;
    }
    frame = requestAnimationFrame(step);
  };
  step();
}

/**
 * A page was shown (called when the address's page changes). `scroll` false
 * leaves the window alone (a comic opened straight from a link).
 */
export function pageShown(path: string, scroll = true) {
  installScrollMemory();
  restore?.cancel();
  const existing = entryId();
  const entry = existing ?? stampEntry();
  const back = !!existing || returning;
  returning = false;
  shownPath = path;
  shownEntry = entry;
  if (!scroll) return;
  const spot = back ? spots.get(path) : undefined;
  if (spot && (spot.y > 0 || spot.link)) restoreTo(spot);
  else window.scrollTo({ top: 0, behavior: 'instant' });
}

/** For tests: forget everything. */
export function resetScrollMemory() {
  restore?.cancel();
  spots.clear();
  shownPath = null;
  shownEntry = null;
  returning = false;
}
