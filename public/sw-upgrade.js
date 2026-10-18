/*
 * Loaded by the generated service worker (importScripts in vite.config.ts).
 *
 * Versions of Longbox before the password lock kept the page itself offline and
 * served it without asking the network, so a device holding one of them never
 * saw the lock or anything newer, and that old page has no code to reload
 * itself. When this service worker takes over from one of those, it reloads
 * the open Longbox tabs once, so they come back through the lock and onto the
 * current version. Later updates are handled by the page (virtual:pwa-register).
 */
const REPLACING = 'longbox-replacing-offline-page';

async function holdsOfflinePage() {
  for (const name of await caches.keys()) {
    if (!name.startsWith('workbox-precache')) continue;
    const keys = await (await caches.open(name)).keys();
    if (keys.some((request) => new URL(request.url).pathname === '/index.html')) return true;
  }
  return false;
}

self.addEventListener('install', (event) => {
  // Checked now, before activation clears the old copy out of the cache. The
  // answer is kept as an empty cache so it survives the worker being stopped.
  event.waitUntil(
    holdsOfflinePage()
      .then((found) => (found ? caches.open(REPLACING) : null))
      .catch(() => undefined),
  );
});

self.addEventListener('activate', (event) => {
  const replacing = caches
    .has(REPLACING)
    .then((found) => found && caches.delete(REPLACING))
    .catch(() => false);
  event.waitUntil(replacing);
  // Not inside waitUntil: the reload's own request waits for activation to finish.
  replacing
    .then(async (found) => {
      if (!found) return;
      await self.clients.claim();
      for (const client of await self.clients.matchAll({ type: 'window' })) {
        // Without the #fragment, so the browser does a full load rather than a jump within the page.
        const url = new URL(client.url);
        url.hash = '';
        client.navigate(url.href).catch(() => undefined);
      }
    })
    .catch(() => undefined);
});
