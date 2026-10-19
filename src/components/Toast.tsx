import { useEffect } from 'react';
import { create } from 'zustand';

export interface ToastAction {
  label: string;
  run: () => void;
}

interface ToastState {
  message: string | null;
  tone: 'info' | 'error';
  action: ToastAction | null;
  key: number;
  /** Open modal dialogs. Everything outside an open dialog can't be clicked, so they show toasts themselves. */
  dialogs: number;
  show(message: string, tone?: 'info' | 'error', action?: ToastAction): void;
  clear(): void;
  /** Hold the toast while the pointer or keyboard focus is on it. */
  pause(): void;
  resume(): void;
}

let timer: ReturnType<typeof setTimeout> | null = null;
let paused = false;

/** How long a toast stays: longer with something to press (Undo), and errors take a moment to read. */
function lifetime(tone: 'info' | 'error', action: ToastAction | null): number {
  return action ? 10_000 : tone === 'error' ? 6000 : 3200;
}

export const useToast = create<ToastState>((set, get) => {
  function arm(ms: number) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (!paused) set({ message: null, action: null });
    }, ms);
  }
  return {
    message: null,
    tone: 'info',
    action: null,
    key: 0,
    dialogs: 0,
    show(message, tone = 'info', action) {
      paused = false;
      set((s) => ({ message, tone, action: action ?? null, key: s.key + 1 }));
      arm(lifetime(tone, action ?? null));
    },
    clear() {
      paused = false;
      if (timer) clearTimeout(timer);
      timer = null;
      set({ message: null, action: null });
    },
    pause() {
      paused = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
    resume() {
      if (!paused) return;
      paused = false;
      // A few seconds more after you move away, so it doesn't vanish the moment you look elsewhere.
      if (get().message) arm(4000);
    },
  };
});

export const toast = (message: string, tone: 'info' | 'error' = 'info', action?: ToastAction) => useToast.getState().show(message, tone, action);

/** Note a modal dialog opening or closing (see Modal). */
export function countDialog(delta: 1 | -1) {
  useToast.setState((s) => ({ dialogs: Math.max(0, s.dialogs + delta) }));
}

/** Text fields keep Ctrl+Z (Cmd+Z) for their own undo. */
function inTextField(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null;
  if (!el) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
  if (el.tagName !== 'INPUT') return false;
  return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file', 'color'].includes((el as HTMLInputElement).type);
}

/**
 * Ctrl+Z (Cmd+Z on a Mac) presses the toast's Undo while one is showing, from
 * anywhere outside a text field: no need to find the toast first.
 */
function useUndoShortcut(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      if (inTextField(e.target)) return;
      const { action, clear } = useToast.getState();
      if (!action) return;
      e.preventDefault();
      clear();
      action.run();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}

/**
 * Where toasts appear. The app has one; each open modal dialog has its own,
 * since a modal makes the page behind it unclickable (an Undo there would be out of reach).
 */
export function ToastHost({ inDialog = false }: { inDialog?: boolean }) {
  const { message, tone, action, key, clear, dialogs, pause, resume } = useToast();
  // One listener for the whole app: the app's host owns the shortcut.
  useUndoShortcut(!inDialog);
  if (!inDialog && dialogs > 0) return <div className="toast-host" aria-live="polite" aria-atomic="true" />;
  return (
    <div className="toast-host" aria-live="polite" aria-atomic="true">
      {message ? (
        <div
          key={key}
          className={`toast toast-${tone}${action ? ' has-action' : ''}`}
          role={tone === 'error' ? 'alert' : 'status'}
          onClick={action ? undefined : clear}
          onPointerEnter={pause}
          onPointerLeave={resume}
          onFocus={pause}
          onBlur={resume}
        >
          <span>{message}</span>
          {action ? (
            <button
              type="button"
              className="toast-action"
              aria-keyshortcuts="Control+Z Meta+Z"
              title={`${action.label} (Ctrl+Z)`}
              onClick={() => {
                clear();
                action.run();
              }}
            >
              {action.label}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
