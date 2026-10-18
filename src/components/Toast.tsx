import { create } from 'zustand';

interface ToastState {
  message: string | null;
  tone: 'info' | 'error';
  key: number;
  show(message: string, tone?: 'info' | 'error'): void;
  clear(): void;
}

let timer: ReturnType<typeof setTimeout> | null = null;

export const useToast = create<ToastState>((set) => ({
  message: null,
  tone: 'info',
  key: 0,
  show(message, tone = 'info') {
    if (timer) clearTimeout(timer);
    set((s) => ({ message, tone, key: s.key + 1 }));
    timer = setTimeout(() => set({ message: null }), tone === 'error' ? 6000 : 3200);
  },
  clear() {
    set({ message: null });
  },
}));

export const toast = (message: string, tone: 'info' | 'error' = 'info') => useToast.getState().show(message, tone);

export function ToastHost() {
  const { message, tone, key, clear } = useToast();
  return (
    <div className="toast-host" aria-live="polite" aria-atomic="true">
      {message ? (
        <div key={key} className={`toast toast-${tone}`} role={tone === 'error' ? 'alert' : 'status'} onClick={clear}>
          {message}
        </div>
      ) : null}
    </div>
  );
}
