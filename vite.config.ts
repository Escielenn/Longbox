import { defineConfig } from 'vite';
import { unrarWithoutEval } from './build/unrarWithoutEval';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    unrarWithoutEval(),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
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
        globPatterns: ['**/*.{js,css,html,wasm,woff2,svg,png}'],
        globIgnores: ['fonts/**'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        // Pages always try the network first, so the password lock (middleware)
        // gets a say on every visit. The cached app shell is only for offline use.
        navigateFallback: null,
        directoryIndex: null,
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'longbox-pages',
              networkTimeoutSeconds: 6,
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 8 },
              precacheFallback: { fallbackURL: '/index.html' },
            },
          },
        ],
        cleanupOutdatedCaches: true,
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
