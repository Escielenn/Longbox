import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { OCR_DIR, ocrAssets } from './build/ocrAssets.ts';
import { PDFJS_WASM_DIR, pdfjsAssets } from './build/pdfjsAssets.ts';
import { unrarWithoutEval } from './build/unrarWithoutEval.ts';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __PDFJS_WASM__: JSON.stringify(`/${PDFJS_WASM_DIR}/`),
    __OCR_DIR__: JSON.stringify(`/${OCR_DIR}/`),
  },
  plugins: [
    unrarWithoutEval(),
    pdfjsAssets(),
    ocrAssets(),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // Registered from src/main.tsx, so a new version reloads open tabs.
      injectRegister: false,
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Longbox',
        short_name: 'Longbox',
        description: 'Read and track the comics in your Dropbox.',
        theme_color: '#fffefb',
        background_color: '#eeede8',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // No HTML here: pages sit behind the password lock, and a pre-cached page
        // would stop a locked-out device from installing updates. Pages are
        // cached as you visit them instead (network first, see below).
        globPatterns: ['**/*.{js,mjs,css,wasm,woff2,svg,png}'],
        // Balloon reading (about 7 MB) is fetched only when it's first used, then kept (below).
        globIgnores: ['fonts/**', 'sw-upgrade.js', `${OCR_DIR}/**`],
        // Reloads tabs still running a pre-lock offline copy (public/sw-upgrade.js).
        importScripts: ['sw-upgrade.js'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        // Pages always try the network first, so the password lock (middleware)
        // gets a say on every visit. The cached app shell is only for offline use.
        navigateFallback: null,
        directoryIndex: null,
        runtimeCaching: [
          {
            // A pattern, not a function: a function is copied into the service worker as written, without OCR_DIR.
            urlPattern: new RegExp(`/${OCR_DIR.replace(/[.]/g, '\\.')}/`),
            handler: 'CacheFirst',
            options: {
              cacheName: 'longbox-ocr',
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 8 },
            },
          },
          {
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'longbox-pages',
              networkTimeoutSeconds: 6,
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 8 },
            },
          },
        ],
        cleanupOutdatedCaches: true,
        // Take over as soon as a new version has installed. The plugin only
        // turns these on when it injects its own register script, and we
        // register from main.tsx instead. Without them an update waits until
        // every Longbox tab is closed, so a device holding an old offline copy
        // keeps showing it.
        skipWaiting: true,
        clientsClaim: true,
      },
    }),
  ],
  worker: {
    format: 'es',
    plugins: () => [unrarWithoutEval()],
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
