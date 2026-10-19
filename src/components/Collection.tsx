/**
 * Small pieces for the collector side of Longbox: star ratings, the
 * "in print" stamp and the bookmark ribbon on covers.
 */
import { useEffect, useRef, useState } from 'react';

const STAR = 'M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.85L12 16.9l-5.25 2.75 1-5.85L3.5 9.7l5.9-.9L12 3.5z';

export function ratingText(r: number): string {
  return `${r} ${r === 1 ? 'star' : 'stars'}`;
}

/** A read-only rating. */
export function Stars({ value, size = 13, label }: { value: number; size?: number; label?: string }) {
  return (
    <span className="stars" role="img" aria-label={label ?? `Rated ${value} out of 5`} style={{ ['--star' as string]: `${size}px` }}>
      {[1, 2, 3, 4, 5].map((k) => (
        <svg key={k} viewBox="0 0 24 24" aria-hidden="true" className={k <= Math.round(value) ? 'is-on' : undefined}>
          <path d={STAR} />
        </svg>
      ))}
    </span>
  );
}

const TOUCH_ONLY = '(hover: none) and (pointer: coarse)';

/** A phone or tablet with no mouse: tiny targets there are too easy to hit by accident. */
function useTouchOnly(): boolean {
  const [touch, setTouch] = useState(() => typeof matchMedia === 'function' && matchMedia(TOUCH_ONLY).matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia(TOUCH_ONLY);
    const on = () => setTouch(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return touch;
}

/**
 * Five stars to rate with. Picking the current rating again clears it.
 * Arrow keys move between stars, like any radio group. On a touch screen the
 * small row on tiles only shows the rating; you rate from the issue card.
 */
export function StarInput({
  value,
  onChange,
  label = 'Your rating',
  small = false,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  label?: string;
  /** The compact row on issue tiles. */
  small?: boolean;
}) {
  const group = useRef<HTMLDivElement>(null);
  const touchOnly = useTouchOnly();
  const current = value ?? 0;
  if (small && touchOnly) return current ? <Stars value={current} label={`Rated ${ratingText(current)}`} /> : null;
  const focusStar = (k: number) => group.current?.querySelector<HTMLButtonElement>(`[data-star="${k}"]`)?.focus();
  return (
    <div
      ref={group}
      className={`star-input${small ? ' is-small' : ''}${current ? ' is-rated' : ''}`}
      role="radiogroup"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
          e.preventDefault();
          const k = Math.min(5, current + 1);
          onChange(k);
          focusStar(k);
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
          e.preventDefault();
          const k = Math.max(1, current - 1);
          onChange(k);
          focusStar(k);
        } else if (e.key === 'Delete' || e.key === 'Backspace' || e.key === '0') {
          e.preventDefault();
          onChange(null);
        }
      }}
    >
      {[1, 2, 3, 4, 5].map((k) => (
        <button
          key={k}
          type="button"
          role="radio"
          data-star={k}
          aria-checked={current === k}
          aria-label={ratingText(k)}
          tabIndex={current ? (current === k ? 0 : -1) : k === 1 ? 0 : -1}
          className={k <= current ? 'is-on' : undefined}
          onClick={() => onChange(current === k ? null : k)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d={STAR} />
          </svg>
        </button>
      ))}
    </div>
  );
}

export function PrintStamp({ children = 'In print' }: { children?: React.ReactNode }) {
  return <span className="stamp">{children}</span>;
}

/** The ribbon on a cover that has bookmarks. */
export function Ribbon({ count }: { count: number }) {
  if (!count) return null;
  return (
    <span className="ribbon" title={count === 1 ? '1 bookmark' : `${count} bookmarks`}>
      <span className="visually-hidden">{count === 1 ? '1 bookmark' : `${count} bookmarks`}</span>
      <span aria-hidden="true">{count > 1 ? count : ''}</span>
    </span>
  );
}
