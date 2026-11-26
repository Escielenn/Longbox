/**
 * The reader's controls stay out of the way while you read. They come back when you
 * press Escape, rest the pointer on the top or bottom edge (where they live),
 * tap the middle of the page or tab into them. Turning pages never does.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

export function useChrome(rootRef: RefObject<HTMLDivElement | null>, ready: boolean) {
  const [chrome, setChrome] = useState(true);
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
  }, [cancelHide, chromeFocused, rootRef]);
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

  return { chrome, topBarRef, bottomBarRef, reveal, conceal, toggleChrome, leaveEdge, onHover };
}

/** Full screen for the reader, and what it does to Escape and the controls. */
export function useFullscreen(rootRef: RefObject<HTMLDivElement | null>, reveal: (ms?: number) => void) {
  const [fullscreen, setFullscreen] = useState(false);
  const toggleFullscreen = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.().catch(() => undefined);
  }, [rootRef]);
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
  return { fullscreen, toggleFullscreen };
}
