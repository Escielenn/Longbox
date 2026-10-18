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
}

let timer: ReturnType<typeof setTimeout> | null = null;

export const useToast = create<ToastState>((set) => ({
  message: null,
  tone: 'info',
  action: null,
  key: 0,
  dialogs: 0,
  show(message, tone = 'info', action) {
    if (timer) clearTimeout(timer);
    set((s) => ({ message, tone, action: action ?? null, key: s.key + 1 }));
    // Longer when there's something to press (Undo).
    timer = setTimeout(() => set({ message: null, action: null }), action ? 7000 : tone === 'error' ? 6000 : 3200);
  },
  clear() {
    set({ message: null, action: null });
  },
}));

export const toast = (message: string, tone: 'info' | 'error' = 'info', action?: ToastAction) => useToast.getState().show(message, tone, action);

/** Note a modal dialog opening or closing (see Modal). */
export function countDialog(delta: 1 | -1) {
  useToast.setState((s) => ({ dialogs: Math.max(0, s.dialogs + delta) }));
}

/**
 * Where toasts appear. The app has one; each open modal dialog has its own,
 * since a modal makes the page behind it unclickable (an Undo there would be out of reach).
 */
export function ToastHost({ inDialog = false }: { inDialog?: boolean }) {
  const { message, tone, action, key, clear, dialogs } = useToast();
  if (!inDialog && dialogs > 0) return <div className="toast-host" aria-live="polite" aria-atomic="true" />;
  return (
    <div className="toast-host" aria-live="polite" aria-atomic="true">
      {message ? (
        <div key={key} className={`toast toast-${tone}${action ? ' has-action' : ''}`} role={tone === 'error' ? 'alert' : 'status'} onClick={action ? undefined : clear}>
          <span>{message}</span>
          {action ? (
            <button
              type="button"
              className="toast-action"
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
