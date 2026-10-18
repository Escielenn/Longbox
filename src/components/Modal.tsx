import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from './Icon';
import { countDialog, ToastHost } from './Toast';

/** A modal dialog on the native <dialog> element (focus trapping and Escape for free). */
export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  wide = false,
  className,
  headerless = false,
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
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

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
          <div className="modal-content">{children}</div>
          {footer ? <footer className="modal-foot">{footer}</footer> : null}
        </div>
      ) : null}
      {open ? <ToastHost inDialog /> : null}
    </dialog>
  );
}
