import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

/** PDF.js's image decoders for JPEG 2000 and JBIG2 pages, and its colour handling, fetched by name from one folder. */
const FILES = ['openjpeg.wasm', 'jbig2.wasm', 'qcms_bg.wasm'];

const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const version = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }).version;

/** Where they're served: versioned, so the long cache on /assets can't hand out an old copy. */
export const PDFJS_WASM_DIR = `assets/pdfjs-${version}`;

/**
 * Copies those files into the build (and serves them in development) under
 * PDFJS_WASM_DIR. PDF.js asks for them by their own names, so they can't go
 * through Vite's hashed asset names.
 */
export function pdfjsAssets(): Plugin {
  const read = (name: string) => readFileSync(join(root, 'wasm', name));
  return {
    name: 'longbox:pdfjs-assets',
    configureServer(server) {
      server.middlewares.use(`/${PDFJS_WASM_DIR}`, (req, res, next) => {
        const name = (req.url ?? '').replace(/^\//, '').split('?')[0];
        if (!FILES.includes(name)) return next();
        res.setHeader('Content-Type', 'application/wasm');
        res.end(read(name));
      });
    },
    generateBundle() {
      for (const name of FILES) this.emitFile({ type: 'asset', fileName: `${PDFJS_WASM_DIR}/${name}`, source: read(name) });
    },
  };
}
