import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from './Icon';

export interface MenuItem {
  label: string;
  icon?: IconName;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
}

/** A small popover menu anchored to its trigger button. */
export function Menu({ label, items, trigger, align = 'end' }: { label: string; items: Array<MenuItem | null | false>; trigger?: ReactNode; align?: 'start' | 'end' }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const list = items.filter(Boolean) as MenuItem[];

  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const width = 240;
    const height = list.length * 44 + 12;
    let left = align === 'end' ? r.right - width : r.left;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    let top = r.bottom + 6;
    if (top + height > window.innerHeight - 8) top = Math.max(8, r.top - height - 6);
    setPos({ top, left });
  }, [open, align, list.length]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false);
    };
    // The menu pattern: arrows (and Home, End) move between items, Escape closes and goes back to
    // the button, and Tab closes and carries on from the button, like any other control.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        btn.current?.focus();
        return;
      }
      if (e.key === 'Tab') {
        setOpen(false);
        btn.current?.focus(); // the Tab itself then moves on from the button
        return;
      }
      const buttons = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? [])];
      if (!buttons.length) return;
      const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
      let next = -1;
      if (e.key === 'ArrowDown') next = (i + 1) % buttons.length;
      else if (e.key === 'ArrowUp') next = i < 0 ? buttons.length - 1 : (i - 1 + buttons.length) % buttons.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = buttons.length - 1;
      else if (e.key.length === 1 && /\S/.test(e.key)) {
        // Type a letter to jump to the next item starting with it.
        const ch = e.key.toLowerCase();
        for (let k = 1; k <= buttons.length; k++) {
          const b = buttons[(Math.max(i, 0) + k) % buttons.length];
          if (b.textContent?.trim().toLowerCase().startsWith(ch)) {
            next = buttons.indexOf(b);
            break;
          }
        }
      }
      if (next < 0) return;
      e.preventDefault();
      buttons[next]?.focus();
    };
    // Close when the page scrolls the trigger away, but not for the nudges
    // browsers make when focusing or clicking inside the menu.
    const startTop = btn.current?.getBoundingClientRect().top ?? 0;
    const onScroll = (e: Event) => {
      if (menu.current && e.target instanceof Node && menu.current.contains(e.target)) return;
      const top = btn.current?.getBoundingClientRect().top ?? startTop;
      if (Math.abs(top - startTop) > 24) setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  useEffect(() => {
    if (open && pos) menu.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus({ preventScroll: true });
  }, [open, pos]);

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={trigger ? 'menu-trigger' : 'icon-button menu-trigger'}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
      >
        {trigger ?? <Icon name="more" size={20} strokeWidth={3} />}
      </button>
      {open && pos
        ? createPortal(
            <div ref={menu} className="menu" role="menu" aria-label={label} style={{ top: pos.top, left: pos.left }}>
              {list.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className={item.danger ? 'is-danger' : undefined}
                  disabled={item.disabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpen(false);
                    // Back on the menu's button first, so a dialog this opens returns there when it closes.
                    btn.current?.focus({ preventScroll: true });
                    item.onSelect();
                  }}
                >
                  {item.icon ? <Icon name={item.icon} size={18} /> : <span className="menu-spacer" />}
                  {item.label}
                </button>
              ))}
            </div>,
            // Inside the page's main content when it opens from there, so it sits in that landmark.
            btn.current?.closest('main') ?? document.body,
          )
        : null}
    </>
  );
}
