import './styles/app.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { markUpdatePending, reloadSafely, setRegistration, updatePending } from './lib/appUpdate';
import { setCrashReportNames } from './lib/crashReport';
import { recordError } from './lib/diagnostics';
import { namesToScrub } from './lib/diagnosticsReport';
import { installRadioGroupKeys } from './lib/focus';
import { parseHash } from './router';
import { useStore } from './store/store';

const openedAt = Date.now();

// Keep the installed app current: look for a new version when Longbox opens
// and every hour after. A new version takes over the service worker as soon
// as it's ready; the page reloads onto it right away only when that can't
// interrupt anything (just opened, or in the background), and otherwise says
// an update is ready and reloads when you choose or when you next leave.
// Every reload saves first (lib/appUpdate).
registerSW({
  immediate: true,
  onNeedReload() {
    const justOpened = Date.now() - openedAt < 10_000 && !parseHash(window.location.hash).read;
    if (document.visibilityState === 'hidden' || justOpened) void reloadSafely();
    else markUpdatePending();
  },
  onRegisteredSW(_url, registration) {
    if (!registration) return;
    setRegistration(registration);
    setInterval(() => void registration.update().catch(() => undefined), 60 * 60 * 1000);
  },
  onRegisterError() {
    /* private browsing, or service workers blocked: Longbox works without one */
  },
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && updatePending()) void reloadSafely();
});

// A part of the app loaded on demand that's gone from the server (an update
// replaced it while this page was open): reload onto the current version.
// Once a minute at most, so a part that keeps failing shows an error instead
// of reloading forever.
const PRELOAD_RELOAD_KEY = 'longbox-preload-reload';
window.addEventListener('vite:preloadError', (event) => {
  try {
    const last = Number(sessionStorage.getItem(PRELOAD_RELOAD_KEY)) || 0;
    // Just reloaded for this and it failed again: let the error screen show.
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem(PRELOAD_RELOAD_KEY, String(Date.now()));
  } catch {
    // Can't remember having reloaded: don't risk reloading forever.
    return;
  }
  event.preventDefault();
  void reloadSafely();
});

installRadioGroupKeys();

// Crash reports (where this Longbox sends them) never quote a file or folder name.
setCrashReportNames(() => {
  const st = useStore.getState();
  return namesToScrub(st.files, st.state.settings.roots);
});

window.addEventListener('error', (event) => recordError('window', event.error ?? event.message));
window.addEventListener('unhandledrejection', (event) => recordError('promise', event.reason));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary where="app">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
