import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StarInput, ratingText } from '../components/Collection';
import { Icon } from '../components/Icon';
import { toast, ToastHost } from '../components/Toast';
import { coverUrl } from '../lib/covers';
import { keyBelongsToControl, rememberFocus } from '../lib/focus';
import { bytes, issueLabel } from '../lib/format';
import { gapLabel, nextInStoryline, type Comic, type Series } from '../lib/library';
import { clearReaderPage, closeReader, readerOpenedFrom, replaceReader, routeHref, useLocation } from '../router';
import { useStore, type FitMode, type LayoutMode, type ReaderPrefs } from '../store/store';
import { computeViews, viewIndexOf, type PageDims } from './layout';
import { cancelPrefetches, prefetchComic } from './prefetch';
import { useComicArchive, type LoadedPage } from './useComicArchive';

const MAX_ZOOM = 5;

interface Zoom {
  s: number;
  x: number;
  y: number;
}
const NO_ZOOM: Zoom = { s: 1, x: 0, y: 0 };

function useViewport() {
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return size;
}

function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = () => {
      navigator.wakeLock
        .request('screen')
        .then((l) => {
          if (cancelled) void l.release();
          else lock = l;
        })
        .catch(() => undefined);
    };
    acquire();
    const onVis = () => document.visibilityState === 'visible' && acquire();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      void lock?.release().catch(() => undefined);
    };
  }, [active]);
}

function nextInSeries(series: Series | undefined, comic: Comic): { next: Comic | null; skipped: string[] } {
  if (!series) return { next: null, skipped: [] };
  const i = series.comics.findIndex((c) => c.id === comic.id);
  const next = i >= 0 ? (series.comics[i + 1] ?? null) : null;
  if (!next || comic.numberValue == null || next.numberValue == null) return { next, skipped: [] };
  const skipped = series.run.missing.filter((m) => m.value > comic.numberValue! && m.value < next.numberValue!).map((m) => m.label);
  return { next, skipped };
}

export function Reader({ fileId, startAt = null }: { fileId: string; startAt?: number | null }) {
  // Closing the reader stops fetching the next issue ahead.
  useEffect(() => cancelPrefetches, []);
  const comic = useStore((s) => s.library.byId.get(fileId));
  const series = useStore((s) => (comic ? s.library.seriesByKey.get(comic.seriesKey) : undefined));
  const phase = useStore((s) => s.phase);
  if (!comic) {
    return (
      <div className="reader reader-bg-ink" role="dialog" aria-modal="true" aria-label="Reader">
        <div className="reader-message">
          {phase === 'boot' ? (
            <p>Opening</p>
          ) : (
            <>
              <h2>This comic isn’t in your library</h2>
              <p>It may have been moved or deleted in Dropbox.</p>
              <button type="button" className="button" onClick={closeReader}>
                Close
              </button>
            </>
          )}
        </div>
      </div>
    );
  }
  return <ReaderInner key={comic.id} comic={comic} series={series} startAt={startAt} />;
}

function ReaderInner({ comic, series, startAt }: { comic: Comic; series: Series | undefined; startAt: number | null }) {
  const prefs = useStore((s) => s.local.reader);
  const setReaderPrefs = useStore((s) => s.setReaderPrefs);
  const recordPage = useStore((s) => s.recordPage);
  const setSeriesOverride = useStore((s) => s.setSeriesOverride);
  const toggleBookmark = useStore((s) => s.toggleBookmark);
  const removeBookmark = useStore((s) => s.removeBookmark);
  const setIssueNotes = useStore((s) => s.setIssueNotes);
  const { status, pageCount, pages, requestPage, extract, confirmOpen } = useComicArchive(comic.file);
  const vp = useViewport();

  // A bookmark says where to open; otherwise pick up where you left off.
  const startPage = useMemo(() => startAt ?? (comic.reading && !comic.reading.read ? comic.reading.page : 0), [comic.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => clearReaderPage(), []);
  const [page, setPage] = useState(startPage);
  const [ended, setEnded] = useState(false);
  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState<'settings' | 'grid' | null>(null);
  const [zoom, setZoom] = useState<Zoom>(NO_ZOOM);
  const [fullscreen, setFullscreen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const spreadRef = useRef<HTMLDivElement>(null);

  // Focus goes into the reader when it opens (the page behind it is inert) and back to
  // whatever opened it when it closes. Read next opens the next issue in its place.
  useEffect(() => {
    const opener = readerOpenedFrom();
    rootRef.current?.focus({ preventScroll: true });
    return () => {
      // The pages just read show on the library behind.
      useStore.getState().settleReading();
      setTimeout(() => {
        if (document.querySelector('.reader')) return; // the next issue took its place
        if (opener?.isConnected && !opener.closest('[inert]')) opener.focus({ preventScroll: true });
        else document.getElementById('main')?.focus({ preventScroll: true });
      }, 0);
    };
  }, []);

  useWakeLock(status.phase === 'ready');

  const rtl = series?.override?.manga ?? (series?.manga || prefs.direction === 'rtl');
  const continuous = prefs.continuous;
  const double = !continuous && (prefs.layout === 'double' || (prefs.layout === 'auto' && vp.w >= 900 && vp.w > vp.h * 1.15));
  const fit: FitMode = continuous ? 'width' : prefs.fit;
  const dims: Array<PageDims | null> = useMemo(() => pages.map((p) => (p ? { width: p.width, height: p.height } : null)), [pages]);
  const views = useMemo(() => computeViews(pageCount, dims, double), [pageCount, dims, double]);
  const viewIdx = viewIndexOf(views, page);
  const current = useMemo(() => views[viewIdx] ?? [page], [views, viewIdx, page]);
  const lastVisible = current[current.length - 1] ?? 0;
  const ready = status.phase === 'ready' && pageCount > 0;
  const marked = useMemo(() => new Set(comic.bookmarks.map((b) => b.page)), [comic.bookmarks]);
  const markedHere = current.filter((i) => marked.has(i));

  const toggleMark = useCallback(() => {
    if (markedHere.length) {
      for (const i of markedHere) removeBookmark(comic.id, i);
      toast(markedHere.length > 1 ? 'Bookmarks removed' : `Bookmark on page ${markedHere[0] + 1} removed`);
    } else {
      toggleBookmark(comic.id, current[0]);
      toast(`Bookmarked page ${current[0] + 1}`);
    }
  }, [markedHere, current, comic.id, removeBookmark, toggleBookmark]);

  useEffect(() => {
    if (pageCount && page >= pageCount) setPage(pageCount - 1);
  }, [pageCount, page]);

  // Load what's on screen first, then the pages either side.
  useEffect(() => {
    if (!ready || continuous) return;
    for (const i of current) void requestPage(i)?.catch(() => undefined);
    const ahead = [views[viewIdx + 1], views[viewIdx + 2], views[viewIdx - 1], views[viewIdx + 3]].flat().filter((x): x is number => x != null);
    const t = setTimeout(() => {
      for (const i of ahead) void requestPage(i)?.catch(() => undefined);
    }, 60);
    return () => clearTimeout(t);
  }, [ready, continuous, current, views, viewIdx, requestPage]);

  // Remember the place.
  useEffect(() => {
    if (!ready || continuous) return;
    const t = setTimeout(() => recordPage(comic.id, lastVisible, pageCount), 400);
    return () => clearTimeout(t);
  }, [ready, continuous, lastVisible, pageCount, comic.id, recordPage]);

  // The controls stay out of the way while you read. They come back when you
  // press Escape, rest the pointer on the top or bottom edge (where they live),
  // tap the middle of the page or tab into them. Turning pages never does.
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const topBarRef = useRef<HTMLDivElement>(null);
  const bottomBarRef = useRef<HTMLDivElement>(null);
  /** The mouse is resting on the band where the controls sit. */
  const atEdge = useRef(false);
  const chromeRef = useRef(chrome);
  chromeRef.current = chrome;
  const cancelHide = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = null;
  }, []);
  /** Keyboard focus is on one of the controls. */
  const chromeFocused = useCallback(() => {
    const el = document.activeElement;
    return !!el && !!(topBarRef.current?.contains(el) || bottomBarRef.current?.contains(el));
  }, []);
  /** Put the controls away after `ms`, but not out from under keyboard focus. */
  const hideLater = useCallback(
    (ms: number) => {
      cancelHide();
      const tick = () => {
        if (chromeFocused()) hideTimer.current = setTimeout(tick, 1500);
        else {
          hideTimer.current = null;
          setChrome(false);
        }
      };
      hideTimer.current = setTimeout(tick, ms);
    },
    [cancelHide, chromeFocused],
  );
  /** Show the controls, then put them away after `ms` unless the pointer is resting on them. */
  const reveal = useCallback(
    (ms = 3000) => {
      setChrome(true);
      cancelHide();
      if (!atEdge.current) hideLater(ms);
    },
    [cancelHide, hideLater],
  );
  /** Put the controls away now (after a page turn, say), unless the pointer is on them. */
  const conceal = useCallback(() => {
    if (atEdge.current) return;
    cancelHide();
    // Turning pages from a control: focus goes to the reader rather than vanishing with it.
    if (chromeFocused()) rootRef.current?.focus({ preventScroll: true });
    setChrome(false);
  }, [cancelHide, chromeFocused]);
  const toggleChrome = useCallback(() => {
    if (chromeRef.current) {
      cancelHide();
      setChrome(false);
    } else reveal(4000);
  }, [cancelHide, reveal]);
  useEffect(() => {
    if (!ready) return;
    reveal(3000); // a first look at where everything is
    return cancelHide;
  }, [ready, reveal, cancelHide]);
  const showChrome = chrome || !!panel || ended || !ready;

  // Mouse and pen hover: the edges bring the controls back; the pointer itself
  // fades after a moment of stillness so it doesn't sit on the artwork.
  const cursorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (cursorTimer.current) clearTimeout(cursorTimer.current);
  }, []);
  const leaveEdge = useCallback(() => {
    if (!atEdge.current) return;
    atEdge.current = false;
    hideLater(1200);
  }, [hideLater]);
  const onHover = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const root = rootRef.current;
    if (root) {
      root.classList.remove('cursor-idle');
      if (cursorTimer.current) clearTimeout(cursorTimer.current);
      cursorTimer.current = setTimeout(() => root.classList.add('cursor-idle'), 2000);
    }
    if (!ready) return;
    const top = (topBarRef.current?.offsetHeight ?? 72) + 16;
    const bottom = bottomBarRef.current ? bottomBarRef.current.offsetHeight + 16 : 0;
    const near = e.clientY <= top || (bottom > 0 && e.clientY >= window.innerHeight - bottom);
    if (near && !atEdge.current) {
      atEdge.current = true;
      cancelHide();
      setChrome(true);
    } else if (!near) leaveEdge();
  };

  const go = useCallback(
    (delta: 1 | -1) => {
      setZoom(NO_ZOOM);
      if (delta > 0) {
        if (viewIdx >= views.length - 1) {
          if (pageCount) recordPage(comic.id, pageCount - 1, pageCount);
          setEnded(true);
          return;
        }
        setPage(views[viewIdx + 1][0]);
      } else {
        if (ended) {
          setEnded(false);
          return;
        }
        if (viewIdx > 0) setPage(views[viewIdx - 1][0]);
      }
      stageRef.current?.scrollTo({ top: 0, left: 0 });
    },
    [viewIdx, views, ended, pageCount, comic.id, recordPage],
  );

  const goTo = useCallback((p: number) => {
    setZoom(NO_ZOOM);
    setEnded(false);
    setPage(p);
    stageRef.current?.scrollTo({ top: 0 });
  }, []);

  const toggleFullscreen = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.().catch(() => undefined);
  }, []);
  const revealRef = useRef(reveal);
  revealRef.current = reveal;
  useEffect(() => {
    const keyboard = (navigator as Navigator & { keyboard?: { lock?: (codes?: string[]) => Promise<void>; unlock?: () => void } }).keyboard;
    const on = () => {
      const fs = !!document.fullscreenElement;
      setFullscreen(fs);
      if (fs) {
        // Where the browser allows it (Chrome, Edge), a quick Escape comes to
        // the reader instead of leaving full screen: the first one shows the
        // controls, a second one leaves. Holding Escape always leaves.
        void keyboard?.lock?.(['Escape']).catch(() => undefined);
      } else {
        keyboard?.unlock?.();
        revealRef.current(3000);
      }
    };
    document.addEventListener('fullscreenchange', on);
    return () => {
      document.removeEventListener('fullscreenchange', on);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);

  const cycleFit = useCallback(() => {
    const order: FitMode[] = ['page', 'width', 'height', 'original'];
    setReaderPrefs({ fit: order[(order.indexOf(prefs.fit) + 1) % order.length] });
    setZoom(NO_ZOOM);
  }, [prefs.fit, setReaderPrefs]);

  const toggleDirection = useCallback(() => {
    if (series) setSeriesOverride(series.key, { manga: !rtl });
    else setReaderPrefs({ direction: rtl ? 'ltr' : 'rtl' });
  }, [series, rtl, setSeriesOverride, setReaderPrefs]);

  // Keyboard.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // Space on a button, arrows in the options or on the page slider, typing in a field:
      // those keys belong to the control, not to turning pages.
      if (keyBelongsToControl(e)) return;
      // Turning pages keeps the controls hidden (and puts them away if they were up).
      const next = () => {
        go(1);
        conceal();
      };
      const prev = () => {
        go(-1);
        conceal();
      };
      switch (e.key) {
        case 'ArrowRight':
          if (!continuous) {
            e.preventDefault();
            if (rtl) prev();
            else next();
          }
          break;
        case 'ArrowLeft':
          if (!continuous) {
            e.preventDefault();
            if (rtl) next();
            else prev();
          }
          break;
        case 'PageDown':
        case ' ': {
          if (continuous) break;
          const st = stageRef.current;
          if (st && st.scrollHeight - st.clientHeight - st.scrollTop > 8 && !e.shiftKey) {
            e.preventDefault();
            st.scrollBy({ top: st.clientHeight * 0.85, behavior: 'smooth' });
          } else if (st && e.shiftKey && st.scrollTop > 8) {
            e.preventDefault();
            st.scrollBy({ top: -st.clientHeight * 0.85, behavior: 'smooth' });
          } else {
            e.preventDefault();
            if (e.shiftKey) prev();
            else next();
          }
          break;
        }
        case 'PageUp':
          if (!continuous) {
            e.preventDefault();
            prev();
          }
          break;
        case 'Home':
          e.preventDefault();
          goTo(0);
          conceal();
          break;
        case 'End':
          e.preventDefault();
          goTo(Math.max(0, pageCount - 1));
          conceal();
          break;
        case 'f':
        case 'F':
          toggleFullscreen();
          break;
        case 'd':
        case 'D':
          setReaderPrefs({ layout: double ? 'single' : 'double', continuous: false });
          break;
        case 'm':
        case 'M':
          toggleDirection();
          break;
        case 'z':
        case 'Z':
        case 'w':
        case 'W':
          cycleFit();
          break;
        case 'g':
        case 'G':
          setPanel((p) => (p === 'grid' ? null : 'grid'));
          break;
        case 'b':
        case 'B':
          if (ready) toggleMark();
          break;
        case 'Escape':
          // One step back each time: close a panel, undo zoom, show the controls,
          // leave full screen, then close the reader.
          if (e.repeat) return; // held down: the browser takes it out of full screen
          e.preventDefault();
          if (panel) {
            setPanel(null);
            reveal(3000); // the panel belongs to the controls: back to them, not to bare pages
          } else if (zoom.s > 1) setZoom(NO_ZOOM);
          else if (!showChrome) reveal(3000);
          else if (document.fullscreenElement) void document.exitFullscreen();
          else closeReader();
          break;
        default:
          return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, goTo, rtl, continuous, pageCount, toggleFullscreen, double, setReaderPrefs, toggleDirection, cycleFit, panel, zoom.s, showChrome, reveal, conceal, ready, toggleMark]);

  // Touch, pen and mouse: taps on the edges turn pages, the middle shows the controls,
  // swipes turn pages, pinch and double-tap zoom.
  const gesture = useRef<{
    pointers: Map<number, { x: number; y: number }>;
    start: { x: number; y: number; t: number; zoom: Zoom } | null;
    pinch: { dist: number; mid: { x: number; y: number }; zoom: Zoom } | null;
    moved: boolean;
    lastTap: { x: number; y: number; t: number } | null;
    tapTimer: ReturnType<typeof setTimeout> | null;
  }>({ pointers: new Map(), start: null, pinch: null, moved: false, lastTap: null, tapTimer: null });
  const zoomable = !continuous && (fit === 'page' || fit === 'height');

  const clampZoom = useCallback((z: Zoom): Zoom => {
    const stage = stageRef.current;
    const spread = spreadRef.current;
    if (!stage || !spread || z.s <= 1) return NO_ZOOM;
    const maxX = Math.max(0, (spread.offsetWidth * z.s - stage.clientWidth) / 2);
    const maxY = Math.max(0, (spread.offsetHeight * z.s - stage.clientHeight) / 2);
    return { s: z.s, x: Math.max(-maxX, Math.min(maxX, z.x)), y: Math.max(-maxY, Math.min(maxY, z.y)) };
  }, []);

  const zoomAt = useCallback(
    (from: Zoom, s: number, px: number, py: number): Zoom => {
      const stage = stageRef.current!;
      const rect = stage.getBoundingClientRect();
      const mx = px - rect.left - rect.width / 2;
      const my = py - rect.top - rect.height / 2;
      const ns = Math.max(1, Math.min(MAX_ZOOM, s));
      const k = ns / from.s;
      return clampZoom({ s: ns, x: mx - k * (mx - from.x), y: my - k * (my - from.y) });
    },
    [clampZoom],
  );

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.reader-chrome, .reader-panel, .reader-end')) return;
    const g = gesture.current;
    g.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    if (g.pointers.size === 1) {
      g.start = { x: e.clientX, y: e.clientY, t: performance.now(), zoom };
      g.moved = false;
    } else if (g.pointers.size === 2 && zoomable) {
      const [a, b] = [...g.pointers.values()];
      g.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, zoom };
      g.moved = true;
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g.pointers.has(e.pointerId)) return;
    g.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (g.pinch && g.pointers.size >= 2) {
      const [a, b] = [...g.pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const scaled = zoomAt(g.pinch.zoom, g.pinch.zoom.s * (dist / Math.max(1, g.pinch.dist)), g.pinch.mid.x, g.pinch.mid.y);
      setZoom(clampZoom({ ...scaled, x: scaled.x + (mid.x - g.pinch.mid.x), y: scaled.y + (mid.y - g.pinch.mid.y) }));
      return;
    }
    if (!g.start) return;
    const dx = e.clientX - g.start.x;
    const dy = e.clientY - g.start.y;
    if (Math.hypot(dx, dy) > 8) g.moved = true;
    if (g.start.zoom.s > 1) setZoom(clampZoom({ s: g.start.zoom.s, x: g.start.zoom.x + dx, y: g.start.zoom.y + dy }));
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const g = gesture.current;
    const start = g.start;
    g.pointers.delete(e.pointerId);
    if (g.pinch) {
      if (g.pointers.size < 2) g.pinch = null;
      if (g.pointers.size === 0) {
        g.start = null;
        if (zoom.s < 1.05) setZoom(NO_ZOOM);
      }
      return;
    }
    g.start = null;
    if (!start || e.pointerType === 'mouse' && e.button !== 0) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const dt = performance.now() - start.t;
    if (start.zoom.s > 1) {
      if (!g.moved) handleTap(e.clientX, e.clientY);
      return;
    }
    if (g.moved) {
      if (!continuous && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4 && dt < 900) {
        const forward = dx < 0 !== rtl;
        go(forward ? 1 : -1);
        conceal();
      }
      return;
    }
    handleTap(e.clientX, e.clientY);
  };

  const handleTap = (x: number, y: number) => {
    const g = gesture.current;
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const rel = (x - rect.left) / rect.width;
    const now = performance.now();
    const isDouble = g.lastTap && now - g.lastTap.t < 300 && Math.hypot(x - g.lastTap.x, y - g.lastTap.y) < 40;
    if (isDouble && zoomable) {
      if (g.tapTimer) clearTimeout(g.tapTimer);
      g.tapTimer = null;
      g.lastTap = null;
      setZoom(zoom.s > 1 ? NO_ZOOM : zoomAt(zoom, 2.5, x, y));
      return;
    }
    g.lastTap = { x, y, t: now };
    if (zoom.s > 1) return;
    if (!continuous && rel < 0.3) {
      go(rtl ? 1 : -1);
      conceal();
      return;
    }
    if (!continuous && rel > 0.7) {
      go(rtl ? -1 : 1);
      conceal();
      return;
    }
    // The middle of the page shows or hides the controls.
    if (g.tapTimer) clearTimeout(g.tapTimer);
    g.tapTimer = setTimeout(() => {
      g.tapTimer = null;
      setPanel(null);
      toggleChrome();
    }, zoomable ? 260 : 0);
  };

  const onWheel = (e: React.WheelEvent) => {
    if (!zoomable) return;
    if (e.ctrlKey) {
      e.preventDefault();
      setZoom((z) => zoomAt(z, z.s * Math.exp(-e.deltaY / 200), e.clientX, e.clientY));
    } else if (zoom.s > 1) {
      setZoom((z) => clampZoom({ ...z, x: z.x - e.deltaX, y: z.y - e.deltaY }));
    }
  };

  // Keep the browser's own page zoom out of the way while pinching inside the reader.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const stop = (e: Event) => e.preventDefault();
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault();
    };
    el.addEventListener('gesturestart', stop);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('gesturestart', stop);
      el.removeEventListener('wheel', wheel);
    };
  }, [ready, continuous]);

  const { next, skipped } = nextInSeries(series, comic);
  // Read as part of a storyline or reading list: the next issue is the next one in its order.
  const loc = useLocation();
  const context =
    loc.context ??
    (loc.route.name === 'storylineDetail'
      ? ({ kind: 'storyline', key: loc.route.key } as const)
      : loc.route.name === 'listDetail'
        ? ({ kind: 'list', id: loc.route.id } as const)
        : null);
  const inContext = useStore((s) =>
    context?.kind === 'storyline' ? s.library.storylinesByKey.get(context.key) : context?.kind === 'list' ? s.library.listsById.get(context.id) : undefined,
  );
  const inStoryline = inContext ? nextInStoryline(inContext, comic.id) : null;
  // Only when this issue is in it (the series' next issue may not be).
  const storyline = inStoryline ? inContext : undefined;
  const storylineNext = inStoryline?.next ?? null;

  // Near the end, the next issue downloads quietly so it opens at once.
  const upNext = storylineNext ?? next;
  const nearEnd = ready && pageCount > 0 && lastVisible >= pageCount - 4;
  const cacheMB = useStore((s) => s.local.archiveCacheMB);
  useEffect(() => {
    if (nearEnd && upNext) void prefetchComic(upNext.file, cacheMB);
  }, [nearEnd, upNext, cacheMB]);
  const cover = coverUrl(comic.file.hash);
  const title = `${comic.seriesName} ${issueLabel(comic)}`;
  const pageLabel = current.length > 1 ? `${current[0] + 1}–${current[current.length - 1] + 1}` : `${current[0] + 1}`;

  return (
    <div
      ref={rootRef}
      className={`reader reader-bg-${prefs.background}${showChrome ? ' chrome-on' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`Reading ${title}`}
      tabIndex={-1}
      onPointerMove={onHover}
      onPointerLeave={(e) => e.pointerType !== 'touch' && leaveEdge()}
    >
      {!ready ? (
        <ReaderLoading status={status} cover={cover} title={title} fileSize={comic.file.size} onConfirm={confirmOpen} />
      ) : continuous ? (
        <ContinuousPages
          pageCount={pageCount}
          pages={pages}
          dims={dims}
          requestPage={requestPage}
          startPage={page}
          onPage={(p) => {
            setPage(p);
            recordPage(comic.id, p, pageCount);
          }}
          onTap={toggleChrome}
          onEnd={() => setEnded(true)}
        />
      ) : (
        <div
          ref={stageRef}
          className={`stage fit-${fit}${double ? ' is-double' : ''}${zoom.s > 1 ? ' is-zoomed' : ''}${zoomable ? ' is-zoomable' : ''}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={onWheel}
          style={{ ['--n' as string]: current.length }}
        >
          <div
            ref={spreadRef}
            className="spread"
            dir={rtl ? 'rtl' : 'ltr'}
            style={zoom.s > 1 ? { transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})` } : undefined}
          >
            {current.map((i) => (
              <PageImage key={i} page={pages[i]} index={i} pageCount={pageCount} extract={extract} />
            ))}
          </div>
        </div>
      )}

      <div
        ref={topBarRef}
        className="reader-chrome reader-top"
        onPointerDown={(e) => e.pointerType !== 'mouse' && reveal(4000)}
        onFocus={() => reveal(4000)}
      >
        <button type="button" className="reader-btn" onClick={closeReader} aria-label="Close reader">
          <Icon name="left" />
        </button>
        <div className="reader-title">
          <strong>{title}</strong>
          {comic.title ? <span>{comic.title}</span> : null}
        </div>
        <div className="reader-tools">
          <button
            type="button"
            className={`reader-btn reader-mark${markedHere.length ? ' is-marked' : ''}`}
            onClick={toggleMark}
            aria-label={markedHere.length ? `Remove the bookmark on page ${markedHere[0] + 1}` : `Bookmark page ${current[0] + 1}`}
            aria-pressed={markedHere.length > 0}
            disabled={!ready}
          >
            <Icon name="bookmark" />
          </button>
          <button type="button" className="reader-btn" onClick={() => setPanel(panel === 'grid' ? null : 'grid')} aria-label="All pages" aria-pressed={panel === 'grid'} disabled={!ready}>
            <Icon name="grid" />
          </button>
          <button type="button" className="reader-btn" onClick={() => setPanel(panel === 'settings' ? null : 'settings')} aria-label="Reading options" aria-pressed={panel === 'settings'}>
            <Icon name="settings" />
          </button>
          {document.fullscreenEnabled ? (
            <button type="button" className="reader-btn" onClick={toggleFullscreen} aria-label={fullscreen ? 'Leave full screen' : 'Full screen'}>
              <Icon name={fullscreen ? 'exitFullscreen' : 'fullscreen'} />
            </button>
          ) : null}
        </div>
      </div>

      {ready && !continuous ? (
        <div
          ref={bottomBarRef}
          className="reader-chrome reader-bottom"
          onPointerDown={(e) => e.pointerType !== 'mouse' && reveal(4000)}
          onFocus={() => reveal(4000)}
        >
          <button type="button" className="reader-btn" onClick={() => go(rtl ? 1 : -1)} aria-label={rtl ? 'Next page' : 'Previous page'}>
            <Icon name="left" />
          </button>
          <input
            className="scrubber"
            type="range"
            min={0}
            max={Math.max(0, pageCount - 1)}
            value={rtl ? pageCount - 1 - current[0] : current[0]}
            onChange={(e) => {
              const v = parseInt(e.target.value, 10);
              goTo(rtl ? pageCount - 1 - v : v);
            }}
            aria-label="Page"
            aria-valuetext={`Page ${current[0] + 1} of ${pageCount}`}
          />
          <span className="reader-count">
            {pageLabel} <span className="muted">/ {pageCount}</span>
          </span>
          <button type="button" className="reader-btn" onClick={() => go(rtl ? -1 : 1)} aria-label={rtl ? 'Previous page' : 'Next page'}>
            <Icon name="right" />
          </button>
        </div>
      ) : null}

      {panel === 'settings' ? (
        <ReaderSettings
          prefs={prefs}
          rtl={rtl}
          onPrefs={(p) => {
            setReaderPrefs(p);
            setZoom(NO_ZOOM);
          }}
          onDirection={toggleDirection}
          onClose={() => setPanel(null)}
        />
      ) : null}

      {panel === 'grid' && ready ? (
        <PageGrid
          pageCount={pageCount}
          pages={pages}
          requestPage={requestPage}
          current={current}
          marked={marked}
          onPick={(p) => {
            goTo(p);
            setPanel(null);
          }}
          onClose={() => setPanel(null)}
        />
      ) : null}

      {/* Full screen shows only the reader, so it needs its own toasts (a bookmark, say). */}
      {fullscreen ? <ToastHost inDialog /> : null}

      {ended ? (
        <div className="reader-end" role="region" aria-label="End of issue">
          <div className="reader-end-card">
            <p className="reader-end-kicker">Finished</p>
            <h2>{title}</h2>
            <div className="reader-end-rate">
              <span>Rate it</span>
              <StarInput
                value={comic.rating}
                label={`Rate ${title}`}
                onChange={(v) => {
                  setIssueNotes([{ key: comic.noteKey, fileId: comic.id, current: comic.note }], { rating: v });
                  toast(v ? `Rated ${ratingText(v)}` : 'Rating cleared');
                }}
              />
            </div>
            {storyline ? (
              storylineNext ? (
                <>
                  {inStoryline!.skipped.length ? (
                    <p className="reader-end-note">
                      {inStoryline!.skipped.length === 1
                        ? `${gapLabel(inStoryline!.skipped[0])} comes next in ${storyline.name}, and it isn’t in your collection.`
                        : `${inStoryline!.skipped.length} issues of ${storyline.name} come before the next one you have: ${inStoryline!.skipped.slice(0, 3).map(gapLabel).join(', ')}${inStoryline!.skipped.length > 3 ? '…' : ''}`}
                    </p>
                  ) : null}
                  <button type="button" className="button button-primary button-large" onClick={() => replaceReader(storylineNext.id)} autoFocus>
                    Next in {storyline.name}: {storylineNext.seriesName} {issueLabel(storylineNext)}
                  </button>
                </>
              ) : (
                <p className="reader-end-note">That’s the last issue of {storyline.name} in your collection.</p>
              )
            ) : null}
            {next && next.id !== storylineNext?.id ? (
              <>
                {skipped.length && !storyline ? (
                  <p className="reader-end-note">
                    {skipped.length === 1 ? `#${skipped[0]} isn’t in your collection.` : `#${skipped[0]} to #${skipped[skipped.length - 1]} aren’t in your collection.`}
                  </p>
                ) : null}
                <button type="button" className={`button button-large${storyline ? '' : ' button-primary'}`} onClick={() => replaceReader(next.id)} autoFocus={!storyline}>
                  {storyline ? `Next in ${series?.name ?? 'the series'}: ` : 'Read '}
                  {issueLabel(next)}
                  {next.title ? `: ${next.title}` : ''}
                </button>
              </>
            ) : !storyline && series && series.comics.length > 1 ? (
              <p className="reader-end-note">That’s the last issue of {series.name} in your collection.</p>
            ) : null}
            <div className="button-row">
              <button type="button" className="button" onClick={() => goTo(0)}>
                Start over
              </button>
              {series ? (
                <a
                  className="button"
                  href={routeHref({ name: 'seriesDetail', key: series.key })}
                  onClick={(e) => {
                    e.preventDefault();
                    window.location.hash = routeHref({ name: 'seriesDetail', key: series.key });
                  }}
                >
                  Back to {series.name}
                </a>
              ) : null}
              <button type="button" className="button" onClick={closeReader}>
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function PageImage({ page, index, pageCount, extract }: { page: LoadedPage | null; index: number; pageCount: number; extract: { done: number; total: number } | null }) {
  if (!page) {
    return (
      <div className="page-wait" aria-label={`Page ${index + 1} loading`}>
        <span className="spinner" aria-hidden="true" />
        {extract && extract.done < extract.total ? (
          <span className="page-wait-text">
            Unpacking {extract.done} of {extract.total}
          </span>
        ) : null}
      </div>
    );
  }
  const wide = page.width > page.height * 1.05;
  return (
    <img
      className={`page-img${wide ? ' is-wide' : ''}`}
      src={page.url}
      alt={`Page ${index + 1} of ${pageCount}`}
      draggable={false}
      decoding="async"
      width={page.width || undefined}
      height={page.height || undefined}
    />
  );
}

function ReaderLoading({
  status,
  cover,
  title,
  fileSize,
  onConfirm,
}: {
  status: ReturnType<typeof useComicArchive>['status'];
  cover: string | undefined;
  title: string;
  fileSize: number;
  onConfirm: () => void;
}) {
  return (
    <div className="reader-loading">
      {cover ? <img className="reader-loading-cover" src={cover} alt="" /> : null}
      <div className="reader-message" role="status">
        <h2>{title}</h2>
        {status.phase === 'downloading' ? (
          <>
            <div className="meter meter-light" role="progressbar" aria-valuemin={0} aria-valuemax={status.total || fileSize} aria-valuenow={status.loaded}>
              <span style={{ width: `${Math.round((status.loaded / Math.max(1, status.total || fileSize)) * 100)}%` }} />
            </div>
            <p>
              Downloading {bytes(status.loaded)} of {bytes(status.total || fileSize)}
            </p>
          </>
        ) : status.phase === 'confirm' ? (
          <>
            <p>
              This comic is {bytes(status.size)}. Opening a file this big can take more memory than a phone browser allows, which may close the tab. It’s
              safer on a computer.
            </p>
            <div className="button-row">
              <button type="button" className="button button-primary" onClick={onConfirm} autoFocus>
                Open anyway
              </button>
              <button type="button" className="button" onClick={closeReader}>
                Cancel
              </button>
            </div>
          </>
        ) : status.phase === 'error' ? (
          <>
            <p className="reader-error">{status.message}</p>
            <div className="button-row">
              <button type="button" className="button" onClick={() => window.location.reload()}>
                Try again
              </button>
              <button type="button" className="button" onClick={closeReader}>
                Close
              </button>
            </div>
          </>
        ) : (
          <p>Opening</p>
        )}
      </div>
    </div>
  );
}

/** A reader panel takes focus when it opens and hands it back to its button when it closes. */
function usePanelFocus(ref: React.RefObject<HTMLDivElement | null>, first: string) {
  useEffect(() => {
    const restore = rememberFocus();
    const panel = ref.current;
    (panel?.querySelector<HTMLElement>(first) ?? panel?.querySelector<HTMLElement>('button'))?.focus();
    return () => {
      setTimeout(restore, 0);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}

function ReaderSettings({
  prefs,
  rtl,
  onPrefs,
  onDirection,
  onClose,
}: {
  prefs: ReaderPrefs;
  rtl: boolean;
  onPrefs: (p: Partial<ReaderPrefs>) => void;
  onDirection: () => void;
  onClose: () => void;
}) {
  const layouts: Array<[LayoutMode | 'continuous', string]> = [
    ['auto', 'Auto'],
    ['single', 'One page'],
    ['double', 'Two pages'],
    ['continuous', 'Scroll'],
  ];
  const fits: Array<[FitMode, string]> = [
    ['page', 'Page'],
    ['width', 'Width'],
    ['height', 'Height'],
    ['original', 'Actual'],
  ];
  const activeLayout = prefs.continuous ? 'continuous' : prefs.layout;
  const ref = useRef<HTMLDivElement>(null);
  usePanelFocus(ref, '[role="radio"][aria-checked="true"]');
  return (
    <div ref={ref} className="reader-panel" role="dialog" aria-label="Reading options">
      <div className="reader-panel-head">
        <h2>Reading options</h2>
        <button type="button" className="reader-btn" onClick={onClose} aria-label="Close options">
          <Icon name="close" />
        </button>
      </div>
      <div className="reader-option">
        <span>Layout</span>
        <div className="segmented segmented-dark" role="radiogroup" aria-label="Layout">
          {layouts.map(([v, t]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={activeLayout === v}
              className={activeLayout === v ? 'is-on' : ''}
              onClick={() => onPrefs(v === 'continuous' ? { continuous: true } : { layout: v, continuous: false })}
            >
              {t}
            </button>
          ))}
        </div>
      </div>
      <div className="reader-option">
        <span>Fit</span>
        <div className="segmented segmented-dark" role="radiogroup" aria-label="Fit">
          {fits.map(([v, t]) => (
            <button key={v} type="button" role="radio" aria-checked={prefs.fit === v} className={prefs.fit === v ? 'is-on' : ''} disabled={prefs.continuous} onClick={() => onPrefs({ fit: v })}>
              {t}
            </button>
          ))}
        </div>
      </div>
      <div className="reader-option">
        <span>Direction</span>
        <div className="segmented segmented-dark" role="radiogroup" aria-label="Reading direction">
          <button type="button" role="radio" aria-checked={!rtl} className={!rtl ? 'is-on' : ''} onClick={() => rtl && onDirection()}>
            Left to right
          </button>
          <button type="button" role="radio" aria-checked={rtl} className={rtl ? 'is-on' : ''} onClick={() => !rtl && onDirection()}>
            Right to left
          </button>
        </div>
      </div>
      <div className="reader-option">
        <span>Background</span>
        <div className="segmented segmented-dark" role="radiogroup" aria-label="Background">
          {(
            [
              ['ink', 'Black'],
              ['slate', 'Grey'],
              ['paper', 'White'],
            ] as const
          ).map(([v, t]) => (
            <button key={v} type="button" role="radio" aria-checked={prefs.background === v} className={prefs.background === v ? 'is-on' : ''} onClick={() => onPrefs({ background: v })}>
              {t}
            </button>
          ))}
        </div>
      </div>
      <p className="reader-keys">
        Keys: <kbd>←</kbd> <kbd>→</kbd> turn, <kbd>Esc</kbd> controls (twice leaves full screen), <kbd>B</kbd> bookmark, <kbd>G</kbd> all pages, <kbd>F</kbd> full screen, <kbd>D</kbd> pages,{' '}
        <kbd>Z</kbd> fit, <kbd>M</kbd> direction
      </p>
    </div>
  );
}

function PageThumb({
  index,
  page,
  requestPage,
  active,
  marked,
  onPick,
}: {
  index: number;
  page: LoadedPage | null;
  requestPage: (i: number) => Promise<LoadedPage> | null;
  active: boolean;
  marked: boolean;
  onPick: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (page || !ref.current) return;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) {
        void requestPage(index)?.catch(() => undefined);
        io.disconnect();
      }
    });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [page, index, requestPage]);
  return (
    <button
      ref={ref}
      type="button"
      className={`page-thumb${active ? ' is-current' : ''}${marked ? ' is-marked' : ''}`}
      onClick={onPick}
      aria-label={`Page ${index + 1}${marked ? ', bookmarked' : ''}`}
      aria-current={active ? 'page' : undefined}
    >
      {page ? <img src={page.url} alt="" loading="lazy" decoding="async" /> : <span className="page-thumb-wait" />}
      {marked ? <span className="ribbon" aria-hidden="true" /> : null}
      <span className="page-thumb-num">{index + 1}</span>
    </button>
  );
}

function PageGrid({
  pageCount,
  pages,
  requestPage,
  current,
  marked,
  onPick,
  onClose,
}: {
  pageCount: number;
  pages: Array<LoadedPage | null>;
  requestPage: (i: number) => Promise<LoadedPage> | null;
  current: number[];
  marked: Set<number>;
  onPick: (p: number) => void;
  onClose: () => void;
}) {
  const marks = [...marked].filter((p) => p < pageCount).sort((a, b) => a - b);
  const ref = useRef<HTMLDivElement>(null);
  usePanelFocus(ref, '.page-thumb.is-current');
  return (
    <div ref={ref} className="reader-panel reader-grid" role="dialog" aria-label="All pages">
      <div className="reader-panel-head">
        <h2>{pageCount} pages</h2>
        <button type="button" className="reader-btn" onClick={onClose} aria-label="Close page list">
          <Icon name="close" />
        </button>
      </div>
      {marks.length ? (
        <div className="reader-marks" role="group" aria-label="Bookmarks">
          <span className="reader-marks-label">Bookmarks</span>
          {marks.map((p) => (
            <button key={p} type="button" className="chip chip-dark" onClick={() => onPick(p)}>
              Page {p + 1}
            </button>
          ))}
        </div>
      ) : null}
      <div className="page-thumbs">
        {Array.from({ length: pageCount }, (_, i) => (
          <PageThumb key={i} index={i} page={pages[i] ?? null} requestPage={requestPage} active={current.includes(i)} marked={marked.has(i)} onPick={() => onPick(i)} />
        ))}
      </div>
    </div>
  );
}

function ContinuousPages({
  pageCount,
  pages,
  dims,
  requestPage,
  startPage,
  onPage,
  onTap,
  onEnd,
}: {
  pageCount: number;
  pages: Array<LoadedPage | null>;
  dims: Array<PageDims | null>;
  requestPage: (i: number) => Promise<LoadedPage> | null;
  startPage: number;
  onPage: (p: number) => void;
  onTap: () => void;
  onEnd: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const reported = useRef(startPage);
  const onPageRef = useRef(onPage);
  onPageRef.current = onPage;

  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const loader = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) void requestPage(Number((e.target as HTMLElement).dataset.index))?.catch(() => undefined);
      },
      { root, rootMargin: '1600px 0px' },
    );
    const tracker = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            const i = Number((e.target as HTMLElement).dataset.index);
            if (i !== reported.current) {
              reported.current = i;
              onPageRef.current(i);
            }
          }
        }
      },
      { root, rootMargin: '-45% 0px -45% 0px' },
    );
    root.querySelectorAll('[data-index]').forEach((el) => {
      loader.observe(el);
      tracker.observe(el);
    });
    root.querySelector<HTMLElement>(`[data-index="${startPage}"]`)?.scrollIntoView({ block: 'start' });
    return () => {
      loader.disconnect();
      tracker.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageCount, requestPage]);

  return (
    <div
      ref={scroller}
      className="continuous"
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('button')) onTap();
      }}
      onScroll={(e) => {
        const el = e.currentTarget;
        if (el.scrollHeight - el.scrollTop - el.clientHeight < 4) onEnd();
      }}
    >
      {Array.from({ length: pageCount }, (_, i) => {
        const p = pages[i];
        const d = dims[i];
        return (
          <div key={i} className="continuous-page" data-index={i} style={{ aspectRatio: d && d.width ? `${d.width} / ${d.height}` : '2 / 3' }}>
            {p ? <img src={p.url} alt={`Page ${i + 1} of ${pageCount}`} draggable={false} decoding="async" /> : <span className="spinner" aria-hidden="true" />}
          </div>
        );
      })}
    </div>
  );
}
