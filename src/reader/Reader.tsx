/** The comic reader: a page or spread at a time (or one long scroll), with its controls, panels and end card. */
import { useNotesEnabled } from '../components/Annotations';
import { Icon } from '../components/Icon';
import { toast, ToastHost } from '../components/Toast';
import { makeCrop } from '../lib/annotationImages';
import { coverUrl } from '../lib/covers';
import { issueLabel } from '../lib/format';
import { nextInStoryline, type Comic, type Series } from '../lib/library';
import { clearReaderPage, closeReader, readerOpenedFrom, useLocation } from '../router';
import { useStore, type FitMode } from '../store/store';
import { computeViews, viewIndexOf, type PageDims } from './layout';
import { PageGrid } from './parts/PageGrid';
import { ReaderEnd, nextInSeries } from './parts/ReaderEnd';
import { ReaderLoading } from './parts/ReaderLoading';
import { ReaderSettings } from './parts/ReaderSettings';
import { useViewport, useWakeLock } from './parts/hooks';
import { ContinuousPages, NO_ZOOM, PageImage, type Zoom } from './parts/pages';
import { useChrome, useFullscreen } from './parts/useChrome';
import { useGestures } from './parts/useGestures';
import { useReaderKeyboard, type ReaderPanel } from './parts/useReaderKeyboard';
import { cancelPrefetches, prefetchComic } from './prefetch';
import { ReaderKeys } from './parts/ReaderKeys';
import { NoteLayer } from './parts/NoteLayer';
import { NoteRelocationBar, useNoteRelocation } from './parts/NoteRelocation';
import { ReaderNotes, useIssueBoxes, type DrawnRegion } from './parts/ReaderNotes';
import type { NoteRect } from '../lib/types';
import { useComicArchive } from './useComicArchive';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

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
  const { status, pageCount, pages, requestPage, extract, confirmOpen } = useComicArchive(comic.file);
  const vp = useViewport();

  // A bookmark says where to open; otherwise pick up where you left off.
  const startPage = useMemo(() => startAt ?? (comic.reading && !comic.reading.read ? comic.reading.page : 0), [comic.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => clearReaderPage(), []);
  const [page, setPage] = useState(startPage);
  const [ended, setEnded] = useState(false);
  const [panel, setPanel] = useState<ReaderPanel>(null);
  const [zoom, setZoom] = useState<Zoom>(NO_ZOOM);
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  // Notes: the boxes on the page stay hidden until asked for.
  const notesOn = useNotesEnabled();
  const [showBoxes, setShowBoxes] = useState(() => !!prefs.noteBoxes);
  const [drawing, setDrawing] = useState(false);
  // The box being drawn is around a balloon to quote.
  const [quoting, setQuoting] = useState(false);
  const [drawn, setDrawn] = useState<DrawnRegion | null>(null);
  const [selectedNote, setSelectedNote] = useState<string | null>(null);
  const issueNotes = useIssueBoxes(comic);
  const relocation = useNoteRelocation(comic, status.phase === 'ready', pageCount, pages, requestPage);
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

  const { chrome, topBarRef, bottomBarRef, reveal, conceal, toggleChrome, leaveEdge, onHover } = useChrome(rootRef, ready);
  const showChrome = chrome || !!panel || ended || !ready;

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

  const { fullscreen, toggleFullscreen } = useFullscreen(rootRef, reveal);

  const toggleBoxes = useCallback(() => setShowBoxes((v) => !v), []);
  // A box just drawn: its image is cut from the page at once, then the panel asks for its note.
  const onDrawn = useCallback(
    (p: number, rect: NoteRect) => {
      setDrawing(false);
      setPanel('notes');
      const src = pages[p]?.url;
      setDrawn((old) => {
        if (old?.crop) URL.revokeObjectURL(old.crop.url);
        return { page: p, rect, crop: null, quote: quoting };
      });
      if (!src) return;
      void makeCrop(src, rect)
        .then((blob) => setDrawn((d) => (d && d.page === p && d.rect === rect ? { ...d, crop: { blob, url: URL.createObjectURL(blob) } } : d)))
        .catch(() => undefined);
    },
    [pages, quoting],
  );
  const clearDrawn = useCallback(() => {
    setDrawn((old) => {
      if (old?.crop) URL.revokeObjectURL(old.crop.url);
      return null;
    });
  }, []);
  // Esc stops drawing before it does anything else; turning notes off stops it too.
  useEffect(() => {
    if (!drawing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setDrawing(false);
      setPanel('notes');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [drawing]);
  useEffect(() => {
    if (!notesOn) {
      setDrawing(false);
      if (panel === 'notes') setPanel(null);
    }
  }, [notesOn, panel]);
  // The page is clear while you draw: the notes panel comes back with the box.
  const startDrawing = useCallback((on: boolean, quote = false) => {
    setDrawing(on);
    setQuoting(on && quote);
    if (on) setPanel(null);
  }, []);
  const startQuote = useCallback(() => {
    clearDrawn();
    startDrawing(true, true);
  }, [clearDrawn, startDrawing]);
  const layerFor = (i: number) =>
    notesOn ? (
      <NoteLayer
        page={i}
        boxes={issueNotes.boxes.get(i) ?? []}
        show={showBoxes}
        selected={selectedNote}
        drawing={drawing}
        onDrawn={onDrawn}
        onPick={(id) => {
          setSelectedNote(id);
          setPanel('notes');
        }}
      />
    ) : undefined;

  const cycleFit = useCallback(() => {
    const order: FitMode[] = ['page', 'width', 'height', 'original'];
    setReaderPrefs({ fit: order[(order.indexOf(prefs.fit) + 1) % order.length] });
    setZoom(NO_ZOOM);
  }, [prefs.fit, setReaderPrefs]);

  const toggleDirection = useCallback(() => {
    if (series) setSeriesOverride(series.key, { manga: !rtl });
    else setReaderPrefs({ direction: rtl ? 'ltr' : 'rtl' });
  }, [series, rtl, setSeriesOverride, setReaderPrefs]);

  const typed = useReaderKeyboard({
    stageRef,
    go,
    goTo,
    rtl,
    continuous,
    double,
    ready,
    pageCount,
    panel,
    setPanel,
    zoom,
    setZoom,
    showChrome,
    reveal,
    conceal,
    toggleFullscreen,
    toggleDirection,
    cycleFit,
    toggleMark,
    setReaderPrefs,
    notesOn,
    toggleBoxes,
    startQuote,
  });

  const zoomable = !continuous && (fit === 'page' || fit === 'height');
  const { onPointerDown, onPointerMove, onPointerUp, onWheel } = useGestures({
    stageRef,
    spreadRef,
    zoom,
    setZoom,
    zoomable,
    continuous,
    rtl,
    ready,
    go,
    conceal,
    toggleChrome,
    closePanel: () => setPanel(null),
  });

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
  const notesHere = notesOn ? current.reduce((n, i) => n + (issueNotes.byPage.get(i)?.length ?? 0), 0) : 0;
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
          renderLayer={notesOn ? layerFor : undefined}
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
              <PageImage key={i} page={pages[i]} index={i} pageCount={pageCount} extract={extract} layer={layerFor(i)} />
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
          {notesOn ? (
            <button
              type="button"
              className={`reader-btn${notesHere ? ' has-notes' : ''}`}
              onClick={() => setPanel(panel === 'notes' ? null : 'notes')}
              aria-label={notesHere ? `Notes, ${notesHere} on this page` : 'Notes'}
              aria-pressed={panel === 'notes'}
              disabled={!ready}
            >
              <Icon name="edit" />
              {notesHere ? <span className="reader-btn-count" aria-hidden="true">{notesHere}</span> : null}
            </button>
          ) : null}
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

      {panel === 'keys' ? <ReaderKeys onClose={() => setPanel(null)} /> : null}

      {panel === 'notes' && ready && notesOn ? (
        <ReaderNotes
          comic={comic}
          current={current}
          pageSrc={(i) => pages[i]?.url ?? null}
          showBoxes={showBoxes}
          onShowBoxes={setShowBoxes}
          onDraw={startDrawing}
          drawn={drawn}
          onDrawnDone={clearDrawn}
          selected={selectedNote}
          onSelect={setSelectedNote}
          goTo={(p) => {
            if (!current.includes(p)) goTo(p);
          }}
          onClose={() => setPanel(null)}
        />
      ) : null}

      {ready && notesOn && !drawing ? <NoteRelocationBar pending={relocation.pending} resolve={relocation.resolve} goTo={goTo} /> : null}

      {drawing ? (
        <div className="reader-goto reader-drawing" role="status">
          <span>{quoting ? 'Drag a box around the balloon or caption to quote. Its note opens on the quotation.' : 'Drag a box over the part of the page the note is about.'}</span>
          <button
            type="button"
            className="button button-small"
            onClick={() => {
              setDrawing(false);
              setPanel('notes');
            }}
          >
            Stop
          </button>
        </div>
      ) : null}

      {panel === 'grid' && ready ? (
        <PageGrid
          pageCount={pageCount}
          pages={pages}
          requestPage={requestPage}
          current={current}
          marked={marked}
          noted={notesOn ? issueNotes.byPage : undefined}
          onPick={(p) => {
            goTo(p);
            setPanel(null);
          }}
          onClose={() => setPanel(null)}
        />
      ) : null}

      {typed != null ? (
        <div className="reader-goto" role="status">
          {Number(typed) >= 1 && Number(typed) <= pageCount ? (
            <>
              Page <strong>{typed}</strong> of {pageCount}: Enter to go there
            </>
          ) : (
            <>
              No page {typed}: this issue has {pageCount}
            </>
          )}
        </div>
      ) : null}

      {/* Full screen shows only the reader, so it needs its own toasts (a bookmark, say). */}
      {fullscreen ? <ToastHost inDialog /> : null}

      {ended ? (
        <ReaderEnd
          comic={comic}
          series={series}
          title={title}
          next={next}
          skipped={skipped}
          storyline={storyline}
          storylineNext={storylineNext}
          storylineSkipped={inStoryline?.skipped ?? []}
          onStartOver={() => goTo(0)}
        />
      ) : null}
    </div>
  );
}
