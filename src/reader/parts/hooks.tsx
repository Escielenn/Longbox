/** The reader's hooks: the window size, keeping the screen awake, and focus for its panels. */
import { rememberFocus } from '../../lib/focus';
import { useEffect, useState } from 'react';

export function useViewport() {
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return size;
}

export function useWakeLock(active: boolean) {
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

/** A reader panel takes focus when it opens and hands it back to its button when it closes. */
export function usePanelFocus(ref: React.RefObject<HTMLDivElement | null>, first: string) {
  useEffect(() => {
    const restore = rememberFocus();
    const panel = ref.current;
    (panel?.querySelector<HTMLElement>(first) ?? panel?.querySelector<HTMLElement>('button'))?.focus();
    return () => {
      setTimeout(restore, 0);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}
