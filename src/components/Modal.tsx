import { useEffect, useRef, type ReactNode } from 'react';
import { initialFocus, rememberFocus } from '../lib/focus';
import { Icon } from './Icon';
import { countDialog, ToastHost } from './Toast';

/**
 * A modal dialog on the native <dialog> element (focus trapping and Escape for
 * free). It opens on its main field and, closed or gone, hands focus back to
 * whatever opened it.
 */
export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  wide = false,
  className,
  headerless = false,
  scrollable = false,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  /** Extra class on the dialog, e.g. "sheet" to become a bottom sheet on phones. */
  className?: string;
  /** The content brings its own heading and close button. */
  headerless?: boolean;
  /** Content with nothing to press or type in: Tab reaches it, so the keyboard can scroll it. */
  scrollable?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const restoreFocus = useRef<(() => void) | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      restoreFocus.current = rememberFocus();
      d.showModal();
      // A field the dialog wants typed in, rather than the Close button the browser picks.
      initialFocus(d, d.querySelector<HTMLElement>('.modal-content'))?.focus();
    }
    if (!open && d.open) {
      d.close();
      restoreFocus.current?.();
      restoreFocus.current = null;
    }
  }, [open]);

  // Most dialogs leave by being taken off the page while still open.
  useEffect(() => {
    const d = ref.current;
    return () => {
      setTimeout(() => {
        if (d?.isConnected) return; // still on the page: React's development-mode double run
        restoreFocus.current?.();
        restoreFocus.current = null;
      }, 0);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    countDialog(1);
    return () => countDialog(-1);
  }, [open]);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const onCancel = (e: Event) => {
      e.preventDefault();
      onClose();
    };
    d.addEventListener('cancel', onCancel);
    return () => d.removeEventListener('cancel', onCancel);
  }, [onClose]);

  return (
    <dialog
      ref={ref}
      className={`modal${wide ? ' is-wide' : ''}${className ? ` ${className}` : ''}`}
      aria-label={title}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open ? (
        <div className="modal-body">
          {headerless ? null : (
            <header className="modal-head">
              <h2>{title}</h2>
              <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
                <Icon name="close" />
              </button>
            </header>
          )}
          <div className="modal-content" tabIndex={scrollable ? 0 : undefined}>
            {children}
          </div>
          {footer ? <footer className="modal-foot">{footer}</footer> : null}
        </div>
      ) : null}
      {open ? <ToastHost inDialog /> : null}
    </dialog>
  );
}
