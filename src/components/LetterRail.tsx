/**
 * A to Z beside a long list (series, creators, characters): tap a letter to
 * jump to the first entry under it, or slide a finger (or the pointer) along
 * the rail to run through the list, as in Contacts. A letter with nothing
 * under it lands on the next one that has something.
 *
 * From the keyboard the rail is one stop: the arrow keys move along the
 * letters, and Enter jumps there and moves focus to that entry. Typing a
 * letter anywhere on the page (outside a text field) jumps too.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { letterAt, LETTERS, nearestLetter } from '../lib/letters';

/** The masthead stays at the top of the window; whatever a jump lands on goes just below it. */
function mastheadBottom(): number {
  const bottom = document.querySelector('.masthead')?.getBoundingClientRect().bottom ?? 0;
  // A page with a pinned toolbar shows it once you're down the list, so leave room for it too.
  const pinned = document.querySelector<HTMLElement>('.pinned-bar');
  return bottom + (pinned?.offsetHeight ?? 0);
}

function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** What takes focus after a jump: the entry itself when it's a link, else the first link in its group. */
function focusable(el: HTMLElement): HTMLElement {
  if (el.matches('a[href], button')) return el;
  return (el.closest('section') ?? el).querySelector<HTMLElement>('a[href], button') ?? el;
}

function typing(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  return !!el?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
}

export function LetterRail({
  present,
  target,
  label,
}: {
  /** Letters with something under them. */
  present: ReadonlySet<string>;
  /** The element a letter lands on: the first entry under it. */
  target: (letter: string) => HTMLElement | null;
  /** The rail's name for assistive tech, like "Jump to a letter in your series". */
  label: string;
}) {
  const rail = useRef<HTMLElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const [stop, setStop] = useState<string | null>(null);
  const [bubble, setBubble] = useState<{ letter: string; top: number; left: number } | null>(null);
  // Letters to a label: 1 shows every letter; on a rail too short for that, 2 shows every other one with dots between.
  const [step, setStep] = useState(1);
  const [left, setLeft] = useState<number | null>(null);
  const scrub = useRef<{ id: number; startY: number; active: boolean; last: string | null } | null>(null);
  const ignoreClicksUntil = useRef(0);
  const hideBubble = useRef<ReturnType<typeof setTimeout> | null>(null);

  const available = LETTERS.filter((l) => present.has(l));
  const tabStop = stop && present.has(stop) ? stop : (available[0] ?? null);

  // The rail stays put down the right of the page, in room the page leaves for it, so it never
  // moves under a finger as the list scrolls.
  useLayoutEffect(() => {
    const el = rail.current;
    const page = el?.closest<HTMLElement>('.page');
    if (!el || !page) return;
    page.classList.add('has-letter-rail');
    const place = () => setLeft(Math.round(page.getBoundingClientRect().right - el.offsetWidth));
    place();
    window.addEventListener('resize', place);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    ro?.observe(page);
    return () => {
      page.classList.remove('has-letter-rail');
      window.removeEventListener('resize', place);
      ro?.disconnect();
    };
  }, []);

  // Too short a rail for 27 legible letters (a phone on its side): some show as dots, still there to slide to.
  useEffect(() => {
    const el = rail.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const slot = el.clientHeight / LETTERS.length;
      setStep(slot >= 13 ? 1 : Math.ceil(14 / Math.max(1, slot)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(
    () => () => {
      if (hideBubble.current) clearTimeout(hideBubble.current);
    },
    [],
  );

  const jump = useCallback(
    (letter: string, how: { focus?: boolean; smooth?: boolean } = {}) => {
      const to = nearestLetter(letter, present);
      const el = to ? target(to) : null;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY - mastheadBottom() - 12;
      window.scrollTo({ top: Math.max(0, top), behavior: how.smooth && !reducedMotion() ? 'smooth' : 'auto' });
      if (how.focus) focusable(el).focus({ preventScroll: true });
    },
    [present, target],
  );

  // Typing a letter on the page jumps to it, unless it's going into a field or a dialog is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.key.length !== 1) return;
      const key = e.key.toUpperCase();
      if (!LETTERS.includes(key) || typing(e.target)) return;
      if (document.querySelector('[role="dialog"], [aria-modal="true"], dialog[open], [role="menu"]')) return;
      e.preventDefault();
      jump(key, { focus: true });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [jump]);

  const letterUnder = (clientY: number) => {
    const r = rail.current!.getBoundingClientRect();
    return letterAt((clientY - r.top) / Math.max(1, r.height));
  };

  const showBubble = (letter: string, clientY: number) => {
    if (hideBubble.current) clearTimeout(hideBubble.current);
    const r = rail.current!.getBoundingClientRect();
    setBubble({ letter, top: Math.min(Math.max(clientY, r.top + 30), r.bottom - 30) - 30, left: r.left - 76 });
  };

  const endScrub = (e: React.PointerEvent) => {
    const s = scrub.current;
    if (!s || s.id !== e.pointerId) return;
    scrub.current = null;
    if (s.active) {
      // The click a slide ends with isn't a tap on a letter.
      ignoreClicksUntil.current = performance.now() + 400;
      hideBubble.current = setTimeout(() => setBubble(null), 350);
      if (s.last) setStop(nearestLetter(s.last, present));
    } else if (e.type === 'pointerup') {
      // A tap on a letter with nothing under it (letters with something are buttons, and click).
      const l = letterUnder(e.clientY);
      if (!present.has(l)) jump(l, { smooth: true });
    }
  };

  const move = (by: number | 'first' | 'last', from: string) => {
    if (!available.length) return;
    const i = available.indexOf(from);
    const next = by === 'first' ? 0 : by === 'last' ? available.length - 1 : Math.min(available.length - 1, Math.max(0, i + by));
    const letter = available[next];
    setStop(letter);
    buttons.current.get(letter)?.focus();
  };

  if (!available.length) return null;
  return (
    <nav
      ref={rail}
      className={`letter-rail${step > 1 ? ' is-compact' : ''}`}
      style={left == null ? { visibility: 'hidden' } : { left }}
      aria-label={label}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        scrub.current = { id: e.pointerId, startY: e.clientY, active: false, last: null };
      }}
      onPointerMove={(e) => {
        const s = scrub.current;
        if (!s || s.id !== e.pointerId) return;
        if (!s.active) {
          // Still a tap until the pointer travels.
          if (Math.abs(e.clientY - s.startY) < 6) return;
          s.active = true;
          try {
            rail.current?.setPointerCapture(e.pointerId);
          } catch {
            /* the pointer already went */
          }
        }
        const l = letterUnder(e.clientY);
        showBubble(l, e.clientY);
        if (l !== s.last) {
          s.last = l;
          jump(l);
        }
      }}
      onPointerUp={endScrub}
      onPointerCancel={endScrub}
      onKeyDown={(e) => {
        const from = (e.target as HTMLElement).dataset.letter;
        if (!from) return;
        const keys: Record<string, number | 'first' | 'last'> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1, Home: 'first', End: 'last', PageDown: 5, PageUp: -5 };
        if (e.key in keys) {
          e.preventDefault();
          move(keys[e.key], from);
        }
      }}
    >
      {LETTERS.map((letter, i) => {
        const shown = i % step === 0 ? letter : '•';
        return present.has(letter) ? (
          <button
            key={letter}
            ref={(el) => {
              if (el) buttons.current.set(letter, el);
              else buttons.current.delete(letter);
            }}
            type="button"
            className="letter-rail-slot"
            data-letter={letter}
            tabIndex={letter === tabStop ? 0 : -1}
            aria-label={letter === '#' ? 'Numbers and symbols' : letter}
            onFocus={(e) => {
              setStop(letter);
              // A dot doesn't say which letter it is: show it beside the rail while it has the keyboard's focus.
              if (step > 1 && shown === '•' && e.currentTarget.matches(':focus-visible')) {
                const r = e.currentTarget.getBoundingClientRect();
                showBubble(letter, r.top + r.height / 2);
              }
            }}
            onBlur={() => {
              if (!scrub.current) setBubble(null);
            }}
            onClick={() => {
              if (performance.now() < ignoreClicksUntil.current) return;
              setStop(letter);
              jump(letter, { focus: true, smooth: true });
            }}
          >
            {shown}
          </button>
        ) : (
          <span key={letter} className="letter-rail-slot is-empty" aria-hidden="true">
            {shown}
          </span>
        );
      })}
      {bubble ? (
        <span className="letter-rail-bubble" aria-hidden="true" style={{ top: bubble.top, left: bubble.left }}>
          {bubble.letter}
        </span>
      ) : null}
    </nav>
  );
}
