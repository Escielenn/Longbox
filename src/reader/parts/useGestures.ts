/**
 * Touch, pen and mouse on the page: taps on the edges turn pages, the middle shows the
 * controls, swipes turn pages, pinch and double-tap zoom, and Ctrl+wheel zooms too.
 */
import { MAX_ZOOM, NO_ZOOM, type Zoom } from './pages';
import { useCallback, useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';

export interface GestureOptions {
  stageRef: RefObject<HTMLDivElement | null>;
  spreadRef: RefObject<HTMLDivElement | null>;
  zoom: Zoom;
  setZoom: Dispatch<SetStateAction<Zoom>>;
  zoomable: boolean;
  continuous: boolean;
  rtl: boolean;
  ready: boolean;
  go(delta: 1 | -1): void;
  conceal(): void;
  toggleChrome(): void;
  closePanel(): void;
}

export function useGestures({ stageRef, spreadRef, zoom, setZoom, zoomable, continuous, rtl, ready, go, conceal, toggleChrome, closePanel }: GestureOptions) {
  const gesture = useRef<{
    pointers: Map<number, { x: number; y: number }>;
    start: { x: number; y: number; t: number; zoom: Zoom } | null;
    pinch: { dist: number; mid: { x: number; y: number }; zoom: Zoom } | null;
    moved: boolean;
    lastTap: { x: number; y: number; t: number } | null;
    tapTimer: ReturnType<typeof setTimeout> | null;
  }>({ pointers: new Map(), start: null, pinch: null, moved: false, lastTap: null, tapTimer: null });

  const clampZoom = useCallback((z: Zoom): Zoom => {
    const stage = stageRef.current;
    const spread = spreadRef.current;
    if (!stage || !spread || z.s <= 1) return NO_ZOOM;
    const maxX = Math.max(0, (spread.offsetWidth * z.s - stage.clientWidth) / 2);
    const maxY = Math.max(0, (spread.offsetHeight * z.s - stage.clientHeight) / 2);
    return { s: z.s, x: Math.max(-maxX, Math.min(maxX, z.x)), y: Math.max(-maxY, Math.min(maxY, z.y)) };
  }, [stageRef, spreadRef]);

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
    [clampZoom, stageRef],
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
      closePanel();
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
  }, [ready, continuous]); // eslint-disable-line react-hooks/exhaustive-deps

  return { onPointerDown, onPointerMove, onPointerUp, onWheel };
}
