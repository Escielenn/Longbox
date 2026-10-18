import './styles/app.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';

// Keep the installed app current: look for a new version when Longbox opens
// and every hour after, and switch to it as soon as it's ready. Reading
// position is saved as you go, so the reload lands back where you were.
registerSW({
  immediate: true,
  onRegisteredSW(_url, registration) {
    if (registration) setInterval(() => void registration.update().catch(() => undefined), 60 * 60 * 1000);
  },
  onRegisterError() {
    /* private browsing, or service workers blocked: Longbox works without one */
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
