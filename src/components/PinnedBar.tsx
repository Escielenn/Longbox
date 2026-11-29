/**
 * A thin bar that pins itself under the masthead once a page's own toolbar
 * has scrolled out of sight, so its main controls (Select, sort) are still
 * in reach halfway down a long list. It sits over the page rather than in
 * it, so showing and hiding it never moves the list (scroll positions saved
 * for Back stay right).
 */
import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { Icon } from './Icon';

/** Where the masthead ends on screen, so the bar knows when the toolbar has gone under it. */
function mastheadBottom(): number {
  return document.querySelector('.masthead')?.getBoundingClientRect().bottom ?? 0;
}

/** True once the bottom of `watch` has scrolled up past the masthead. */
export function usePinned(watch: RefObject<HTMLElement | null>): boolean {
  const [pinned, setPinned] = useState(false);
  useEffect(() => {
    let frame = 0;
    const check = () => {
      frame = 0;
      const el = watch.current;
      setPinned(!!el && el.getBoundingClientRect().bottom <= mastheadBottom());
    };
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    check();
    window.addEventListener('scroll', soon, { passive: true });
    window.addEventListener('resize', soon);
    return () => {
      window.removeEventListener('scroll', soon);
      window.removeEventListener('resize', soon);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [watch]);
  return pinned;
}

export function PinnedBar({ shown, label, title, children }: { shown: boolean; label: string; title: ReactNode; children: ReactNode }) {
  return (
    <div className={`pinned-bar${shown ? ' is-shown' : ''}`} role="region" aria-label={label} aria-hidden={!shown} inert={!shown}>
      <div className="pinned-bar-inner">
        <span className="pinned-bar-title">{title}</span>
        <div className="pinned-bar-tools">
          {children}
          <button
            type="button"
            className="button button-quiet pinned-bar-top"
            onClick={() => window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}
            aria-label="Back to the top"
          >
            <Icon name="up" size={16} /> <span className="pinned-bar-top-text">Top</span>
          </button>
        </div>
      </div>
    </div>
  );
}
